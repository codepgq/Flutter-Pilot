// Attach to a running synthetic App on the dedicated simulator, through the real CLI worker.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { checkFlutterTestDevice } from './test-simulator.cjs';

const api = createRequire(import.meta.url)('../dist/debug-runner.cjs');
const device = process.env.PILOT_E2E_DEVICE;
if (!device) throw new Error('Set PILOT_E2E_DEVICE to the dedicated simulator.');
const escape = process.argv.includes('--escape');
const ignoreTargets = process.argv.includes('--ignore-targets');
// Without this flag the host sets no limits, so every control and request must go through.
const limited = escape || process.argv.includes('--limited');
await checkFlutterTestDevice('flutter', process.cwd(), device);

const seen = [];
const server = createServer((req, res) => {
  seen.push(req.method + ' ' + req.url);
  res.setHeader('content-type', 'application/json');
  res.end('{"ok":true}');
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;
const root = await mkdtemp(join(tmpdir(), 'pilot-monkey-live-'));
const run = (args) =>
  new Promise((done, fail) => {
    const child = spawn('flutter', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (value) => (output += value));
    child.stderr.on('data', (value) => (output += value));
    child.on('exit', (code) => (code === 0 ? done() : fail(new Error(output.slice(-3000)))));
  });
let app;
try {
  await run(['create', '--platforms=ios', '--project-name=pilot_live_fixture', '.']);
  await run(['pub', 'add', 'dio', '--offline']);
  await writeFile(
    join(root, 'lib/main.dart'),
    `import 'dart:io';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
final dio = Dio(BaseOptions(baseUrl: '${base}'));
void main() => runApp(const MaterialApp(home: Fixture()));
class Fixture extends StatefulWidget { const Fixture({super.key}); @override State<Fixture> createState() => _FixtureState(); }
class _FixtureState extends State<Fixture> {
  int count = 0;
  Future<void> call(Future<Object?> Function() work) async { try { await work(); } catch (_) {} if (mounted) setState(() => count++); }
  Future<void> raw() async { final client = HttpClient(); final request = await client.postUrl(Uri.parse('${base}/raw-write')); await (await request.close()).drain<void>(); client.close(); }
  @override void initState() { super.initState(); call(() => dio.post('/login')); }
  @override Widget build(BuildContext context) => Scaffold(body: SafeArea(child: Column(children: [
    Text('count $count'),
    TextButton(key: const ValueKey('live.read'), onPressed: () => call(() => dio.get('/read')), child: const Text('Refresh list')),
    TextButton(key: const ValueKey('live.write'), onPressed: () => call(() => dio.post('/hidden-write')), child: const Text('Next')),
    TextButton(key: const ValueKey('live.token'), onPressed: () => call(() => dio.post('/token')), child: const Text('Renew')),
    TextButton(key: const ValueKey('live.lazy'), onPressed: () => call(() => Dio().get('${base}/lazy')), child: const Text('Lazy client')),
    TextButton(key: const ValueKey('live.order'), onPressed: () => call(() => dio.post('/order')), child: const Text('Place order')),
    TextButton(key: const ValueKey('live.wallet'), onPressed: () => call(() => dio.get('/forbidden')), child: const Text('Open')),
    ${escape ? "TextButton(key: const ValueKey('live.raw'), onPressed: () => call(raw), child: const Text('Other client'))," : ''}
  ])));
}
`,
  );
  const tests = join(root, '.flutter-pilot');
  await mkdir(tests, { recursive: true });
  await writeFile(join(tests, 'tests.json'), JSON.stringify({ version: 2, tests: [] }));
  if (ignoreTargets)
    await writeFile(join(tests, 'monkey-ignore.json'), JSON.stringify({ widgetKeys: ['live.wallet'] }));
  await writeFile(
    join(tests, 'suites.json'),
    JSON.stringify({
      version: 1,
      runtime: 'vm_mock',
      startupPolicy: 'after_attach',
      suites: [],
      ...(limited && {
        monkeyLive: {
          allowedHosts: ['127.0.0.1'],
          allowedWrites: [{ method: 'POST', path: '/token' }],
          denyActions: ['wallet'],
        },
      }),
    }),
  );
  let vmUri, started;
  app = spawn('flutter', ['run', '--machine', '--no-pub', '-d', device], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let buffer = '';
  app.stdout.on('data', (value) => {
    const lines = (buffer += value).split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('[{')) continue;
      for (const message of JSON.parse(line)) {
        if (message.event === 'app.debugPort') vmUri = message.params.wsUri;
        if (message.event === 'app.started') started = true;
      }
    }
  });
  for (let i = 0; !(vmUri && started); i++) {
    assert(i < 1200 && app.exitCode === null, 'Fixture App did not start.');
    await delay(500);
  }
  await delay(1500);
  const host = { workspace: root, node: process.execPath, entry: resolve('dist/pilot-debug.mjs'), vmUri };
  const input = { live: true, deviceId: device, maxSteps: 60, seed: 7, openReport: false };
  await assert.rejects(api.quickRunMonkey({ ...host, vmUri: undefined }, input), { code: 'VM_REQUIRED' });
  const { runId } = await api.quickRunMonkey(host, input);
  const wait = async (statuses) => {
    for (let i = 0; i < 600; i++) {
      const state = await api.getMonkeyRun(root, runId);
      if (statuses.includes(state.status)) return state;
      assert(!state.finishedAt, JSON.stringify(state));
      await delay(500);
    }
    throw new Error('Timed out waiting for ' + statuses);
  };
  const waiting = await wait(['waiting_login']);
  assert.equal(waiting.steps, 0);
  assert.equal(waiting.handoff.platform, 'ios');
  assert.equal(waiting.handoff.deviceId, device);
  assert.deepEqual(seen, ['POST /login']);
  await api.controlMonkey(root, runId, 'resume', { deviceId: device, phase: 'login' });
  const state = await wait(['completed', 'failed', 'uncertain', 'blocked', 'cancelled']);
  console.log(
    JSON.stringify({
      status: state.status,
      reason: state.reason,
      steps: state.steps,
      live: state.live,
      seen: [...new Set(seen)],
    }),
  );
  if (limited)
    assert(
      !seen.some((row) => /hidden-write|order|forbidden/.test(row)),
      'A limited request reached the server.',
    );
  if (escape) {
    assert.equal(state.status, 'uncertain');
    assert.equal(state.reason, 'LIVE_WRITE_ESCAPED');
    assert.equal(seen.filter((row) => row === 'POST /raw-write').length, 1);
  } else {
    assert.equal(state.status, 'completed', JSON.stringify(state));
    if (limited) assert(state.live.blockedRequests > 0 && state.live.excludedControls === 1);
    else assert.equal(state.live.blockedRequests + state.live.excludedControls, 0);
    for (const row of [
      'GET /read',
      'POST /token',
      ...(limited ? [] : ['POST /order', 'POST /hidden-write']),
      ...(limited || ignoreTargets ? [] : ['GET /forbidden']),
    ])
      assert(seen.includes(row), row);
  }
  assert.equal(state.cleanup, 'confirmed');
  if (ignoreTargets) {
    assert.equal(state.plan.effective.ignoredTargetCount, 1);
    assert.ok(!seen.includes('GET /forbidden'), 'The ignored widget sent a request.');
  }
  if (!limited) {
    // Already signed in: the run starts without waiting, and requests are still observed.
    const direct = await api.quickRunMonkey(host, { ...input, manualLogin: false, maxSteps: 10 });
    let result;
    for (let i = 0; i < 240 && !result?.finishedAt; i++) {
      await delay(500);
      result = await api.getMonkeyRun(root, direct.runId);
      assert.notEqual(result.status, 'waiting_login');
    }
    assert.equal(result.status, 'completed', JSON.stringify(result));
    // Receipts are redacted, so only their count is checked.
    assert(result.networkReceipts > 0, 'No network evidence.');
  }
  if (ignoreTargets) assert.ok(!seen.includes('GET /forbidden'), 'The ignored widget sent a request.');
  assert.equal(app.exitCode, null, 'Monkey must leave the App running.');
  const token = new URL(vmUri).pathname.split('/')[1];
  for (const file of await readdir(root + '/.flutter-pilot', { recursive: true, withFileTypes: true }))
    if (file.isFile())
      assert(!(await readFile(join(file.parentPath, file.name), 'utf8')).includes(token), file.name);
  console.log('Live Monkey smoke passed', state.report);
} finally {
  app?.stdin.end();
  app?.kill();
  server.close();
  if (!process.env.KEEP_FIXTURE) await delay(1500).then(() => rm(root, { recursive: true, force: true }));
}
