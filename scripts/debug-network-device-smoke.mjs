import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const device = process.env.PILOT_E2E_DEVICE;
if (!device || !/^[a-f\d-]{36}$/i.test(device))
  throw Error('该测试的独立监听端用于明确的专用 iOS 模拟器 UUID。');
const root = await mkdtemp(join(tmpdir(), 'pilot-network-canary-'));
const reports = resolve('artifacts/debug-runner');
const cli = resolve('dist/pilot-debug.mjs');
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const writeJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2));
let connections = 0;
const canary = createServer((socket) => {
  connections++;
  socket.destroy();
});
await new Promise((resolve) => canary.listen(0, '127.0.0.1', resolve));
const { port } = canary.address();
try {
  await cp('examples/flutter', root, {
    recursive: true,
    filter: (path) =>
      !/(?:^|\/)(?:build|\.dart_tool|Generated\.xcconfig|flutter_export_environment\.sh|\.flutter-plugins-dependencies|Pods|\.symlinks|ephemeral|\.gradle|\.debug-center-cache|reports|test-center\.local\.json)(?:\/|$)/.test(
        path,
      ),
  });
  execFileSync('flutter', ['pub', 'get', '--offline'], { cwd: root, stdio: 'inherit', timeout: 60000 });
  const entry = join(root, 'lib/pilot_debug_example.dart');
  await writeFile(
    entry,
    (await readFile(entry, 'utf8')).replaceAll("'api.example.test'", `'127.0.0.1:${port}'`),
  );
  const project = join(root, '.flutter-pilot');
  const scenes = join(project, 'scenes');
  // Keep the exact production host matcher; only redirect its original target to a canary.
  for (const name of await readdir(scenes)) {
    const dir = join(scenes, name, 'http');
    for (const file of await readdir(dir).catch(() => [])) {
      if (!file.endsWith('.json')) continue;
      const path = join(dir, file);
      const rule = await readJson(path);
      if (rule.match.host === 'api.example.test') {
        rule.match.host = '127.0.0.1';
        await writeJson(path, rule);
      }
    }
  }
  const definitions = join(project, 'tests.json');
  const tests = await readJson(definitions);
  for (const test of tests.tests) {
    for (const condition of test.expect.http ?? [])
      if (condition.match.host === 'api.example.test') condition.match.host = `127.0.0.1:${port}`;
  }
  const suitePath = join(project, 'suites.json');
  const config = await readJson(suitePath);
  const sessionPath = join(scenes, 'debug_boot', 'http', 'debug-session.json');
  const session = await readJson(sessionPath);
  for (const phase of ['startup', 'restart', 'lazy']) {
    const testId = phase === 'restart' ? 'btc_filled' : 'deposit';
    await writeJson(suitePath, {
      ...config,
      commonScenes: phase === 'startup' ? [] : config.commonScenes,
      suites: [{ id: 'canary', betweenCases: 'hot_restart', cases: [testId, 'btc_pending'] }],
    });
    await writeJson(
      sessionPath,
      phase === 'restart'
        ? {
            ...session,
            scenario: { id: 'startup', initial: 'fresh', when: 'fresh', next: 'unmatched' },
          }
        : session,
    );
    await writeJson(definitions, {
      ...tests,
      tests: tests.tests.map((test) =>
        phase === 'lazy' && test.id === testId ? { ...test, sceneId: 'debug_pending' } : test,
      ),
    });
    const id = randomUUID();
    const child = spawn(
      process.execPath,
      [
        cli,
        'run',
        '--project',
        root,
        '--reports',
        reports,
        '--device',
        device,
        '--suite',
        'canary',
        '--batch-id',
        id,
      ],
      { stdio: 'inherit' },
    );
    const [code] = await once(child, 'exit');
    assert.equal(code, 2);
    const batch = await readJson(join(reports, id, 'batch.json'));
    assert.equal(batch.coldStarts, 1);
    assert.equal(batch.cases[0].run?.failure?.code, 'missing_mock');
    assert.equal(batch.cases[1].status, 'skipped');
    assert.equal(connections, 0);
    console.log(`NETWORK_CANARY_PASS ${phase} ${id} connections=${connections}`);
  }
} finally {
  await new Promise((resolve) => canary.close(resolve));
  await rm(root, { recursive: true, force: true });
}
