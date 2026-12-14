import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, readdir, rename, rm, writeFile } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { z } from 'zod';
import { hash, json, readText, safePath } from '../scene-files';
import { TestError, validateTestDocument, type TestDocument } from './model';

export type DefinitionFile = 'tests.json' | 'suites.json';
const index = 'tests/index.json';
const item = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/),
    file: z.string().regex(/^[a-zA-Z0-9_-]+\.json$/),
  })
  .strict();
const manifest = z
  .object({
    version: z.literal(1),
    testVersion: z.union([z.literal(2), z.literal(3)]),
    cases: z.array(item),
    suites: z.array(item),
    launch: z.record(z.string(), z.unknown()).optional(),
    original: z.string().optional(),
  })
  .strict();
type Manifest = z.infer<typeof manifest>;
const invalid = (message: string) => new TestError('INVALID_TEST_FILE', message);
const conflict = () => new TestError('EDIT_CONFLICT', '定义已被修改，重新读取后再保存。');
export const directoryMode = (root: string) => existsSync(join(root, 'tests'));
const section = (file: DefinitionFile) => (file === 'tests.json' ? 'cases' : 'suites');
const legacyLimit = 2 * 1024 * 1024;

async function loadIndex(root: string) {
  const raw = await readText(root, index);
  if (!raw) throw invalid('测试目录缺少 index.json。');
  const data = manifest.parse(JSON.parse(raw));
  for (const refs of [data.cases, data.suites]) {
    if (
      new Set(refs.map((ref) => ref.id)).size !== refs.length ||
      new Set(refs.map((ref) => ref.file)).size !== refs.length
    )
      throw invalid('测试目录 ID 或文件名重复。');
  }
  if (data.suites.length && !data.launch) throw invalid('测试套件缺少 launch 启动配置。');
  return { data, raw };
}
export async function hasDebugSuites(root: string) {
  if (!directoryMode(root))
    return (await lstat(join(root, 'suites.json')).catch(() => undefined))?.isFile() ?? false;
  const { data } = await loadIndex(root);
  return data.suites.length > 0;
}
export async function prepareCaseLibrary(root: string, version: 2 | 3) {
  if (directoryMode(root)) return loadIndex(root);
  if (
    (await readText(root, 'tests.json', 64 * 1024 * 1024)) !== undefined ||
    (await readText(root, 'suites.json', legacyLimit)) !== undefined
  )
    throw invalid('请先迁移现有 tests.json 或 suites.json。');
  return { data: { version: 1, testVersion: version, cases: [], suites: [] } as Manifest, raw: undefined };
}
async function mapFiles<T, R>(values: T[], fn: (value: T) => Promise<R>) {
  const result: R[] = [];
  for (let i = 0; i < values.length; i += 32) {
    const chunk = await Promise.allSettled(values.slice(i, i + 32).map(fn));
    for (const current of chunk) {
      if (current.status === 'rejected') throw current.reason;
      result.push(current.value);
    }
  }
  return result;
}
// A watched catalogue may reuse parsed resources. Execution and writes always read the project files.
export class TestRepository {
  private validated = new WeakMap<object, { version: number; test: TestDocument['tests'][number] }>();
  private resources = new Map<string, object>();
  private pending = new Map<string, { stamp: string; digest: string; body: string }>();
  private removed = new Set<string>();
  constructor(private db?: DatabaseSync) {}
  validate(version: 2 | 3, entries: object[]): TestDocument {
    const seen = new Set<string>();
    const tests = entries.map((row) => {
      let cached = this.validated.get(row);
      if (cached?.version !== version) {
        cached = { version, test: validateTestDocument({ version, tests: [row] }).tests[0] };
        this.validated.set(row, cached);
      }
      if (seen.has(cached.test.id)) throw invalid('测试 ID 重复：' + cached.test.id);
      seen.add(cached.test.id);
      return cached.test;
    });
    return { version, tests };
  }
  invalidate(file?: string | null) {
    if (file && /^tests\/cases\/[^/]+$/.test(file)) {
      const path = file.replaceAll('\\', '/');
      this.resources.delete(path);
      if (this.db) this.removed.add(path);
    } else if (!file || ['tests', 'tests/cases', 'tests/suites'].includes(file)) this.resources.clear();
  }
  async cases(root: string, refs: Manifest['cases']) {
    const directory = await safePath(root, 'tests/cases');
    const wanted = new Set(refs.map((ref) => 'tests/cases/' + ref.file));
    for (const path of this.resources.keys()) if (!wanted.has(path)) this.resources.delete(path);
    for (const path of this.pending.keys()) if (!wanted.has(path)) this.pending.delete(path);
    const db = this.db;
    let lookup;
    if (db) {
      try {
        if (!this.resources.size) {
          for (const { path } of db.prepare('SELECT path FROM resources').all()) {
            if (!wanted.has(String(path))) this.removed.add(String(path));
          }
        }
        lookup = db.prepare('SELECT body,digest FROM resources WHERE path=? AND stamp=?');
      } catch {
        this.db = undefined;
      }
    }
    const statement = lookup;
    return mapFiles(refs, async (ref) => {
      const path = 'tests/cases/' + ref.file;
      let value = this.resources.get(path);
      if (!value) {
        let stamp: string | undefined;
        let body: string | undefined;
        if (statement) {
          const info = await lstat(join(directory, ref.file), { bigint: true });
          if (!info.isFile() || info.size > BigInt(legacyLimit)) throw invalid('用例文件无效：' + ref.id);
          stamp = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');
          try {
            const hit = statement.get(path, stamp);
            if (typeof hit?.body === 'string' && hash(hit.body) === hit.digest) {
              body = hit.body;
              this.removed.delete(path);
            }
          } catch {
            this.db = undefined;
          }
        }
        if (body === undefined) {
          body = await readText(root, path, legacyLimit);
          if (!body) throw invalid('缺少测试资源 ' + ref.id);
          if (stamp) this.pending.set(path, { stamp, digest: hash(body), body });
        }
        value = JSON.parse(body);
        if (!value || typeof value !== 'object') throw invalid('用例内容无效：' + ref.id);
        this.resources.set(path, value);
      }
      if (Reflect.get(value, 'id') !== ref.id) throw invalid('测试资源 ID 与索引不符 ' + ref.id);
      return value;
    });
  }
  flush(connection: DatabaseSync) {
    const put = connection.prepare('INSERT OR REPLACE INTO resources VALUES (?,?,?,?)');
    const drop = connection.prepare('DELETE FROM resources WHERE path=?');
    for (const path of this.removed) drop.run(path);
    for (const [path, { stamp, digest, body }] of this.pending) put.run(path, stamp, digest, body);
    this.pending.clear();
    this.removed.clear();
  }
}
export async function configText(root: string, file: DefinitionFile) {
  if (!directoryMode(root)) return readText(root, file, legacyLimit);
  const { data, raw } = await loadIndex(root);
  const kind = section(file);
  if (kind === 'suites' && !data.launch) return undefined;
  const entries = await mapFiles(data[kind], async (ref) => {
    const content = await readText(root, 'tests/' + kind + '/' + ref.file, legacyLimit);
    if (!content) throw invalid('缺少测试资源 ' + ref.id);
    const value = JSON.parse(content);
    if (value?.id !== ref.id) throw invalid('测试资源 ID 与索引不符 ' + ref.id);
    return value;
  });
  if ((await readText(root, index)) !== raw) throw conflict();
  return json(
    kind === 'cases' ? { version: data.testVersion, tests: entries } : { ...data.launch, suites: entries },
  );
}

export const resourceRevision = (value: unknown) => hash(JSON.stringify(value));

// The caller holds the project writer lock. Existing mappings stay stable across ordinary edits.
export async function writeCase(
  root: string,
  snapshot: Awaited<ReturnType<typeof prepareCaseLibrary>>,
  value: { id: string },
  revision?: string,
) {
  const { data, raw } = snapshot;
  const ref = data.cases.find((entry) => entry.id === value.id);
  const file = ref?.file ?? randomUUID() + '.json';
  const path = 'tests/cases/' + file;
  const prior = ref ? await readText(root, path, legacyLimit) : undefined;
  if (ref) {
    if (!prior || !revision) throw conflict();
    const existing = JSON.parse(prior);
    if (existing?.id !== value.id || resourceRevision(existing) !== revision) throw conflict();
  } else if (revision) throw conflict();
  const body = json(value);
  if (Buffer.byteLength(body) > legacyLimit) throw invalid('单项测试资源超过 2 MiB。');
  if (raw === undefined) {
    const stage = '.new-tests-' + randomUUID();
    try {
      data.cases.push({ id: value.id, file });
      await writeFile(await safePath(root, stage + '/cases/' + file, true), body, {
        flag: 'wx',
        mode: 0o600,
      });
      await writeFile(await safePath(root, stage + '/index.json'), json(data), { flag: 'wx', mode: 0o600 });
      if (
        directoryMode(root) ||
        existsSync(join(root, 'tests.json')) ||
        existsSync(join(root, 'suites.json'))
      )
        throw conflict();
      await rename(join(root, stage), join(root, 'tests'));
      return { id: value.id, resourceRevision: resourceRevision(value), file: join(root, path) };
    } finally {
      await rm(join(root, stage), { recursive: true, force: true });
    }
  }
  const destination = await safePath(root, path, true);
  const temporary = await safePath(root, 'tests/.' + randomUUID() + '.tmp');
  try {
    if (ref) {
      await writeFile(temporary, body, { flag: 'wx', mode: 0o600 });
      if ((await readText(root, index)) !== raw || (await readText(root, path, legacyLimit)) !== prior)
        throw conflict();
      await rename(temporary, destination);
    } else {
      data.cases.push({ id: value.id, file });
      const content = json(manifest.parse(data));
      if (Buffer.byteLength(content) > 16 * 1024 * 1024) throw invalid('测试索引超过 16 MiB。');
      await writeFile(temporary, content, { flag: 'wx', mode: 0o600 });
      await writeFile(destination, body, { flag: 'wx', mode: 0o600 });
      try {
        if ((await readText(root, index)) !== raw) throw conflict();
        await rename(temporary, join(root, index));
      } catch (error) {
        await rm(destination, { force: true });
        throw error;
      }
    }
    return { id: value.id, resourceRevision: resourceRevision(value), file: destination };
  } finally {
    await rm(temporary, { force: true });
  }
}

// Publish the manifest last. Readers only see complete sets of resources.
export async function saveDirectory(
  root: string,
  file: DefinitionFile,
  raw: string,
  current: string,
  otherBefore: string | undefined,
) {
  const { data, raw: before } = await loadIndex(root);
  const kind = section(file);
  const key = kind === 'cases' ? 'tests' : 'suites';
  const next = JSON.parse(raw);
  if (kind === 'cases') data.testVersion = next.version;
  const previous = new Map<string, unknown>(
    JSON.parse(current)[key].map((entry: { id: string }) => [entry.id, entry]),
  );
  const refs = new Map(data[kind].map((ref) => [ref.id, ref]));
  const created: string[] = [];
  const temporary = await safePath(root, index + '.' + randomUUID() + '.tmp');
  let published = false;
  try {
    data[kind] = [];
    for (const value of next[key]) {
      const ref = refs.get(value.id);
      if (ref && json(previous.get(value.id)) === json(value)) {
        data[kind].push(ref);
        refs.delete(value.id);
        continue;
      }
      const name = randomUUID() + '.json';
      const path = await safePath(root, 'tests/' + kind + '/' + name, true);
      const content = json(value);
      if (Buffer.byteLength(content) > legacyLimit) throw invalid('单项测试资源超过 2 MiB。');
      await writeFile(path, content, { flag: 'wx', mode: 0o600 });
      created.push(path);
      data[kind].push({ id: value.id, file: name });
    }
    const content = json(manifest.parse(data));
    if (Buffer.byteLength(content) > 16 * 1024 * 1024) throw invalid('测试索引超过 16 MiB。');
    await writeFile(temporary, content, { flag: 'wx', mode: 0o600 });
    const other = file === 'tests.json' ? 'suites.json' : 'tests.json';
    if (
      (await configText(root, file)) !== current ||
      (await configText(root, other)) !== otherBefore ||
      (await readText(root, index)) !== before
    )
      throw conflict();
    await rename(temporary, join(root, index));
    published = true;
    for (const ref of refs.values())
      await rm(join(root, 'tests', kind, ref.file), { force: true }).catch(() => {});
    const saved = kind === 'cases' ? { version: data.testVersion, tests: next.tests } : next;
    return { revision: hash(json(saved)) };
  } finally {
    await rm(temporary, { force: true });
    if (!published) for (const path of created) await rm(path, { force: true });
  }
}

export async function migrateStorage(
  root: string,
  mode: 'preview' | 'apply' | 'rollback',
  prepare?: (tests: string, suites?: string) => Promise<string>,
) {
  const [tests, suites] = await Promise.all([
    readText(root, 'tests.json', 64 * 1024 * 1024),
    readText(root, 'suites.json', legacyLimit),
  ]);
  if (!tests) throw invalid('缺少原始 tests.json。');
  const original = hash(JSON.stringify([tests, suites]));
  const destination = await safePath(root, 'tests');
  if (mode === 'rollback') {
    const { data } = await loadIndex(root);
    if (data.original !== original) throw conflict();
    const backup = 'tests-backup-' + randomUUID();
    await writeFile(await safePath(root, 'tests.keep-legacy'), 'rollback\n', {
      flag: 'wx',
      mode: 0o600,
    }).catch((error) => {
      if (error.code !== 'EEXIST') throw error;
    });
    await rename(destination, join(root, backup));
    return { backup };
  }
  if (directoryMode(root)) throw conflict();
  const definitions = JSON.parse(prepare ? await prepare(tests, suites) : tests);
  validateTestDocument(definitions);
  const { suites: groups = [], ...launch } = suites ? JSON.parse(suites) : {};
  const result = { cases: definitions.tests.length, suites: groups.length };
  for (const value of [...definitions.tests, ...groups]) {
    if (Buffer.byteLength(json(value)) > legacyLimit) throw invalid('测试资源 ' + value.id + ' 超过 2 MiB。');
  }
  if (mode === 'preview') return result;
  // The writer lock excludes live migrations. Only reclaim marked staging areas for this source.
  for (const name of await readdir(root)) {
    if (!/^\.tests-[a-f0-9-]{36}$/.test(name)) continue;
    const marker = await readText(root, name + '/.migration', 128).catch(() => undefined);
    if (marker === original) await rm(await safePath(root, name), { recursive: true, force: true });
  }
  const stage = '.tests-' + randomUUID();
  const data: Manifest = {
    version: 1,
    original,
    testVersion: definitions.version,
    launch: suites ? launch : undefined,
    cases: [],
    suites: [],
  };
  try {
    const marker = await safePath(root, stage + '/.migration', true);
    await writeFile(marker, original, { flag: 'wx', mode: 0o600 });
    for (const [kind, values] of [
      ['cases', definitions.tests],
      ['suites', groups],
    ] as const) {
      data[kind] = await mapFiles(values as Array<{ id: string }>, async (value) => {
        const file = randomUUID() + '.json';
        const path = await safePath(root, stage + '/' + kind + '/' + file, true);
        const content = json(value);
        await writeFile(path, content, { flag: 'wx', mode: 0o600 });
        if ((await readText(root, stage + '/' + kind + '/' + file, legacyLimit)) !== content)
          throw invalid('迁移校验失败。');
        return { id: value.id, file };
      });
    }
    const indexText = json(manifest.parse(data));
    if (Buffer.byteLength(indexText) > 16 * 1024 * 1024) throw invalid('测试索引超过 16 MiB。');
    await writeFile(await safePath(root, stage + '/index.json', true), indexText, {
      flag: 'wx',
      mode: 0o600,
    });
    if (
      (await readText(root, 'tests.json', 64 * 1024 * 1024)) !== tests ||
      (await readText(root, 'suites.json')) !== suites ||
      directoryMode(root)
    )
      throw conflict();
    await rm(marker);
    await rename(join(root, stage), destination);
    return result;
  } finally {
    await rm(join(root, stage), { recursive: true, force: true });
  }
}

export class TestStore {
  constructor(readonly directory: string) {}
  get file() {
    return join(this.directory, directoryMode(this.directory) ? index : 'tests.json');
  }
  async page(offset: number, limit: number | undefined) {
    try {
      return await this.readPage(offset, limit);
    } catch (error) {
      if (error instanceof TestError) throw error;
      throw invalid('无法读取测试列表，请检查清单和用例文件。');
    }
  }
  private async readPage(offset: number, limit: number | undefined) {
    if (!directoryMode(this.directory)) {
      const doc = await this.read();
      return {
        ...doc,
        totalTests: doc.tests.length,
        tests: doc.tests.slice(offset, limit === undefined ? undefined : offset + limit),
        revisions: [] as string[],
      };
    }
    const { data, raw } = await loadIndex(this.directory);
    const refs = data.cases.slice(offset, limit === undefined ? undefined : offset + limit);
    const values = await new TestRepository().cases(this.directory, refs);
    if ((await readText(this.directory, index)) !== raw) throw conflict();
    const doc = validateTestDocument({ version: data.testVersion, tests: values });
    return { ...doc, totalTests: data.cases.length, revisions: values.map(resourceRevision) };
  }
  async read(cache?: TestRepository): Promise<TestDocument> {
    try {
      if (cache && directoryMode(this.directory)) {
        const { data, raw } = await loadIndex(this.directory);
        const entries = await cache.cases(this.directory, data.cases);
        if ((await readText(this.directory, index)) !== raw) throw conflict();
        return cache.validate(data.testVersion, entries);
      }
      const contents = await configText(this.directory, 'tests.json');
      if (contents === undefined) return { version: 2, tests: [] };
      return validateTestDocument(JSON.parse(contents));
    } catch (error) {
      if (error instanceof TestError) throw error;
      throw invalid('测试配置必须为有效的普通 JSON 文件，单项最多 2 MiB。');
    }
  }
}
