import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it } from 'vitest';
import { flutterProcessEnv } from '../src/flutter-env';
import { debugSelection, readDebugProject, runDebugSuite } from '../src/testing/debug-runner';
import { createIsolatedHost, prepareIsolatedHost } from '../src/testing/isolated-host';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const dispose of cleanups.splice(0)) await dispose();
});

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pilot-host-test-')));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const project = join(root, '.flutter-pilot');
  const flutterRoot = join(root, 'apps/demo');
  await cp('examples/flutter/.flutter-pilot', project, { recursive: true });
  await mkdir(join(flutterRoot, 'lib'), { recursive: true });
  const config = {
    ...JSON.parse(await readFile(join(project, 'suites.json'), 'utf8')),
    flutterRoot: 'apps/demo',
    entry: 'lib/pilot.dart',
    isolatedHost: {
      include: ['apps'],
      patches: [{ file: 'base.patch' }, { file: 'extra.patch', suites: ['reverse'] }],
    },
  };
  const save = async () => writeFile(join(project, 'suites.json'), JSON.stringify(config));
  await save();
  const sdk = join(root, 'flutter');
  await writeFile(
    sdk,
    '#!/bin/sh\n[ "$*" = "pub get --offline" ] && [ -f lib/pilot.dart ] && touch ready\n',
    { mode: 0o700 },
  );
  const git = (...args: string[]) =>
    promisify(execFile)('git', args, { cwd: root, env: flutterProcessEnv() });
  await git('init', '-q');
  await writeFile(join(root, '.gitignore'), 'ignored\n');
  await writeFile(join(flutterRoot, 'source'), 'staged');
  await git('add', 'apps');
  await writeFile(join(flutterRoot, 'source'), 'edited');
  await writeFile(join(flutterRoot, 'ignored'), 'ignored');
  await writeFile(join(flutterRoot, 'new'), 'new');
  const patch = async (file: string, path: string) =>
    writeFile(
      join(project, file),
      'diff --git a/' +
        path +
        ' b/' +
        path +
        '\nnew file mode 100644\n--- /dev/null\n+++ b/' +
        path +
        '\n@@ -0,0 +1 @@\n+void main() {}\n',
    );
  return { root, project, flutterRoot, config, save, sdk, patch };
}

it('discovers a generated entry without reading patches, and rejects invalid or ambiguous selections', async () => {
  const { root, config } = await fixture();
  const project = await readDebugProject(root);
  expect(project.entry).toBe('lib/pilot.dart');
  expect(() => debugSelection(project.config, project.tests, { testId: 'deposit' })).toThrow(/多个不同环境/);
  expect(
    debugSelection(project.config, project.tests, { suite: 'reverse', testId: 'deposit' }).cases[0].suiteId,
  ).toBe('reverse');
  for (const override of [
    { isolatedHost: undefined },
    { entry: '../outside.dart' },
    { entry: 'lib/main.js' },
    { runtime: 'offline_ui' },
    { isolatedHost: { include: ['../'], patches: [{ file: 'host.patch' }] } },
    { isolatedHost: { include: ['apps'], patches: [{ file: '../host.patch' }] } },
    { isolatedHost: { include: ['apps'], patches: [{ file: 'host.patch', suites: ['unknown'] }] } },
  ]) {
    await expect(
      readDebugProject(root, { file: 'suites.json', raw: JSON.stringify({ ...config, ...override }) }),
    ).rejects.toThrow();
  }
});

it('applies selected patches once in the copy and resolves dependencies in the nested app', async () => {
  const { root, flutterRoot, patch, sdk } = await fixture();
  await patch('base.patch', 'apps/demo/lib/pilot.dart');
  await patch('extra.patch', 'apps/demo/extra');
  const definition = await readDebugProject(root);
  for (const ids of [['trading'], ['reverse', 'trading']]) {
    const copy = await createIsolatedHost();
    cleanups.push(copy.dispose);
    const cwd = await prepareIsolatedHost(
      copy.root,
      definition,
      definition.config.isolatedHost!,
      new Set(ids),
      sdk,
      new AbortController().signal,
    );
    expect(cwd).toBe(join(copy.root, 'apps/demo'));
    expect(await readFile(join(cwd, 'source'), 'utf8')).toBe('edited');
    expect(await readFile(join(cwd, 'new'), 'utf8')).toBe('new');
    expect(await readFile(join(cwd, 'ready'), 'utf8')).toBe('');
    await expect(readFile(join(cwd, 'ignored'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(join(cwd, 'extra'), 'utf8').catch(() => undefined)).toBe(
      ids.includes('reverse') ? 'void main() {}\n' : undefined,
    );
    await expect(readFile(join(flutterRoot, definition.entry))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(join(flutterRoot, 'ready'))).rejects.toMatchObject({ code: 'ENOENT' });
    await copy.dispose();
    await expect(realpath(copy.root)).rejects.toMatchObject({ code: 'ENOENT' });
  }
});

it('stops before launch on missing patches, escaping links or an absent generated entry', async () => {
  const { root, project, flutterRoot, sdk, patch } = await fixture();
  const definition = await readDebugProject(root);
  const copy = await createIsolatedHost();
  cleanups.push(copy.dispose);
  const prepare = (signal = new AbortController().signal) =>
    prepareIsolatedHost(
      copy.root,
      definition,
      definition.config.isolatedHost!,
      new Set(['trading']),
      sdk,
      signal,
    );
  await expect(prepare(AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
  await expect(prepare()).rejects.toThrow(/base.patch/);
  await symlink(sdk, join(project, 'base.patch'));
  await expect(prepare()).rejects.toThrow(/base.patch/);
  await rm(join(project, 'base.patch'));
  await patch('base.patch', 'apps/demo/lib/other.dart');
  await symlink(sdk, join(flutterRoot, 'unsafe'));
  await expect(prepare()).rejects.toMatchObject({ code: 'HOST_PREPARATION_FAILED' });
  await rm(join(flutterRoot, 'unsafe'));
  await expect(prepare()).rejects.toThrow(/pilot.dart/);
});

it('reports preparation failures through the batch with zero cold starts', async () => {
  const { root, sdk } = await fixture();
  const reportDir = join(root, 'reports');
  const batch = await runDebugSuite({
    workspace: root,
    device: 'host-test-' + process.pid,
    suite: 'trading',
    flutterBin: sdk,
    signal: new AbortController().signal,
    reportDir,
    resources: join(process.cwd(), 'resources'),
  });
  expect(batch).toMatchObject({
    status: 'error',
    coldStarts: 0,
    failure: expect.stringContaining('base.patch'),
  });
  expect(await readFile(join(reportDir, batch.id, 'report.html'), 'utf8')).toContain('base.patch');
});
