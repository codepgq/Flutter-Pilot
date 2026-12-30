import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, lstat, realpath, readdir, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';

const here = fileURLToPath(new URL('../', import.meta.url));
const api = () => createRequire(import.meta.url)('../dist/debug-runner.cjs');
const reportCsp = (res) =>
  res.setHeader(
    'content-security-policy',
    `default-src 'none'; script-src ${api().debugReportScriptHash}; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'`,
  );
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const casesafe = /^(?:[1-9]\d{0,3}|10000)(?:\.html|\.jsonl?|\.evidence\.json|\.screen-[1-9]\d{0,2}\.png)$/;
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    'run-id': { type: 'string' },
    help: { type: 'boolean' },
    'issue-id': { type: 'string' },
    profile: { type: 'string' },
    'mock-scene': { type: 'string', multiple: true },
    runtime: { type: 'string' },
    duration: { type: 'string' },
    'runner-timeout': { type: 'string' },
    steps: { type: 'string' },
    seed: { type: 'string' },
    offset: { type: 'string' },
    limit: { type: 'string' },
    mode: { type: 'string' },
    'scan-percent': { type: 'string' },
    'stress-percent': { type: 'string' },
    focus: { type: 'string' },
    'defer-targets': { type: 'string' },
    headless: { type: 'boolean' },
    headed: { type: 'boolean' },
    'device-lifecycle': { type: 'boolean' },
    'page-visibility': { type: 'boolean' },
    file: { type: 'string' },
    revision: { type: 'string' },
    'test-version': { type: 'string' },
    project: { type: 'string' },
    'batch-id': { type: 'string' },
    'continue-on-error': { type: 'boolean' },
    'queue-worker': { type: 'boolean' },
    'quick-revision': { type: 'string' },
    'definition-hash': { type: 'string' },
    position: { type: 'string' },
    reports: { type: 'string' },
    subset: { type: 'string' },
    suites: { type: 'string' },
    suite: { type: 'string' },
    test: { type: 'string' },
    'existing-only': { type: 'boolean' },
    live: { type: 'boolean' },
    'manual-login': { type: 'boolean' },
    'hold-after-run': { type: 'boolean' },
    phase: { type: 'string' },
    device: { type: 'string' },
    flutter: { type: 'string' },
  },
});
const [command, batchId] = positionals;
const workspace = resolve(values.project ?? process.cwd());
async function queuedWebHash(selection) {
  const definition = await api().readDebugProject(workspace);
  if (definition.config.runtime !== 'web') return undefined;
  const { cases } = api().debugSelection(definition.config, definition.tests, selection);
  return (await api().freezeDebugDefinition(definition, cases)).configHash;
}
const reportDir = resolve(values.reports ?? join(workspace, '.flutter-pilot', 'reports'));
const json = (res, status, data) =>
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const report = (id) => readJson(join(reportDir, id, 'batch.json'));
async function callOwner(id, method = 'GET', next, occurrence, directory = reportDir) {
  const owner = await readJson(join(directory, id, 'runner.json')).catch(() => undefined);
  if (!owner || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(owner.base) || !uuid.test(owner.token)) return;
  const path = owner.path ?? `/${id}`;
  if (path !== `/${id}` && !new RegExp(`^/[a-f0-9-]{36}/control/${id}$`).test(path)) return;
  const res = await fetch(`${owner.base}${path}`, {
    method,
    redirect: 'error',
    headers: {
      authorization: `Bearer ${owner.token}`,
      ...(next === undefined ? {} : { 'x-pilot-next': String(next) }),
      ...(occurrence === undefined ? {} : { 'x-pilot-occurrence': occurrence }),
    },
    signal: AbortSignal.timeout(2000),
  }).catch(() => undefined);
  return res?.ok ? res.json() : undefined;
}
const expose = async (handle) => {
  const server = createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader(
      'content-security-policy',
      "default-src 'none'; script-src 'self'; worker-src blob:; connect-src 'self'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    );
    if (req.headers.host !== new URL(base).host || (req.headers.origin && req.headers.origin !== base)) {
      json(res, 403, { error: '只允许本机同源访问。' });
      return;
    }
    Promise.resolve(handle(req, res, base)).catch(() => {
      if (!res.headersSent) json(res, 400, { error: '操作失败；检查配置、运行状态或报告文件。' });
      else res.end();
    });
  });
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  return { server, base: `http://127.0.0.1:${server.address().port}` };
};
const stopServer = async (server) => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
};
const launch = (
  id,
  signal,
  onChange,
  selection = {
    subset: values.subset === undefined ? undefined : JSON.parse(values.subset),
    suiteIds: values.suites === undefined ? undefined : JSON.parse(values.suites),
    suite: values.suite,
    testId: values.test,
  },
  onControl,
) =>
  api().runDebugSuite({
    expectedHash: values['definition-hash'],
    workspace,
    ...selection,
    continueOnError: values['continue-on-error'],
    batchId: id,
    reportDir,
    resources: join(here, 'resources'),
    device: values.device ?? process.env.PILOT_E2E_DEVICE,
    flutterBin: values.flutter,
    signal,
    onChange,
    onControl,
  });

// The VM address contains a token, so it is read from the environment and not from arguments.
const environmentVmUri = process.env.PILOT_VM_URI;
delete process.env.PILOT_VM_URI;
const monkeyHost = (vmUri = environmentVmUri) => ({
  vmUri,
  workspace,
  node: process.execPath,
  entry: join(here, 'dist', 'pilot-debug.mjs'),
});
const usage =
  '用法：npm run pilot-debug -- [monkey --help|list|save-test|quick|run|center|migrate-tests|status ID|cancel ID|report ID|next ID|verify-definition ID|prepare-permissions] --project DIR [--suite ID|--test ID] [--device DEVICE]';
const monkeyUsage = `用法：pilot-debug monkey <命令> [--project DIR]
  profiles | list
  quick | plan [--existing-only | --manual-login] [--hold-after-run] [--profile ID] [--mock-scene ID ...] [--steps N | --duration SEC] [--device ID] [--file JSON]
  preflight | run  [--profile ID] [--file JSON] [--runtime flutter|web] [--mode MODE]
                   [--mock-scene ID ...] [--duration SEC] [--steps N] [--seed N]
                   [--scan-percent N] [--stress-percent N] [--focus JSON] [--defer-targets JSON]
                   [--runner-timeout SEC] [--device ID] [--device-lifecycle]
                   [--headed | --headless] [--page-visibility]
  quick | plan --live --device ID   接入已运行的 App；VM 地址通过环境变量 PILOT_VM_URI 传入
  status | report | pause | resume | cancel  --run-id ID
  resume --run-id ID --device DEVICE --phase login|release
  issues | graph  --run-id ID [--offset N] [--limit 1..200]
  replay | minimize | export  --run-id 原任务ID --issue-id 异常ID`;
class MonkeyUsageError extends Error {}
function monkeyNumber(flag, min, max) {
  const raw = values[flag];
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min || value > max)
    throw new MonkeyUsageError(`--${flag} 应为 ${min}–${max} 的整数。`);
  return value;
}
async function monkeyCommand(subcommand) {
  const quick = ['quick', 'plan'].includes(subcommand);
  const launch = quick || ['preflight', 'run'].includes(subcommand);
  const evidence = ['issues', 'graph'].includes(subcommand);
  const issue = ['replay', 'minimize', 'export'].includes(subcommand);
  const byRun =
    evidence || issue || ['status', 'report', 'pause', 'resume', 'cancel', 'worker'].includes(subcommand);
  if (positionals.length !== 2 || (!launch && !byRun && !['profiles', 'list'].includes(subcommand)))
    throw new MonkeyUsageError(monkeyUsage);
  const allowed = new Set([
    'project',
    ...(launch
      ? [
          'file',
          'profile',
          'mock-scene',
          'runtime',
          'mode',
          'scan-percent',
          'stress-percent',
          'focus',
          'defer-targets',
          'headed',
          'headless',
          'device-lifecycle',
          'page-visibility',
          'device',
          'duration',
          'runner-timeout',
          'steps',
          'seed',
        ]
      : []),
    ...(quick ? ['existing-only'] : []),
    ...(launch ? ['live', 'manual-login', 'hold-after-run'] : []),
    ...(subcommand === 'resume' ? ['phase', 'device'] : []),
    ...(byRun ? ['run-id'] : []),
    ...(evidence ? ['offset', 'limit'] : []),
    ...(issue ? ['issue-id'] : []),
  ]);
  if (quick)
    for (const key of ['runtime', 'headed', 'headless', 'device-lifecycle', 'page-visibility'])
      allowed.delete(key);
  for (const key of Object.keys(values)) {
    if (!allowed.has(key)) throw new MonkeyUsageError(`monkey ${subcommand} 不支持 --${key}。`);
    if (values[key] === '') throw new MonkeyUsageError(`--${key} 不能为空。`);
  }
  const runId = values['run-id'],
    issueId = values['issue-id'];
  if (byRun && !uuid.test(runId)) throw new MonkeyUsageError('请提供有效的 --run-id。');
  if (issue && !/^[a-f0-9]{24}$/.test(issueId)) throw new MonkeyUsageError('请提供有效的 --issue-id。');
  if (launch) {
    if (values.headless && values.headed) throw new MonkeyUsageError('--headless 和 --headed 不能同时指定。');
    const request = values.file ? await readJson(resolve(values.file)) : {};
    if (!request || typeof request !== 'object' || Array.isArray(request))
      throw new MonkeyUsageError('--file 必须是 Monkey 请求 JSON 对象。');
    // A CLI Mock override changes the selection, including its single/multiple form.
    if (values['mock-scene']) {
      delete request.mockSceneId;
      delete request.mockSceneIds;
      if (values['mock-scene'].length === 1) request.mockSceneId = values['mock-scene'][0];
      else request.mockSceneIds = values['mock-scene'];
    }
    for (const [key, value] of Object.entries({
      existingOnly: values['existing-only'],
      live: values.live,
      manualLogin: values['manual-login'],
      holdAfterRun: values['hold-after-run'],
      profileId: values.profile,
      runtime: values.runtime,
      mode: values.mode,
      headless: values.headed ? false : values.headless,
      flutterDeviceLifecycle: values['device-lifecycle'],
      webCycleVisibility: values['page-visibility'],
      deviceId: values.device,
      durationSeconds: monkeyNumber('duration', 1, 14400),
      runnerTimeoutSeconds: monkeyNumber('runner-timeout', 1, 14400),
      maxSteps: monkeyNumber('steps', 1, 100000),
      seed: monkeyNumber('seed', 0, 0xffffffff),
    }))
      if (value !== undefined) request[key] = value;
    const jsonOption = (name) => {
      try {
        return JSON.parse(values[name]);
      } catch {
        throw new MonkeyUsageError(`--${name} 必须是有效的 JSON。`);
      }
    };
    const planning = {
      scanPercent: monkeyNumber('scan-percent', 0, 99),
      stressPercent: monkeyNumber('stress-percent', 0, 99),
      focus: values.focus === undefined ? undefined : jsonOption('focus'),
    };
    for (const [key, value] of Object.entries(planning))
      if (value !== undefined) request.planning = { ...request.planning, [key]: value };
    if (values['defer-targets'] !== undefined) request.deferTargets = jsonOption('defer-targets');
    if (quick)
      return subcommand === 'plan'
        ? api().planQuickMonkey(workspace, request)
        : api().quickRunMonkey(monkeyHost(), request);
    if (
      !request.profileId &&
      !request.verify &&
      !request.start &&
      request.runtime === undefined &&
      Object.keys(request).every((key) =>
        [
          'live',
          'manualLogin',
          'holdAfterRun',
          'mockSceneId',
          'mockSceneIds',
          'setup',
          'deviceId',
          'durationSeconds',
          'maxSteps',
          'seed',
          'mode',
          'planning',
          'deferTargets',
          'ignoreTargets',
          'runnerTimeoutSeconds',
          'webAssets',
        ].includes(key),
      )
    ) {
      return subcommand === 'preflight'
        ? api().planQuickMonkey(workspace, request)
        : api().quickRunMonkey(monkeyHost(), { ...request, openReport: false });
    }
    return subcommand === 'preflight'
      ? api().preflightMonkey(workspace, request)
      : api().startMonkey(monkeyHost(), request);
  }
  if (subcommand === 'worker') {
    const abort = new AbortController();
    const stop = () => abort.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      return await api().runMonkeyWorker(workspace, runId, join(here, 'resources'), abort.signal);
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  }
  if (subcommand === 'profiles') return api().listMonkeyProfiles(workspace);
  if (subcommand === 'status' || subcommand === 'report') return api().getMonkeyRun(workspace, runId);
  if (subcommand === 'list') return api().listMonkeyRuns(workspace);
  if (['pause', 'resume', 'cancel'].includes(subcommand))
    return api().controlMonkey(workspace, runId, subcommand, {
      phase: values.phase,
      deviceId: values.device,
    });
  if (evidence) {
    const offset = monkeyNumber('offset', 0, 100000) ?? 0;
    const limit = monkeyNumber('limit', 1, 200) ?? 100;
    return api().monkeyEvidence(workspace, runId, subcommand, offset, limit);
  }
  if (['replay', 'minimize'].includes(subcommand))
    return api().startMonkey(monkeyHost(), {}, undefined, {
      sourceRunId: runId,
      issueId,
      minimize: subcommand === 'minimize',
    });
  if (subcommand === 'export') return api().exportMonkeyCase(workspace, runId, issueId);
  throw new MonkeyUsageError(monkeyUsage);
}

async function main() {
  if (values.help) return console.log(command === 'monkey' ? monkeyUsage : usage);
  if (command === 'monkey') {
    console.log(JSON.stringify(await monkeyCommand(batchId), null, 2));
  } else if (command === 'save-test') {
    const version = values['test-version'] === undefined ? undefined : Number(values['test-version']);
    if (
      !values.file ||
      (version !== undefined && ![2, 3].includes(version)) ||
      (values.revision !== undefined && !/^[a-f0-9]{64}$/.test(values.revision))
    )
      throw Error('请指定 --file FILE，版本为 2 或 3，更新时附带 --revision HASH。');
    const value = await readJson(values.file);
    const saved = await api().saveTestCase(workspace, value, values.revision, version);
    console.log(JSON.stringify({ id: saved.id, revision: saved.resourceRevision, file: saved.file }));
  } else if (command === 'migrate-tests') {
    const mode = values.mode ?? 'preview';
    if (!['preview', 'apply', 'rollback'].includes(mode))
      throw Error('迁移模式应为 preview、apply 或 rollback。');
    console.log(JSON.stringify(await api().migrateTests(workspace, mode)));
  } else if (command === 'quick') {
    const result = await api().runQuickTest(
      workspace,
      fileURLToPath(import.meta.url),
      values['batch-id'] ?? randomUUID(),
      values.mode,
      values['quick-revision'],
    );
    console.log(JSON.stringify(result));
    if (!result.passed) process.exitCode = 1;
  } else if (command === 'list') {
    const offset = Number(values.offset ?? 0);
    const limit = Number(values.limit ?? 100);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 200)
      throw Error('offset 须为非负整数，limit 须为 1 到 200。');
    const count = values.limit || values.offset ? limit : undefined;
    console.log(JSON.stringify(await api().listTestDefinitions(workspace, offset, count), null, 2));
  } else if (command === 'verify-definition') {
    if (!uuid.test(batchId ?? '')) throw new Error('需要有效的批次 ID。');
    const saved = await readJson(join(reportDir, batchId, 'definition.json'));
    if (saved?.version !== 1 || saved.recoveryVersion !== 1 || !/^[a-f0-9]{64}$/.test(saved.configHash))
      throw new Error('该报告没有可校验的恢复元数据。');
    const { matches, configHash } = await api().verifyDebugDefinition(
      workspace,
      { subset: saved.subset, suiteIds: saved.suiteIds, suite: saved.suiteId, testId: saved.testId },
      saved.configHash,
    );
    console.log(JSON.stringify({ matches, configHash, sourceRevision: saved.sourceRevision }, null, 2));
    if (!matches) process.exitCode = 1;
  } else if (['status', 'cancel', 'report', 'next'].includes(command)) {
    if (!uuid.test(batchId ?? '')) throw new Error('需要有效的批次 ID。');
    const next = command === 'next' ? Number(values.position) : undefined;
    if (command === 'next' && (!Number.isInteger(next) || next < 1 || next > 99))
      throw new Error('下一例位置无效（零基批次位置）。');
    const last = await report(batchId).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!last) {
      const center = await api().findDebugCenter(workspace);
      if (!center) throw new Error('当前项目没有此批次。');
      const status = await api().debugCenterRequest(center, `batch/${batchId}`);
      if (!status.ok) throw new Error('当前项目没有此批次。');
      const current = await status.json();
      if (command === 'cancel') {
        const result = await api().debugCenterRequest(center, `cancel/${batchId}`, { method: 'POST' });
        if (!result.ok) throw new Error('取消未确认，请检查测试中心。');
        console.log(JSON.stringify(await result.json(), null, 2));
        return;
      }
      if (command === 'next') {
        const occurrence = current.live && current.report?.cases?.[next]?.occurrence;
        if (!uuid.test(occurrence ?? '')) throw new Error('此批次尚无可移动的执行中用例。');
        const result = await fetch(`${center}next/${batchId}`, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(7000),
          headers: {
            'x-pilot-center': '1',
            'x-pilot-next': String(next),
            'x-pilot-occurrence': occurrence,
          },
        });
        if (!result.ok) throw new Error('未确认调整，请检查测试中心。');
        console.log(JSON.stringify(await result.json(), null, 2));
        return;
      }
      if (command === 'report' && current.reportPath) console.log(current.reportPath);
      console.log(JSON.stringify(current.report, null, 2));
      return;
    }
    if (
      last.projectKey !==
      createHash('sha256')
        .update(await realpath(workspace))
        .digest('hex')
    )
      throw new Error('批次不属于当前项目。');
    const occurrence = command === 'next' ? (await callOwner(batchId))?.cases?.[next]?.occurrence : undefined;
    if (command === 'next' && !occurrence) throw new Error('未找到可移动的用例。');
    const live =
      command === 'report'
        ? undefined
        : await callOwner(batchId, ['cancel', 'next'].includes(command) ? 'POST' : 'GET', next, occurrence);
    if (live) {
      console.log(JSON.stringify(live, null, 2));
      return;
    }
    if (command === 'cancel' || command === 'next') throw new Error('无法确认运行器在线，未确认请求。');
    const dir = join(reportDir, batchId);
    if (command === 'report')
      console.log(join(dir, last.status === 'running' ? 'batch.json' : 'report.html'));
    const result = await api().recoverDebugReport(dir, last);
    console.log(
      JSON.stringify(
        last.status === 'running' ? { ...result, note: api().offlineReportNote } : result,
        null,
        2,
      ),
    );
  } else if (command === 'prepare-permissions') {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      await api().prepareDebugPermissions(join(here, 'resources'), controller.signal);
      console.log('私有 Appium 驱动已准备；未附着设备或变更权限。');
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  } else if (command === 'run') {
    const center = !values['queue-worker'] && (await api().findDebugCenter(workspace));
    if (center) {
      if (values['batch-id'] || values.reports || values.flutter)
        throw Object.assign(new Error('测试中心在线，请使用其报告路径和 SDK 配置。'), {
          code: 'CENTER_OWNS_RUN_SETTINGS',
        });
      const result = await api().enqueueDebugBatch(center, {
        continueOnError: values['continue-on-error'],
        subset: values.subset === undefined ? undefined : JSON.parse(values.subset),
        suiteIds: values.suites === undefined ? undefined : JSON.parse(values.suites),
        suiteId: values.suite,
        testId: values.test,
        deviceId: values.device,
      });
      console.log(JSON.stringify({ id: result.batchId, status: result.status }, null, 2));
      return;
    }
    const id = values['batch-id'] ?? randomUUID(),
      token = randomUUID(),
      controller = new AbortController();
    if (!uuid.test(id)) throw new Error('批次 ID 无效。');
    let state = { id, status: 'running' },
      control;
    const { server, base } = await expose(async (req, res) => {
      if (req.url !== `/${id}` || req.headers.authorization !== `Bearer ${token}`) return json(res, 403, {});
      if (req.method === 'POST') {
        const next = req.headers['x-pilot-next'];
        if (next === undefined) controller.abort();
        else if (!(await control?.next(Number(next), req.headers['x-pilot-occurrence'])))
          return json(res, 409, { error: '目标用例已开始或不可移动。' });
      }
      json(res, 200, state);
    });
    const stop = () => controller.abort();
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    let owner;
    try {
      const task = launch(
        id,
        controller.signal,
        (report) => {
          state = report;
          owner ??= writeFile(join(reportDir, id, 'runner.json'), JSON.stringify({ base, token }), {
            mode: 0o600,
          });
          void owner.catch(() => {});
        },
        undefined,
        (value) => {
          control = value;
        },
      );
      console.error(`批次：${id}`);
      const result = await task;
      process.exitCode = { passed: 0, failed: 1, cancelled: 130 }[result.status] ?? 2;
      console.log(
        JSON.stringify(
          {
            id,
            status: result.status,
            coldStarts: result.coldStarts,
            failure: result.failure,
            cases: result.cases.map(({ testId, status, run }) => ({ testId, status, failure: run?.failure })),
            report: join(reportDir, id, 'report.html'),
          },
          null,
          2,
        ),
      );
    } finally {
      await owner?.catch(() => {});
      await rm(join(reportDir, id, 'runner.json'), { force: true });
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      await stopServer(server);
    }
  } else if (command === 'center') {
    const root = await realpath(workspace);
    const project = join(root, '.flutter-pilot');
    await api()
      .ensureProjectDocs(project)
      .catch((error) => console.warn('无法同步项目使用手册', error.message));
    let migration = await api().autoMigrateTests(root);
    let flow, opening;
    async function openFlow() {
      if (flow) return flow;
      opening ??= api().createFlowIndex(root);
      try {
        flow = await opening;
        return flow;
      } finally {
        opening = undefined;
      }
    }
    if (!migration) {
      try {
        await openFlow();
      } catch (error) {
        if (!(await lstat(join(project, 'tests')).catch(() => undefined))) throw error;
        migration =
          '无法读取测试目录，请核对 tests/index.json、用例、套件引用和 launch 启动配置。修复后页面会自动刷新。';
      }
    }
    const projectKey = createHash('sha256').update(root).digest('hex');
    const directories = [...new Set([reportDir, join(project, 'reports')])];
    const completedReports = new Map();
    const locateReport = async (id) => {
      for (const directory of directories) {
        const folder = await lstat(join(directory, id)).catch(() => undefined);
        if (!folder?.isDirectory()) continue;
        const path = join(directory, id, 'batch.json');
        const info = await lstat(path).catch(() => undefined);
        if (!info?.isFile()) continue;
        const saved = completedReports.get(path);
        if (saved && info.mtimeMs === saved.modified && info.size === saved.size) return saved.entry;
        const report = await readJson(path).catch(() => undefined);
        if (report?.projectKey === projectKey && report.id === id) {
          const entry = { directory, report };
          if (report.status !== 'running')
            completedReports.set(path, { modified: info.mtimeMs, size: info.size, entry });
          return entry;
        }
      }
    };
    const knownReports = async () => {
      const ids = new Set(
        (await Promise.all(directories.map((dir) => readdir(dir).catch(() => []))))
          .flat()
          .filter((id) => uuid.test(id)),
      );
      return (await Promise.all([...ids].map(locateReport))).filter(Boolean);
    };
    const controlReport = async (id, method, next, occurrence) => {
      const location = uuid.test(id) && (await locateReport(id));
      if (location?.report.status === 'running')
        return callOwner(id, method, next, occurrence, location.directory);
    };
    await mkdir(reportDir, { recursive: true, mode: 0o700 });
    const token = randomUUID();
    let launching, launchFailure;
    let dispatching = false;
    let stopping = false;
    const queue = [];
    const observedRuns = new Set();
    const safeEnd = (last) =>
      ['passed', 'failed'].includes(last.status) &&
      ['browser_confirmed', 'machine_confirmed', 'simulator_confirmed'].includes(last.cleanup);
    const drain = async () => {
      if (dispatching || stopping || !queue.length) return;
      dispatching = true;
      try {
        for (const { directory, report } of await knownReports()) {
          if (report.status === 'running') {
            if (await callOwner(report.id, 'GET', undefined, undefined, directory)) {
              observedRuns.add(report.id);
              return;
            }
            if (!observedRuns.has(report.id) && report.startedAt < queue[0]?.queuedAt) continue;
          } else if (!observedRuns.has(report.id) || safeEnd(report)) {
            observedRuns.delete(report.id);
            continue;
          }
          queue.length = 0;
          launchFailure = '此前批次的清理未确认，未派发排队项。请核对报告和设备状态。';
          return;
        }
        if (stopping || !queue.length) return;
        const { id, selection } = queue.shift();
        launching = id;
        launchFailure = undefined;
        try {
          const child = spawn(
            process.execPath,
            [
              fileURLToPath(import.meta.url),
              'run',
              '--queue-worker',
              ...(selection.expectedHash ? ['--definition-hash', selection.expectedHash] : []),
              '--project',
              workspace,
              '--reports',
              reportDir,
              '--batch-id',
              id,
              ...(selection.continueOnError ? ['--continue-on-error'] : []),
              ...(selection.subset ? ['--subset', JSON.stringify(selection.subset)] : []),
              ...(selection.suiteIds ? ['--suites', JSON.stringify(selection.suiteIds)] : []),
              ...(selection.suite ? ['--suite', selection.suite] : []),
              ...(selection.testId ? ['--test', selection.testId] : []),
              ...((selection.deviceId ?? values.device)
                ? ['--device', selection.deviceId ?? values.device]
                : []),
              ...(values.flutter ? ['--flutter', values.flutter] : []),
            ],
            { detached: true, stdio: 'ignore', windowsHide: true },
          );
          await new Promise((done, fail) => {
            child.once('error', fail);
            child.once('exit', done);
            child.unref();
          });
          const last = await report(id);
          if (!safeEnd(last)) throw new Error('unsafe terminal state');
        } catch {
          queue.length = 0;
          launchFailure = '批次未正常结束，未派发其余排队项。请核对报告和设备状态。';
        } finally {
          launching = undefined;
        }
      } finally {
        dispatching = false;
      }
    };
    const tick = () =>
      void drain().catch(() => {
        launchFailure = '无法确认运行状态，未派发排队项。';
      });
    const { server, base } = await expose(async (req, res) => {
      const path = req.url ?? '';
      if (!path.startsWith(`/${token}/`)) return json(res, 404, {});
      const route = path.slice(token.length + 2);
      if (req.method === 'GET') {
        if (route === '' || route === 'center.mjs') {
          const file = route === '' ? 'debug-center.html' : 'debug-center.mjs';
          return res
            .writeHead(200, {
              'content-type': route ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8',
            })
            .end(await readFile(join(here, 'resources', 'testing', file)));
        }
        if (route === 'monkey/profiles') return json(res, 200, await api().listMonkeyProfiles(workspace));
        if (route === 'monkey/runs') {
          const { runs } = await api().listMonkeyRuns(workspace);
          return json(res, 200, {
            runs: runs.map(({ runId, runtime, status }) => ({ runId, runtime, status })),
          });
        }
        const monkey = /^monkey\/([a-f0-9-]{36})(?:\/(issues|graph))?$/.exec(route);
        if (monkey)
          return json(
            res,
            200,
            monkey[2]
              ? await api().monkeyEvidence(workspace, monkey[1], monkey[2], 0, 100, true)
              : await api().getMonkeyRun(workspace, monkey[1]),
          );
        const monkeyReport = /^monkey-report\/([a-f0-9-]{36})\/(.+)$/.exec(route);
        if (monkeyReport) {
          const resource = await api().monkeyReportResource(workspace, monkeyReport[1], monkeyReport[2]);
          if (resource.type.startsWith('text/html')) reportCsp(res);
          return res.writeHead(200, { 'content-type': resource.type }).end(resource.data);
        }
        if (route === 'definitions') return json(res, 200, await api().readDebugDefinitions(workspace));
        if (/^api(?:\?suiteOffset=\d+)?$/.test(route)) {
          const offset = Number(route.split('=')[1] ?? 0);
          if (migration) {
            if (await lstat(join(project, 'tests/index.json')).catch(() => undefined))
              await openFlow().catch(() => undefined);
            if (!flow) return json(res, 200, { projectKey, migration, tests: [], suites: [], history: [] });
            migration = undefined;
          }
          const { config, tests } = await flow.current();
          const allReports = (await knownReports()).sort((a, b) => b.report.startedAt - a.report.startedAt);
          const history = allReports
            .map(({ report: { id, status, startedAt, suiteId, coldStarts, cases } }) => ({
              id,
              status,
              startedAt,
              suiteId,
              coldStarts,
              tests: cases.map(({ testId, status }) => ({ testId, status })),
              screenshots: cases.reduce(
                (total, item) =>
                  total +
                  (item.screenshotCount ??
                    item.screenshots?.filter(({ status }) => status === 'saved').length ??
                    0),
                0,
              ),
            }))
            .sort((a, b) => b.startedAt - a.startedAt)
            .slice(0, 100);
          let current;
          if (launching && history.some(({ id, status }) => id === launching && status !== 'running'))
            launching = undefined;
          const pending = history.filter(({ status }) => status === 'running').slice(0, 3);
          let interrupted;
          if (!current) {
            for (const { id } of pending) {
              if ((current = await controlReport(id, 'GET'))) {
                if (launching === id) launching = undefined;
                break;
              }
            }
            if (!current && pending.length) {
              const location = await locateReport(pending[0].id);
              if (location?.report.status === 'running')
                interrupted = {
                  report: await api().recoverDebugReport(
                    join(location.directory, location.report.id),
                    location.report,
                  ),
                  note: api().offlineReportNote,
                };
            }
          }
          flow.reports([
            ...(current ? [current] : []),
            ...allReports
              .map(({ report }) => {
                if (report.status !== 'running' || report.id === current?.id) return report;
                const recovered = interrupted?.report.id === report.id ? interrupted.report : report;
                return {
                  ...recovered,
                  status: 'uncertain',
                  cases: recovered.cases.map((item) =>
                    item.status === 'running' ? { ...item, status: 'uncertain' } : item,
                  ),
                };
              })
              .filter((report) => report.id !== current?.id),
          ]);
          return json(res, 200, {
            revision: flow.revision,
            totalTests: tests.tests.length,
            projectKey,
            totalSuites: config.suites.length,
            suites: config.suites.slice(offset, offset + 100),
            tests: tests.tests.slice(0, 100).map(({ id, name }) => ({ id, name })),
            active: current ?? (launching ? { id: launching, status: 'launching' } : undefined),
            launchFailure,
            interrupted,
            history,
            queue: queue.map(({ id, selection, queuedAt }) => ({ id, ...selection, queuedAt })),
          });
        }
        const [id, file, rest] = route.split('/');
        if (!rest && id === 'batch' && uuid.test(file)) {
          const location = await locateReport(file);
          if (!location) {
            const queued = queue.find(({ id }) => id === file);
            if (queued || launching === file)
              return json(res, 200, {
                live: true,
                report: {
                  id: file,
                  projectKey,
                  status: queued ? 'queued' : 'launching',
                  ...(queued?.selection ?? {}),
                },
              });
            return json(res, 404, { error: '当前项目没有此批次。' });
          }
          const { directory, report } = location;
          if (report.status === 'running') {
            const live = await callOwner(file, 'GET', undefined, undefined, directory);
            return json(
              res,
              200,
              live
                ? { live: true, report: live }
                : {
                    live: false,
                    report: await api().recoverDebugReport(join(directory, file), report),
                    note: api().offlineReportNote,
                  },
            );
          }
          return json(res, 200, { live: false, report, reportPath: join(directory, file, 'report.html') });
        }
        if (
          !rest &&
          uuid.test(id) &&
          (['batch.json', 'report.html', 'definition.json'].includes(file) || casesafe.test(file))
        ) {
          const location = await locateReport(id);
          if (!location) return json(res, 404, { error: '当前项目没有此报告。' });
          const asset = join(location.directory, id, file);
          const info = await lstat(asset).catch(() => undefined);
          if (!info?.isFile() || info.size > (file.endsWith('.png') ? 2 : 32) * 1024 * 1024)
            return json(res, 404, { error: '报告文件不存在或超过查看上限。' });
          const contents = await readFile(asset);
          if (file.endsWith('.html')) reportCsp(res);
          return res
            .writeHead(200, {
              'content-type': file.endsWith('.png')
                ? 'image/png'
                : `${file.endsWith('.html') ? 'text/html' : file.endsWith('.jsonl') ? 'text/plain' : 'application/json'}; charset=utf-8`,
            })
            .end(contents);
        }
      } else if (req.method === 'POST' && req.headers['x-pilot-center'] === '1') {
        if (route.startsWith('monkey/')) {
          req.setEncoding('utf8');
          let body = '';
          for await (const chunk of req) {
            body += chunk;
            if (body.length > 65536) return json(res, 413, { error: 'Monkey 参数过大。' });
          }
          try {
            const { vmUri, confirmedPlanHash, ...input } = JSON.parse(body || '{}');
            if (confirmedPlanHash !== undefined && !/^[a-f0-9]{64}$/.test(confirmedPlanHash))
              return json(res, 400, { error: 'Monkey 计划校验值无效。' });
            const host = { ...monkeyHost(vmUri), confirmedPlanHash };
            if (vmUri !== undefined && (typeof vmUri !== 'string' || vmUri.length > 2048))
              return json(res, 400, { error: 'VM 地址无效。' });
            if (route === 'monkey/quick-plan')
              return json(res, 200, await api().planQuickMonkey(workspace, input));
            if (route === 'monkey/quick-run') return json(res, 202, await api().quickRunMonkey(host, input));
            if (route === 'monkey/preflight')
              return json(res, 200, await api().preflightMonkey(workspace, input));
            if (route === 'monkey/run') return json(res, 202, await api().startMonkey(host, input));
            const operation = /^monkey\/([a-f0-9-]{36})\/(pause|resume|cancel|replay|minimize|export)$/.exec(
              route,
            );
            if (!operation) return json(res, 404, {});
            const [, runId, command] = operation;
            if (command === 'export')
              return json(res, 200, await api().exportMonkeyCase(workspace, runId, input.issueId));
            if (command === 'replay' || command === 'minimize')
              return json(
                res,
                202,
                await api().startMonkey(monkeyHost(), {}, undefined, {
                  sourceRunId: runId,
                  issueId: input.issueId,
                  minimize: command === 'minimize',
                }),
              );
            return json(res, 200, await api().controlMonkey(workspace, runId, command, input));
          } catch (error) {
            return json(res, 400, {
              error: error.code ? error.message : '检查 Monkey 参数、场景和隔离配置。',
            });
          }
        }
        if (route === 'flow-run') {
          let body = '';
          for await (const chunk of req) {
            body += chunk;
            if (body.length > 8192) return json(res, 413, { error: '选择项过多。' });
          }
          const selections = JSON.parse(body);
          if (!Array.isArray(selections) || !selections.length || selections.length + queue.length > 20)
            return json(res, 429, { error: '选择项超过队列剩余容量（最多 20 项）。' });
          const { config, tests } = await api().readDebugProject(workspace);
          let deviceId;
          try {
            deviceId =
              config.runtime === 'web'
                ? 'chromium'
                : await api().resolveDebugDevice(
                    values.device ?? process.env.PILOT_E2E_DEVICE ?? config.device,
                  );
          } catch (error) {
            return json(res, 400, { error: error.message });
          }
          const pending = [];
          for (const { testId, suite } of selections) {
            if (
              typeof testId !== 'string' ||
              !testId ||
              (suite !== undefined && (typeof suite !== 'string' || !suite))
            )
              return json(res, 400, { error: '无效测试选择。' });
            const selection = { testId, suite, deviceId };
            api().debugSelection(config, tests, selection);
            selection.expectedHash = await queuedWebHash(selection);
            pending.push({ id: randomUUID(), selection, queuedAt: Date.now() });
          }
          if (pending.length + queue.length > 20) return json(res, 429, { error: '批次队列已满。' });
          queue.push(...pending);
          tick();
          return json(res, 202, { ids: pending.map((item) => item.id) });
        }
        if (route === 'flow' && flow) {
          let body = '';
          for await (const chunk of req) {
            body += chunk;
            if (body.length > 4096) return json(res, 413, {});
          }
          return json(res, 200, await flow.get(JSON.parse(body)));
        }
        if (route === 'definitions') {
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 64 * 1024 * 1024) return json(res, 413, { error: '定义超过容量上限。' });
            chunks.push(chunk);
          }
          try {
            return json(
              res,
              200,
              await api().updateDebugDefinitions(
                workspace,
                JSON.parse(Buffer.concat(chunks).toString('utf8')),
              ),
            );
          } catch (error) {
            return json(res, error.code === 'EDIT_CONFLICT' ? 409 : 400, {
              error: ['EDIT_CONFLICT', 'INVALID_TEST', 'INVALID_SUITE', 'INVALID_CONFIG'].includes(error.code)
                ? error.message
                : '定义保存失败；检查格式与 Scene 引用。',
            });
          }
        }
        if (route.startsWith('cancel/') && uuid.test(route.slice(7))) {
          const queued = queue.findIndex(({ id }) => id === route.slice(7));
          if (queued >= 0) {
            const [{ id }] = queue.splice(queued, 1);
            return json(res, 202, { id, projectKey, status: 'cancelled' });
          }
          const result = await controlReport(route.slice(7), 'POST');
          return json(res, result ? 202 : 409, result ?? { error: '未确认运行器在线，未发出取消。' });
        }
        if (route.startsWith('next/') && uuid.test(route.slice(5))) {
          const next = Number(req.headers['x-pilot-next']);
          const occurrence = req.headers['x-pilot-occurrence'];
          const result =
            Number.isInteger(next) && typeof occurrence === 'string' && uuid.test(occurrence)
              ? await controlReport(route.slice(5), 'POST', next, occurrence)
              : undefined;
          return json(res, result ? 202 : 409, result ?? { error: '目标用例已开始或运行器不可用。' });
        }
        const match =
          /^(suite|test)\/([A-Za-z0-9][A-Za-z0-9_.-]{0,127})(?:\?suite=([A-Za-z0-9][A-Za-z0-9_.-]{0,127}))?$/.exec(
            route,
          );
        const partial = route === 'enqueue-subset';
        if (match || route === 'enqueue' || partial) {
          let selection;
          try {
            if (route === 'enqueue' || partial) {
              let body = '';
              for await (const chunk of req) {
                body += chunk.toString();
                if (Buffer.byteLength(body) > (partial ? 32768 : 16384))
                  return json(res, 413, { error: '参数超过容量上限。' });
              }
              const { subset, suiteIds, suiteId, testId, deviceId, continueOnError } = JSON.parse(body);
              if (partial !== (subset !== undefined)) return json(res, 400, { error: '用例范围无效。' });
              if (
                [suiteId, testId].some(
                  (value) =>
                    value !== undefined &&
                    (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value)),
                ) ||
                (deviceId !== undefined &&
                  (typeof deviceId !== 'string' || !/^[\w.:-]{1,256}$/.test(deviceId)))
              )
                return json(res, 400, { error: '套件、用例或设备 ID 无效。' });
              selection = {
                subset,
                suiteIds,
                suite: suiteId,
                testId,
                deviceId,
                continueOnError: continueOnError === true,
              };
            } else {
              selection =
                match[1] === 'suite'
                  ? { suite: match[2] }
                  : { testId: match[2], suite: match[3] ?? values.suite };
            }
            const { config, tests } = await api().readDebugProject(workspace);
            api().debugSelection(config, tests, selection);
            selection.expectedHash = await queuedWebHash(selection);
            selection.deviceId =
              config.runtime === 'web'
                ? 'chromium'
                : await api().resolveDebugDevice(
                    selection.deviceId ?? values.device ?? process.env.PILOT_E2E_DEVICE ?? config.device,
                  );
          } catch (error) {
            return json(res, 400, {
              error:
                typeof error?.code === 'string' && /^[A-Z_]+$/.test(error.code)
                  ? error.message
                  : '套件或用例配置无效。',
            });
          }
          if (queue.length >= 20) return json(res, 429, { error: '批次队列已满。' });
          const id = randomUUID();
          queue.push({ id, selection, queuedAt: Date.now() });
          tick();
          return json(res, 202, { id, status: 'queued' });
        }
      }
      json(res, 404, { error: '入口不可用或已有批次执行中。' });
    });
    const url = `${base}/${token}/`;
    const discovery = join(project, 'test-center.local.json');
    const registration = JSON.stringify({ url, pid: process.pid });
    try {
      await writeFile(discovery, registration, { mode: 0o600, flag: 'wx' });
    } catch (error) {
      await stopServer(server);
      throw error;
    }
    const queueTimer = setInterval(tick, 750);
    const stop = async () => {
      flow?.close();
      stopping = true;
      clearInterval(queueTimer);
      if ((await readFile(discovery, 'utf8').catch(() => undefined)) === registration)
        await rm(discovery, { force: true });
      await stopServer(server);
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    console.log(url);
  } else {
    console.log(usage);
  }
}

main().catch((error) => {
  if (error instanceof MonkeyUsageError) console.error(error.message);
  else if (command === 'monkey' && error.name === 'ZodError') {
    const fields = error.issues.map(({ path }) => path.join('.')).filter(Boolean);
    console.error('Monkey 参数无效，请检查配置' + (fields.length ? '：' + fields.join('、') : '。'));
  } else if (
    // Only TestError carries this flag. Its message is written for users, unlike raw system errors.
    typeof error.uncertain === 'boolean' &&
    (command === 'monkey' ||
      ['EDIT_CONFLICT', 'INVALID_TEST', 'INVALID_SUITE', 'INVALID_CONFIG'].includes(error.code))
  )
    console.error(`操作失败（${error.code}）：${error.message}`);
  else
    console.error(
      error.code ? `操作失败（${error.code}）。` : '操作失败。请检查命令、构建产物、项目配置和设备。',
    );
  process.exitCode = 2;
});
