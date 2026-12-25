import { watch } from 'node:fs';
import { mkdir, rm, realpath, chmod } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { hash } from '../scene-files';
import { SceneStore } from '../scenes';
import { TestRepository } from './store';
import {
  debugSelection,
  debugSceneDependencies,
  executionContextHash,
  readDebugProject,
  type DebugBatchReport,
} from './debug-runner';
import { testActionReferences, type TestCase, type ActionReference } from './model';
import type { TestRun } from './controller';

type Project = Awaited<ReturnType<typeof readDebugProject>>;
type SharedNode = Node & { members: string[]; positions: number[] };
export type TestFlowGraph = { nodes: Node[]; identities: string[]; children: Set<number> };
function describeGraph(nodes: Node[], shared: boolean): TestFlowGraph {
  const identities: string[] = [];
  const children = new Set<number>();
  for (const node of nodes) {
    if (node.parent >= 0) children.add(node.parent);
    identities.push(
      hash(
        JSON.stringify([
          identities[node.parent],
          node.kind,
          shared ? (node.ref ?? node.label) : node.key,
          node.dependencies?.map((i) => identities[i]),
        ]),
      ),
    );
  }
  return { nodes, identities, children };
}
type Node = {
  kind: string;
  label: string;
  key: string;
  parent: number;
  ref?: ActionReference;
  detail?: string;
  dependencies?: number[];
  outcome?: string;
  status?: string;
};
type RecordSummary = { id: string; name: string; tags: string[]; group: string; digest: string };
const query = z
  .object({
    suite: z.string().optional(),
    occurrence: z.string().optional(),
    group: z.string().optional(),
    search: z.string().max(256).default(''),
    test: z.string().optional(),
    node: z.number().int().nonnegative().optional(),
    expand: z.number().int().nonnegative().optional(),
    offset: z.number().int().nonnegative().default(0),
    page: z.number().int().nonnegative().default(0),
  })
  .strict();
function nodeStatus(node: Node, run?: TestRun) {
  if (!run) return;
  if (node.kind === '人工登录') return run.steps.find((step) => step.tool === 'wait_for_login')?.status;
  if (node.outcome && run.outcome?.id !== node.outcome) return run.outcome ? 'skipped' : undefined;
  if (node.kind.startsWith('等待 '))
    return (
      run.steps.find((step) => step.path.split(' ')[0] === 'await/' + node.key)?.status ??
      run.assertions.find((a) => a.id === node.key)?.status
    );
  if (node.kind === '汇合') return run.outcome && run.status === 'passed' ? 'completed' : undefined;
  if (node.kind === '分支判断') return run.outcome ? 'passed' : undefined;
  if (node.kind === '清理') return run.cleanup?.status;
  if (node.kind === '结果分支') return run.outcome?.id === node.key ? 'passed' : 'skipped';
  if (node.kind === '事件') return run.events.find((event) => event.id === node.key)?.status;
  if (node.kind === '运行时') return run.steps.find((step) => step.path === node.key)?.status;
  if (node.ref) {
    const steps = run.steps.filter((step) => step.path.startsWith(node.key + '/'));
    // The runner preallocates all steps and marks the tail skipped after a failure.
    return steps.find((step) => step.status !== 'completed')?.status ?? steps.at(-1)?.status;
  }
  return run.assertions.find((item) => item.id === node.key)?.status;
}
function assertionDetail(entry: object) {
  const parts: string[] = [];
  for (const field of [
    'timeoutMs',
    'mocked',
    'status',
    'ruleId',
    'count',
    'state',
    'direction',
    'outcome',
    'stableForMs',
  ]) {
    if (field in entry) parts.push(field + ' ' + JSON.stringify(Reflect.get(entry, field)));
  }
  for (const field of ['match', 'requestJson', 'responseJson', 'json', 'selector', 'extract']) {
    const value = Reflect.get(entry, field);
    if (value) parts.push(field + ' (' + Object.keys(value).join(', ') + ')');
  }
  const all = Reflect.get(entry, 'all');
  if (Array.isArray(all))
    parts.push(
      all
        .map((v) => String(v.key) + ' ' + ('decimalEquals' in v ? 'decimalEquals' : 'textEquals') + ' •••')
        .join(', '),
    );
  return parts.join(' · ');
}
function pathFor(test: TestCase) {
  const nodes: Node[] = [];
  let parent = -1;
  const add = (kind: string, label: string, key: string, ref?: ActionReference, detail?: string) => {
    nodes.push({ kind, label, key, parent, ref, detail });
    parent = nodes.length - 1;
  };
  const action = (key: string, ref: ActionReference, inputs?: Record<string, string>, kind = '操作') =>
    add(
      kind,
      ref.actionId,
      key,
      ref,
      [ref.sceneId, ...Object.keys(inputs ?? {}).map((name) => name + ' = •••')].join(' · '),
    );
  const assertions = new Map<string, { kind: string; detail: string; timeoutMs?: number }>();
  for (const [kind, items] of Object.entries(test.expect))
    for (const entry of Array.isArray(items) ? items : []) {
      const detail = assertionDetail(entry);
      assertions.set(entry.id, { kind, detail, timeoutMs: entry.timeoutMs });
    }
  if (test.expect.noRuntimeErrors)
    assertions.set('no-runtime-errors', { kind: 'runtime', detail: '观察窗口内无运行时异常' });
  if (test.expect.noVisualStall)
    assertions.set('no-visual-stall', {
      kind: 'runtime',
      detail:
        '观察窗口内无持续页面异常：' +
        test.expect.noVisualStall.kind +
        ' / ' +
        test.expect.noVisualStall.durationMs +
        ' ms',
    });
  if (test.requiresLogin) add('人工登录', '等待登录确认', 'login');
  for (const [i, step] of (test.setup ?? []).entries())
    action('setup' + (i + 1), step.action, step.inputs, '前置');
  if (!test.steps) action('main', test.action, test.inputs);
  const checkpoints = new Map<string, number>();
  function dependOn(key: string) {
    const index = checkpoints.get(key);
    if (index !== undefined) nodes[parent].dependencies = [index];
  }
  for (const step of test.steps ?? []) {
    if ('action' in step) {
      const main =
        step.action.sceneId === test.action.sceneId && step.action.actionId === test.action.actionId;
      action(step.id, step.action, step.inputs ?? (main ? test.inputs : undefined));
    } else if ('await' in step) {
      const item = assertions.get(step.await);
      add(
        '等待 ' + (item?.kind ?? ''),
        step.await,
        step.await,
        undefined,
        [step.since, (step.timeoutMs ?? item?.timeoutMs ?? 30000) + ' ms', item?.detail]
          .filter(Boolean)
          .join(' · '),
      );
      if (step.since) dependOn(step.since);
      checkpoints.set(step.await + '.passed', parent);
      assertions.delete(step.await);
    } else if ('runtime' in step) add('运行时', step.runtime, step.id);
    else {
      add('分支判断', '选择业务结果', step.id, undefined, step.since);
      dependOn(step.since);
      const decision = parent;
      const tails: number[] = [];
      for (const branch of test.outcomes ?? []) {
        parent = decision;
        const start = nodes.length;
        add(
          '结果分支',
          branch.id,
          branch.id,
          undefined,
          ['match' in branch.when ? 'HTTP' : 'WS', assertionDetail(branch.when)].join(' · '),
        );
        if (branch.action) action('outcome/' + branch.id, branch.action, branch.inputs);
        for (const item of [...(branch.ui ?? []), ...(branch.uiGroups ?? [])])
          add('分支 UI', item.id, item.id, undefined, assertionDetail(item));
        for (let i = start; i < nodes.length; i++) nodes[i].outcome = branch.id;
        tails.push(parent);
      }
      parent = decision;
      add('汇合', '继续执行', step.id + '/join');
      nodes[parent].dependencies = tails;
    }
    if ('action' in step) checkpoints.set(step.id + '.dispatch', parent);
    if ('runtime' in step) checkpoints.set(step.id + '.ready', parent);
  }
  for (const [id, item] of assertions) add(item.kind, id, id, undefined, item.detail);
  add('清理', '恢复环境', 'cleanup');
  for (const event of test.events ?? []) {
    parent = nodes.findIndex(
      (node) => node.key === event.after && (node.kind.startsWith('等待 ') || node.kind === 'http'),
    );
    add('事件', event.id, event.id, undefined, 'after ' + event.after);
  }
  return nodes;
}

// Private, disposable workspace cache. Each centre has its own search snapshot.
async function openIndex(root: string) {
  const directory = join(homedir(), '.flutter-pilot', 'test-index');
  const file = join(directory, hash(root) + '.sqlite');
  const sqlite = process.getBuiltinModule?.('node:sqlite') as typeof import('node:sqlite') | undefined;
  if (!sqlite) return;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt++) {
    let db: DatabaseSync | undefined;
    try {
      db = new sqlite.DatabaseSync(file);
      await chmod(file, 0o600);
      db.exec(`
        CREATE TABLE IF NOT EXISTS resources(path TEXT PRIMARY KEY,stamp TEXT,digest TEXT,body TEXT);
        CREATE TEMP TABLE catalogue(id TEXT PRIMARY KEY, position INTEGER, section TEXT, terms TEXT);
        CREATE INDEX temp.by_section ON catalogue(section,position);
        CREATE UNIQUE INDEX temp.by_position ON catalogue(position);
        CREATE TABLE IF NOT EXISTS executions(test TEXT, batch TEXT, occurrence TEXT, suite TEXT, status TEXT, duration INTEGER);
        CREATE INDEX IF NOT EXISTS by_test ON executions(test,suite);
      `);
      return db;
    } catch (error) {
      db?.close();
      if (!attempt && /malformed|not a database/.test(String(error))) await rm(file, { force: true });
      else return;
    }
  }
}
export async function createFlowIndex(input: Project | string) {
  const root = typeof input === 'string' ? await realpath(input) : input.root;
  const directory = join(root, '.flutter-pilot');
  let db = await openIndex(root).catch(() => undefined);
  let project: Project;
  let revision = 0,
    dirty = true;
  let records: RecordSummary[] = [];
  let byId = new Map<string, RecordSummary>();
  let definitions = new Map<string, TestCase>();
  const paths = new Map<string, Node[]>();
  const branches = new Map<string, SharedNode[]>();
  const scenes = new SceneStore(directory, join(directory, '.debug-center-cache'));
  let catalogue: Promise<unknown> | undefined;
  let loading: Promise<Project> | undefined;
  let polling = false;
  const resources = new TestRepository(db);
  const changes = new Set<string>();
  let watcher: ReturnType<typeof watch> | undefined;
  const invalidate = (file?: string | null) => {
    if (!file || /^(tests|suites|scenes)([./\\]|$)/.test(file)) {
      changes.add(file?.replaceAll('\\', '/') ?? '');
      dirty = true;
      catalogue = undefined;
    }
  };
  try {
    watcher = watch(directory, { recursive: true, persistent: false }, (_, file) => invalidate(file));
    watcher.on('error', () => {
      polling = true;
      watcher?.close();
      invalidate();
    });
  } catch {
    polling = true;
  }
  function cache(work: (connection: DatabaseSync) => void) {
    if (!db) return;
    try {
      db.exec('BEGIN');
      work(db);
      db.exec('COMMIT');
    } catch {
      db.close();
      db = undefined;
    }
  }
  const graphCache = new WeakMap<Node[], TestFlowGraph>();
  const snapshots = new Map<string, Promise<string>>();
  const selectionKeys = new Map<string, string>();
  const suitesByCase = new Map<string, Set<string>>();
  const termsById = new Map<string, string[]>();
  const groupsById = new Map<string, RecordSummary[]>();
  function rebuild(next: Project) {
    snapshots.clear();
    selectionKeys.clear();
    catalogue = undefined;
    const previous = byId;
    const oldDefinitions = definitions;
    definitions = new Map(next.tests.tests.map((test) => [test.id, test]));
    const oldSuites = new Map(suitesByCase);
    suitesByCase.clear();
    for (const suite of next.config.suites)
      for (const entry of suite.cases) {
        const id = typeof entry === 'string' ? entry : entry.testId;
        const suites = suitesByCase.get(id) ?? new Set<string>();
        suites.add(suite.id);
        suitesByCase.set(id, suites);
      }
    const changed: number[] = [];
    const previousOrder = records;
    records = next.tests.tests.map((test, position) => {
      const old = previous.get(test.id);
      const moved = previousOrder[position]?.id !== test.id;
      if (moved && old) branches.delete(old.group);
      const suites = suitesByCase.get(test.id);
      const sameSuites =
        oldSuites.get(test.id)?.size === suites?.size &&
        (!suites || [...suites].every((id) => oldSuites.get(test.id)?.has(id)));
      if (old && !moved && sameSuites && oldDefinitions.get(test.id) === test) return old;
      changed.push(position);
      const terms = [
        test.id,
        test.name,
        test.groupId ?? test.action.sceneId,
        ...(test.tags ?? []),
        test.sceneId ?? '',
        ...(suites ?? []),
        ...testActionReferences(test).flatMap((ref) => [ref.sceneId, ref.actionId]),
      ];
      termsById.set(
        test.id,
        terms.map((value) => value.toLowerCase()),
      );
      const digest = hash(JSON.stringify(test));
      if (old?.digest === digest) return old;
      const group = test.groupId ?? test.action.sceneId;
      paths.delete(test.id);
      branches.delete(group);
      if (old) branches.delete(old.group);
      return { id: test.id, name: test.name, tags: test.tags ?? [], group, digest };
    });
    byId = new Map(records.map((row) => [row.id, row]));
    groupsById.clear();
    for (const row of records) {
      const group = groupsById.get(row.group) ?? [];
      group.push(row);
      groupsById.set(row.group, group);
    }
    const deleted: string[] = [];
    for (const item of previous.values())
      if (!definitions.has(item.id)) {
        deleted.push(item.id);
        termsById.delete(item.id);
        branches.delete(item.group);
        paths.delete(item.id);
      }
    cache((connection) => {
      resources.flush(connection);
      const remove = connection.prepare('DELETE FROM catalogue WHERE id=?');
      const put = connection.prepare('INSERT OR REPLACE INTO catalogue VALUES (?,?,?,?)');
      for (const id of deleted) remove.run(id);
      for (const position of changed) {
        const row = records[position];
        put.run(row.id, position, row.group, termsById.get(row.id)!.join('\n'));
      }
    });
    project = next;
    revision++;
  }
  try {
    dirty = false;
    rebuild(typeof input === 'string' ? await readDebugProject(root, undefined, resources) : input);
  } catch (error) {
    watcher?.close();
    db?.close();
    throw error;
  }
  async function current() {
    if (loading) return loading;
    if (!dirty && !polling) return project;
    dirty = false;
    for (const file of changes) resources.invalidate(file);
    changes.clear();
    loading = readDebugProject(root, undefined, polling ? undefined : resources)
      .then((next) => {
        rebuild(next);
        return next;
      })
      .catch((error) => {
        resources.invalidate();
        dirty = true;
        throw error;
      })
      .finally(() => {
        loading = undefined;
      });
    return loading;
  }
  function path(id: string) {
    let nodes = paths.get(id);
    if (!nodes) {
      nodes = pathFor(definitions.get(id)!);
      paths.set(id, nodes);
    }
    return nodes;
  }
  function branch(group: string) {
    const existing = branches.get(group);
    if (existing) return existing;
    const nodes: SharedNode[] = [];
    const keys = new Map<string, number>();
    for (const item of groupsById.get(group) ?? []) {
      const parents = [-1];
      for (const [position, node] of path(item.id).entries()) {
        const parent = parents[node.parent + 1];
        const key = JSON.stringify([
          parent,
          node.kind,
          node.ref ?? node.label,
          node.dependencies?.map((i) => parents[i + 1]),
        ]);
        let index = keys.get(key);
        if (index === undefined) {
          index = nodes.length;
          keys.set(key, index);
          nodes.push({
            ...node,
            dependencies: node.dependencies?.map((i) => parents[i + 1]),
            detail: undefined,
            parent,
            members: [],
            positions: [],
          });
        }
        nodes[index].members.push(item.id);
        nodes[index].positions.push(position);
        parents.push(index);
      }
    }
    branches.set(group, nodes);
    return nodes;
  }
  type Result = {
    batch: string;
    reportFile: string;
    suite?: string;
    occurrence: string;
    status: string;
    digest?: string;
    contextHash?: string;
    sceneHash?: string;
    selection?: { suiteIds?: string[]; suite?: string; testId?: string };
    http?: DebugBatchReport['cases'][number]['http'];
    screenshots?: number;
    run?: TestRun;
  };
  const historyByCase = new Map<string, Result[]>();
  const latest = new Map<string, Result>();
  // Different selections often use the same ordered Scene closure. Read it once per project revision.
  async function sceneSignature(selection: NonNullable<Result['selection']>) {
    const key = JSON.stringify(selection);
    let dependencyKey = selectionKeys.get(key);
    if (!dependencyKey) {
      const { cases } = debugSelection(project.config, project.tests, selection);
      const { ids } = debugSceneDependencies(project, cases);
      dependencyKey = JSON.stringify(ids);
      selectionKeys.set(key, dependencyKey);
      if (!snapshots.has(dependencyKey)) {
        catalogue ??= scenes.load();
        snapshots.set(
          dependencyKey,
          catalogue.then(async () => hash(JSON.stringify((await scenes.exportPackage(ids)).scenes))),
        );
      }
    }
    return snapshots.get(dependencyKey);
  }
  const statistics = new Map<string, { completed: number; passed: number; averageMs?: number }>();
  let lastHistory = '';
  function reports(history: DebugBatchReport[]) {
    const key = hash(
      JSON.stringify(
        history.map((report) => [
          report.id,
          report.suiteId,
          report.status,
          report.cases.map((item) => [
            item.testId,
            item.occurrence,
            item.status,
            item.caseHash,
            item.contextHash,
            item.sceneHash,
            item.http,
            item.screenshots?.filter((s) => s.status === 'saved').length,
            item.run?.events?.map((e) => e.status),
            item.run?.runId,
            item.run?.durationMs,
            item.run?.steps?.map((s) => s.status),
            item.run?.cleanup?.status,
            item.run?.outcome?.id,
            item.run?.assertions?.map((a) => a.status),
          ]),
        ]),
      ),
    );
    if (lastHistory === key) return;
    lastHistory = key;
    statistics.clear();
    latest.clear();
    historyByCase.clear();
    revision++;
    for (const batch of history)
      for (const item of [...batch.cases].reverse()) {
        if (batch.status === 'running' && item.status === 'skipped') continue;
        const result = {
          batch: batch.id,
          reportFile:
            batch.status === 'running' || (batch.status === 'uncertain' && !batch.finishedAt)
              ? 'batch.json'
              : 'report.html',
          suite: item.suiteId ?? batch.suiteId,
          occurrence: item.occurrence,
          status: item.status,
          digest: item.caseHash,
          contextHash: item.contextHash,
          sceneHash: item.sceneHash,
          selection: batch.suiteIds
            ? { suiteIds: batch.suiteIds }
            : { suite: batch.suiteId, testId: batch.cases.length === 1 ? item.testId : undefined },
          http: item.http,
          screenshots: item.screenshots?.filter((s) => s.status === 'saved').length,
          run: item.run,
        };
        const entries = historyByCase.get(item.testId) ?? [];
        entries.push(result);
        historyByCase.set(item.testId, entries);
        if (!latest.has(item.testId)) latest.set(item.testId, result);
      }
    cache((connection) => {
      connection.exec('DELETE FROM executions');
      const put = connection.prepare('INSERT INTO executions VALUES (?,?,?,?,?,?)');
      for (const [id, entries] of historyByCase)
        for (const entry of entries) {
          put.run(
            id,
            entry.batch,
            entry.occurrence ?? null,
            entry.suite ?? null,
            entry.status,
            entry.run?.durationMs ?? null,
          );
        }
      for (const row of connection
        .prepare(
          `
        SELECT test,COUNT(*) AS completed, SUM(status='passed') AS passed,AVG(duration) AS average
        FROM executions WHERE status IN ('passed','failed') GROUP BY test
      `,
        )
        .all()) {
        statistics.set(String(row.test), {
          completed: Number(row.completed),
          passed: Number(row.passed),
          averageMs: row.average === null ? undefined : Math.round(Number(row.average)),
        });
      }
    });
  }
  async function get(input: unknown) {
    await current();
    const q = query.parse(input);
    const list = !q.test && q.group !== undefined ? branch(q.group) : undefined;
    const members = q.node === undefined ? undefined : new Set(list?.[q.node]?.members ?? []);
    const search = q.search.toLowerCase();
    let filtered: RecordSummary[] = [];
    const groups = new Map<string, number>();
    let total = 0;
    let paged = false;
    if (db && !members && !search.includes('\n') && !search.includes('\0')) {
      try {
        const params: string[] = [];
        const conditions: string[] = [];
        if (q.group !== undefined) {
          conditions.push('section=?');
          params.push(q.group);
        }
        if (search) {
          conditions.push('instr(terms,?)');
          params.push(search);
        }
        const from = ' FROM catalogue ' + (conditions.length ? 'WHERE ' + conditions.join(' AND ') : '');
        if (!search && q.group === undefined) {
          for (const [group, items] of groupsById) groups.set(group, items.length);
          total = records.length;
        } else {
          for (const row of db
            .prepare('SELECT section,COUNT(*) AS n' + from + ' GROUP BY section ORDER BY MIN(position)')
            .all(...params)) {
            groups.set(String(row.section), Number(row.n));
            total += Number(row.n);
          }
        }
        filtered = db
          .prepare('SELECT position' + from + ' ORDER BY position LIMIT 50 OFFSET ?')
          .all(...params, q.offset)
          .map((row) => records[Number(row.position)]);
        paged = true;
      } catch {
        db.close();
        db = undefined;
        groups.clear();
      }
    }
    if (!paged) {
      const candidates = q.group === undefined ? records : (groupsById.get(q.group) ?? []);
      filtered = candidates.filter(
        (row) =>
          (!members || members.has(row.id)) &&
          (!search || termsById.get(row.id)!.some((term) => term.includes(search))),
      );
      for (const row of filtered) groups.set(row.group, (groups.get(row.group) ?? 0) + 1);
      total = filtered.length;
    }
    const history = (id: string) =>
      (historyByCase.get(id) ?? []).filter((r) => q.suite === undefined || r.suite === q.suite);
    const select = (id: string) =>
      id === q.test
        ? history(id).find((r) => !q.occurrence || r.occurrence === q.occurrence)
        : latest.get(id);
    const stale = new Set<string>();
    const variants = new Map<string, number>();
    const summary = (row: RecordSummary) => {
      const result = select(row.id);
      return {
        ...row,
        variant: variants.get(row.id),
        environment: definitions.get(row.id)?.sceneId,
        status: result?.status,
        batch: result?.batch,
        stale: stale.has(row.id),
      };
    };
    const variantKeys = new Map<string, number>();
    if (members)
      for (const row of filtered) {
        const definition = definitions.get(row.id)!;
        const key = JSON.stringify([
          definition.sceneId,
          definition.action,
          definition.inputs,
          definition.setup,
          definition.steps,
          definition.expect,
          definition.outcomes,
          definition.events,
          definition.timeoutMs,
          definition.mock,
        ]);
        if (!variantKeys.has(key)) variantKeys.set(key, variantKeys.size + 1);
        variants.set(row.id, variantKeys.get(key)!);
      }
    const item = q.test ? byId.get(q.test) : undefined;
    if (q.test && !item) throw Error('用例不存在');
    const result = item ? select(item.id) : undefined;
    const rows = paged ? filtered : filtered.slice(q.offset, q.offset + 50);
    const visibleIds = new Set(rows.map((row) => row.id));
    if (item) visibleIds.add(item.id);
    for (const node of list?.slice(q.page, q.page + 100) ?? [])
      for (const id of node.members) visibleIds.add(id);
    for (const id of visibleIds) {
      const entry = select(id);
      if (!entry) continue;
      if (
        entry.digest !== byId.get(id)?.digest ||
        (entry.contextHash && entry.contextHash !== executionContextHash(project.config, entry.suite, id)) ||
        (entry.sceneHash &&
          entry.selection &&
          entry.sceneHash !== (await sceneSignature(entry.selection).catch(() => undefined)))
      )
        stale.add(id);
    }
    const run = item && !stale.has(item.id) ? result?.run : undefined;
    const graph: Node[] = item
      ? path(item.id)
      : (list ??
        Array.from(groups, ([group, count]) => ({
          kind: '业务',
          label: group,
          key: group,
          parent: -1,
          count,
        })));
    const model =
      !item && !list
        ? { nodes: graph, identities: [], children: new Set<number>() }
        : (graphCache.get(graph) ?? describeGraph(graph, !!list));
    if (item || list) graphCache.set(graph, model);
    const pageSize = !item && !list ? 99 : 100;
    const nodes = graph.slice(q.page, q.page + pageSize).map((node, i) => {
      const { kind, label, key, parent, detail, ref } = node;
      const totals: Record<string, number> = {};
      const index = q.page + i;
      const shared = list?.[index];
      if (shared)
        for (const [j, id] of shared.members.entries()) {
          const result = latest.get(id);
          let status = 'pending';
          if (result) {
            if (stale.has(id)) status = 'stale';
            else if (result.run)
              status =
                nodeStatus(path(id)[shared.positions[j]], result.run) ??
                (result.status === 'running' ? 'pending' : 'skipped');
            else status = result.status;
          }
          totals[status] = (totals[status] ?? 0) + 1;
        }
      const ancestors: string[] = [];
      for (let p = parent; p >= 0; p = graph[p].parent) ancestors.push(model.identities[p]);
      return {
        totals,
        identity: model.identities[index] ?? key,
        ancestors,
        hasChildren: model.children.has(index),
        previous: parent >= 0 && parent < q.page ? { label: graph[parent].label, index: parent } : undefined,
        dependencies: node.dependencies,
        index: q.page + i,
        kind,
        label,
        key,
        parent,
        detail,
        ref,
        count: item ? undefined : (list?.[q.page + i]?.members.length ?? groups.get(key)),
        status: item ? nodeStatus(node, run) : undefined,
      };
    });
    const actions = [];
    const ref = item && q.expand !== undefined ? graph[q.expand]?.ref : undefined;
    if (ref) {
      catalogue ??= scenes.load();
      await catalogue;
      const queue = [ref];
      const seen = new Set<string>();
      for (const entry of queue) {
        const id = JSON.stringify(entry);
        if (seen.has(id)) continue;
        seen.add(id);
        const { value, file } = await scenes.getAction(entry.sceneId, entry.actionId);
        actions.push({
          ...entry,
          source: relative(project.project, file),
          sceneName: scenes.getScene(entry.sceneId).name,
          name: value.name,
          steps: value.steps.map((step) => {
            if (step.type === 'call')
              queue.push({ sceneId: step.sceneId ?? entry.sceneId, actionId: step.actionId });
            return { type: step.type, id: step.id, target: 'target' in step ? step.target : undefined };
          }),
        });
      }
    }
    const cachedStats = item && q.suite === undefined ? statistics.get(item.id) : undefined;
    const attempts =
      item && !cachedStats
        ? history(item.id).filter((r) => r.status === 'passed' || r.status === 'failed')
        : [];
    const durations = attempts.flatMap((r) => (r.run?.durationMs === undefined ? [] : [r.run.durationMs]));
    return {
      revision,
      nodes,
      pageSize,
      variantCount: variantKeys.size,
      nodeCount: graph.length,
      actions,
      total,
      rows: rows.map(summary),
      selected: item && {
        ...summary(item),
        reportFile: result?.reportFile,
        http: result?.http,
        screenshots: result?.screenshots,
        environment: definitions.get(item.id)?.sceneId,
        statistics: cachedStats ?? {
          completed: attempts.length,
          passed: attempts.filter((r) => r.status === 'passed').length,
          averageMs: durations.length
            ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
            : undefined,
        },
        history: history(item.id).map(({ batch, suite, status, occurrence }) => ({
          batch,
          suite,
          status,
          occurrence,
        })),
        runId: result?.run?.runId,
        suites: [...(suitesByCase.get(item.id) ?? [])],
      },
    };
  }
  return {
    get backend() {
      return db ? 'sqlite' : 'memory';
    },
    current,
    get,
    reports,
    get revision() {
      return revision;
    },
    close() {
      watcher?.close();
      db?.close();
    },
  };
}
