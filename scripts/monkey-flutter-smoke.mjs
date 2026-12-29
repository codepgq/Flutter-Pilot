import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { chmod, cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { closeServer, listen, productionHost } from './web-test-support.mjs';
import { verifySoakDirectory } from './monkey-soak-evidence.mjs';
const require = createRequire(import.meta.url);
const api = require('../dist/debug-runner.cjs');
const { SceneStore } = await productionHost();
const root = await mkdtemp(join(tmpdir(), 'pilot-monkey-flutter-'));
const reports = join(root, '.flutter-pilot');
const mode = process.argv.includes('--soak') ? 'soak' : process.argv.includes('--clean') ? 'clean' : 'issue';
const deviceId = process.env.PILOT_E2E_DEVICE;
if (!deviceId) throw new Error('Set PILOT_E2E_DEVICE to the dedicated simulator or emulator.');
const handoff = process.argv.includes('--handoff');
const quickOnly = process.argv.includes('--quick');
const fault = process.argv.find((value) => value.startsWith('--fault='))?.slice(8);
const visualRegression = process.argv.includes('--visual-regression');
if (visualRegression && !['blank', 'loading'].includes(fault))
  throw new Error('--visual-regression requires --fault=blank or --fault=loading.');
const multi = process.argv.includes('--multi');
const compare = process.argv.includes('--compare-modes');
const business = compare || process.argv.includes('--business');
const reduction = process.argv.includes('--reduce');
const recovery = process.argv.includes('--recover');
const disconnect = process.argv.includes('--disconnect-vm');
const mockMatrix = [
  ['monkey-normal', 200, '{}', 0],
  ['monkey-error', 503, '{}', 0],
  ['monkey-empty', 200, '[]', 0],
  ['monkey-delayed', 200, '{}', 450],
];
const isolate = process.argv.includes('--isolate-probe');
const native = process.argv.includes('--native-probe');
const webview = process.argv.includes('--webview-probe');
const mismatch = process.argv.includes('--channel-preflight-failure');
const declared = isolate || native || webview || mismatch;
const channels = [
  ...(native ? [{ id: 'monkey.native', source: 'native_startup', required: false }] : []),
  ...(webview ? [{ id: 'monkey.webview', source: 'webview', required: false }] : []),
  ...(isolate || mismatch
    ? [{ id: 'monkey.background', source: 'background_isolate', required: false }]
    : []),
];
const gestures = process.argv.includes('--gestures');
const lifecycle = process.argv.includes('--lifecycle');
const unexpectedBackground = process.argv.includes('--unexpected-background');
const verifyNativeRestore = unexpectedBackground && !process.argv.includes('--without-native');
if (unexpectedBackground && !deviceId.startsWith('emulator-'))
  throw new Error('The unexpected-background fixture requires the dedicated Android emulator.');
const egress = process.argv.includes('--egress');
await cp('examples/flutter', root, {
  recursive: true,
  filter: (path) =>
    !/(?:^|\/)(?:build|\.dart_tool|Generated\.xcconfig|flutter_export_environment\.sh|\.flutter-plugins-dependencies|Pods|\.symlinks|ephemeral|\.gradle|\.debug-center-cache|reports|test-center\.local\.json)(?:\/|$)/.test(
      path,
    ),
});
execFileSync('flutter', ['pub', 'get', '--offline'], { cwd: root, stdio: 'inherit', timeout: 60000 });
const existing = JSON.parse(await readFile(join(reports, 'suites.json'), 'utf8'));
const flutterShim = join(root, 'monkey-flutter-transport.mjs');
if (disconnect) {
  await cp('scripts/monkey-flutter-transport.mjs', flutterShim);
  await chmod(flutterShim, 0o700);
}
let unexpected = 0;
const upstream =
  egress || native || webview
    ? createServer((req, res) => {
        unexpected++;
        res.end('unexpected');
      })
    : undefined;
try {
  const localPort = upstream ? await listen(upstream) : undefined;
  const localHost = deviceId.startsWith('emulator-') ? '10.0.2.2' : '127.0.0.1';
  await writeFile(
    join(reports, 'suites.json'),
    JSON.stringify({
      ...existing,
      reportAssertionValues: false,
      ...(disconnect ? { flutterBin: flutterShim } : {}),
      network:
        declared || fault === 'ws-close'
          ? {
              ...(declared ? { channels } : {}),
              ...(fault === 'ws-close' ? { wsEndpoints: ['wss://example.test/monkey-socket'] } : {}),
            }
          : undefined,
      commonScenes: fault ? ['monkey-faults'] : existing.commonScenes,
      entry: 'lib/pilot_monkey_example.dart',
      dartDefines: {
        ...(handoff ? { MONKEY_CANARY_HANDOFF: 'true' } : {}),
        ...(isolate ? { MONKEY_CANARY_ISOLATE: 'true' } : {}),
        ...(native ? { MONKEY_CANARY_NATIVE: 'true' } : {}),
        ...(webview ? { MONKEY_CANARY_WEBVIEW: 'true' } : {}),
        ...(native || webview
          ? { MONKEY_CANARY_NATIVE_DENIED: 'http://' + localHost + ':' + localPort + '/monkey-egress-native' }
          : {}),
        ...(business ? { MONKEY_CANARY_BUSINESS: 'true' } : {}),
        ...(reduction ? { MONKEY_CANARY_REDUCE: 'true' } : {}),
        ...(recovery ? { MONKEY_CANARY_RECOVER: 'true' } : {}),
        ...(lifecycle || unexpectedBackground ? { MONKEY_CANARY_LIFECYCLE: 'true' } : {}),
        ...(unexpectedBackground ? { MONKEY_CANARY_UNEXPECTED_BACKGROUND: 'true' } : {}),
        ...(egress
          ? { MONKEY_CANARY_LOCAL_URL: 'http://' + localHost + ':' + localPort + '/monkey-egress' }
          : multi
            ? { MONKEY_CANARY_FAULT: 'matrix' }
            : gestures
              ? { MONKEY_CANARY_GESTURES: 'true' }
              : fault
                ? { MONKEY_CANARY_FAULT: fault }
                : mode === 'issue' && !isolate && !native && !webview && !disconnect
                  ? { MONKEY_CANARY_ERROR: 'true' }
                  : {}),
      },
      monkeyProfiles: [
        {
          id: 'smoke',
          name: 'Flutter Monkey fixture',
          runtime: 'flutter',
          mode:
            unexpectedBackground || recovery
              ? 'planned'
              : gestures || lifecycle
                ? 'stress'
                : business
                  ? 'scenario'
                  : 'smart',
          ...(recovery
            ? {
                planning: {
                  scanPercent: 0,
                  stressPercent: 0,
                  focus: [{ name: 'Recovery branch', entry: { widgetKey: 'monkey.home' } }],
                },
              }
            : {}),
          ...(lifecycle || verifyNativeRestore ? { flutterDeviceLifecycle: true } : {}),
          flutterIsolation: 'verified_test_host',
          flutterChannels: {
            nativeSdk: native ? 'loopback_fixture' : 'disabled',
            backgroundIsolate: isolate ? 'loopback_fixture' : 'disabled',
            webView: webview ? 'loopback_fixture' : 'disabled',
          },
          ...(fault ? { evidence: { screenshots: 'failure' } } : {}),
          ...(['expected', 'network-volume'].includes(fault)
            ? { expectedPolling: ['/monkey-response'] }
            : {}),
          mockSceneId: 'debug_boot',
          setup: { sceneId: 'monkey-ui', actionId: 'sign-in' },
          verify: { sceneId: 'monkey-ui', actionId: 'verify' },
          ...(recovery ? { reset: { sceneId: 'monkey-ui', actionId: 'recover' } } : {}),
        },
      ],
    }),
  );
  const scenes = new SceneStore(reports);
  await scenes.load();
  await scenes.importPackage(
    {
      version: 2,
      scenes: [
        ...(multi
          ? mockMatrix.map(([id, status, body]) => ({
              id,
              name: id,
              httpRules: [
                {
                  id: id + '-response',
                  name: id,
                  enabled: true,
                  priority: 8,
                  match: { method: 'GET', path: '/monkey-response' },
                  mock: { status, headers: { 'content-type': 'application/json' }, body },
                },
              ],
              wsRules: [],
            }))
          : []),
        ...(fault
          ? [
              {
                id: 'monkey-faults',
                name: 'Fault fixture endpoints',
                httpRules: [
                  {
                    id: 'monkey-fault-response',
                    name: 'Fixture result',
                    enabled: true,
                    priority: 8,
                    match: { method: 'GET', path: '/monkey-response' },
                    mock: {
                      status: fault === 'expected' ? 503 : 200,
                      headers: { 'content-type': 'application/json' },
                      body:
                        fault === 'network-volume' ? JSON.stringify({ fixture: 'x'.repeat(520000) }) : '{}',
                    },
                  },
                ],
                wsRules:
                  fault === 'ws-close'
                    ? [
                        {
                          id: 'drop-synthetic-frame',
                          name: 'Consume local synthetic frame',
                          enabled: true,
                          priority: 8,
                          match: {
                            url: 'wss://example.test/monkey-socket',
                            direction: 'outbound',
                            textEquals: 'synthetic-frame',
                          },
                          action: { type: 'drop' },
                        },
                      ]
                    : [],
              },
            ]
          : []),
        {
          id: 'monkey-ui',
          name: 'Monkey fixture UI',
          httpRules: [],
          wsRules: [],
          targets: {
            signIn: { source: 'flutter', key: 'monkey.sign-in' },
            home: { source: 'flutter', key: 'monkey.home' },
            restore: { source: 'flutter', key: 'monkey.restore' },
            restored: { source: 'flutter', key: 'monkey.restored' },
          },
          actions: [
            {
              id: 'sign-in',
              name: '使用合成账号进入首页',
              steps: [
                { id: 'ready', type: 'wait_for_widget', target: 'signIn', state: 'actionable' },
                { id: 'sign-in', type: 'tap', target: 'signIn' },
              ],
            },
            {
              id: 'verify',
              name: '确认合成首页',
              steps: [
                {
                  id: 'home',
                  type: 'wait_for_widget',
                  target: 'home',
                  state: 'actionable',
                  timeoutMs: 10000,
                },
              ],
            },
            {
              id: 'recover',
              name: '恢复合成首页',
              steps: [
                { id: 'ready', type: 'wait_for_widget', target: 'restore', state: 'actionable' },
                { id: 'restore', type: 'tap', target: 'restore' },
                ...(recovery ? [{ id: 'confirm', type: 'tap', target: 'restore' }] : []),
                {
                  id: 'restored',
                  type: 'wait_for_widget',
                  target: 'restored',
                  ...(recovery ? { state: 'text_equals', text: 'Reset observed' } : { state: 'visible' }),
                },
              ],
            },
          ],
        },
      ],
    },
    false,
  );
  const host = { workspace: root, node: process.execPath, entry: resolve('dist/pilot-debug.mjs') };
  async function run(input, replay, afterDispatch) {
    const { runId } = quickOnly
      ? await api.quickRunMonkey(host, input)
      : await api.startMonkey(host, input, undefined, replay);
    console.log('Flutter Monkey', root, runId, mode);
    await afterDispatch?.(runId);
    const deadline = Date.now() + 45 * 60000;
    while (Date.now() < deadline) {
      const state = await api.getMonkeyRun(root, runId);
      if (['completed', 'failed', 'uncertain', 'blocked', 'cancelled'].includes(state.status)) return state;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error('Flutter Monkey did not finish.');
  }
  const request = {
    profileId: 'smoke',
    deviceId,
    seed: reduction ? 1 : 7,
    ...(multi
      ? {
          mockSceneIds: mockMatrix.map(([id]) => id),
          mockDelayMsByScene: { 'monkey-delayed': 450 },
          durationSeconds: 5,
          maxSteps: 5,
        }
      : mode === 'soak'
        ? { mode: 'stress', durationSeconds: 1800 }
        : fault
          ? {
              durationSeconds: fault === 'heap' ? 65 : fault === 'network-volume' ? 20 : 4,
              detectors: {
                blankMs: 600,
                loadingMs: 600,
                healthMs: fault === 'hang' ? 300 : 2000,
                healthFailures: 2,
              },
            }
          : {
              maxSteps: unexpectedBackground
                ? 2
                : lifecycle
                  ? 80
                  : gestures
                    ? 280
                    : business
                      ? 200
                      : recovery
                        ? 90
                        : mode === 'clean'
                          ? 1000
                          : 5,
            }),
  };
  const runRegression = async (draft, expectedCode) => {
    assert.equal(draft.ready, true, JSON.stringify(draft));
    const { scene, test, testVersion } = JSON.parse(await readFile(draft.file, 'utf8'));
    await scenes.importPackage({ version: 2, scenes: [scene] }, false);
    await writeFile(join(reports, 'tests.json'), JSON.stringify({ version: testVersion, tests: [test] }));
    const suiteFile = join(reports, 'suites.json');
    const settings = JSON.parse(await readFile(suiteFile, 'utf8'));
    settings.suites = [];
    await writeFile(suiteFile, JSON.stringify(settings));
    const executeRegression = () =>
      api.runDebugSuite({
        workspace: root,
        resources: resolve('resources'),
        testId: test.id,
        device: deviceId,
        reportDir: join(root, 'regression'),
        signal: AbortSignal.timeout(480000),
      });
    const failing = await executeRegression();
    assert.equal(failing.cases[0].run?.failure?.code, expectedCode, JSON.stringify(failing));
    assert.match(
      await readFile(join(root, 'regression', failing.id, 'report.html'), 'utf8'),
      new RegExp(expectedCode),
    );
    // Fix just the injected fault. The reduced path must still find and tap
    // the same control on both builds, not pass by removing the failing path.
    const dartDefines = { ...settings.dartDefines };
    if (reduction) dartDefines.MONKEY_CANARY_REDUCTION_FIXED = 'true';
    else if (visualRegression) delete dartDefines.MONKEY_CANARY_FAULT;
    else delete dartDefines.MONKEY_CANARY_ERROR;
    await writeFile(suiteFile, JSON.stringify({ ...settings, dartDefines }));
    const fixed = await executeRegression();
    assert.equal(fixed.status, 'passed', JSON.stringify(fixed));
    const completedTaps = (batch) =>
      batch.cases[0].run.steps
        .filter(
          ({ path, tool, status }) =>
            path.startsWith('reproduce/') && tool === 'tap' && status === 'completed',
        )
        .map(({ path }) => path);
    assert.ok(completedTaps(failing).length, 'The faulty build must execute the targeted tap before failing');
    assert.deepEqual(completedTaps(fixed), completedTaps(failing));
    console.log('Flutter regression:', failing.id, fixed.id, expectedCode);
  };
  async function prepareQuickFixture() {
    const file = join(reports, 'suites.json');
    const settings = JSON.parse(await readFile(file, 'utf8'));
    const [previous] = settings.monkeyProfiles;
    const defaults = {
      mockSceneId: previous.mockSceneId,
      setup: previous.setup,
      ...(handoff ? { verify: previous.verify } : {}),
    };
    delete settings.monkeyProfiles;
    if (deviceId.startsWith('emulator-')) settings.device = deviceId;
    await writeFile(file, JSON.stringify(settings));
    assert.deepEqual((await api.listMonkeyRuns(root)).runs, []);
    const saved = JSON.stringify({ ...settings, monkeyDefaults: defaults });
    await writeFile(file, saved);
    const input = {
      maxSteps: 5,
      seed: 7,
      openReport: false,
      ...(handoff ? { manualLogin: true, holdAfterRun: true } : {}),
    };
    const plan = await api.planQuickMonkey(root, input);
    assert.equal(plan.device, deviceId);
    if (handoff) assert.deepEqual(plan.verify, previous.verify);
    else assert.equal(plan.start, 'observe');
    assert.deepEqual(plan.setup, handoff ? undefined : defaults.setup);
    const before = await readFile(join(reports, 'scenes/index.json'), 'utf8');
    return { file, saved, before, input };
  }
  const preflightArgs = [
    host.entry,
    'monkey',
    'preflight',
    '--project',
    root,
    '--profile',
    'smoke',
    '--device',
    deviceId,
  ];
  const preflight = (cwd) =>
    JSON.parse(execFileSync(process.execPath, preflightArgs, { cwd, encoding: 'utf8', timeout: 45000 }));
  if (mismatch) {
    await assert.rejects(api.preflightMonkey(root, request), { code: 'ISOLATION_CHANNEL_MISMATCH' });
    console.log('Flutter Monkey rejected inconsistent channel declaration before launch.');
    process.exit(0);
  }
  const quick = quickOnly ? await prepareQuickFixture() : undefined;
  if (!quick) {
    const checked = preflight(process.cwd());
    assert.equal(checked.definitionHash, preflight(root).definitionHash);
    assert.equal(checked.environment.deviceId, deviceId);
  }
  let pausedSteps;
  const original = disconnect
    ? await run(
        { ...request, mode: 'stress', durationSeconds: 60, maxSteps: undefined },
        undefined,
        async (runId) => {
          const wait = async (test) => {
            const until = Date.now() + 180000;
            while (Date.now() < until) {
              const state = await api.getMonkeyRun(root, runId);
              if (test(state)) return state;
              assert.ok(!state.finishedAt, JSON.stringify(state));
              await new Promise((resolve) => setTimeout(resolve, 200));
            }
            throw Error('Dedicated VM transport did not reach the expected state');
          };
          await wait(({ status, steps }) => status === 'running' && steps >= 1);
          await api.controlMonkey(root, runId, 'pause');
          pausedSteps = (await wait(({ status }) => status === 'paused')).steps;
          await writeFile(join(root, 'disconnect-vm'), '', { flag: 'wx' });
        },
      )
    : await run(
        quick?.input ?? request,
        undefined,
        handoff
          ? async (id) => {
              for (const phase of ['login', 'release']) {
                const deadline = Date.now() + 180000;
                while (true) {
                  const state = await api.getMonkeyRun(root, id);
                  assert.ok(!state.finishedAt && Date.now() < deadline, JSON.stringify(state));
                  if (state.handoff?.phase === phase) {
                    assert.equal(state.handoff.deviceId, deviceId);
                    const sessions = await api.activeMonkeySessions(root);
                    assert.ok(
                      sessions.some(
                        (session) =>
                          session.runId === id && session.deviceId === deviceId && session.phase === phase,
                      ),
                    );
                    assert.equal(state.steps, phase === 'login' ? 0 : 5);
                    await assert.rejects(
                      api.controlMonkey(root, id, 'resume', { phase, deviceId: 'wrong' }),
                      { code: 'HANDOFF_MISMATCH' },
                    );
                    await assert.rejects(api.controlMonkey(root, id, 'resume'), { code: 'HANDOFF_MISMATCH' });
                    const current = await api.getMonkeyRun(root, id);
                    assert.equal(current.handoff.phase, phase);
                    await api.controlMonkey(root, id, 'resume', { phase, deviceId });
                    break;
                  }
                  await new Promise((resolve) => setTimeout(resolve, 400));
                }
              }
            }
          : undefined,
      );
  const traceOf = async (result) =>
    (await readFile(join(reports, 'reports', result.runId, 'trace.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map(JSON.parse)
      .filter(({ status }) => status === 'executed');
  if (fault === 'startup') {
    assert.equal(original.reason, 'MONKEY_START_RUNTIME_ERROR', JSON.stringify(original));
    assert.equal(original.steps, 0);
    assert.equal(original.cleanup, 'confirmed');
    const { issues } = await api.monkeyEvidence(root, original.runId, 'issues');
    // Saved verify fails before exploration ("startup"); runtime observation records the observed page state.
    assert.ok(
      issues.some(
        (item) =>
          item.kind === 'FLUTTER_ERROR' && item.firstStep === 0 && (quickOnly || item.state === 'startup'),
      ),
      JSON.stringify(issues),
    );
    assert.match(await readFile(original.report, 'utf8'), /探索前发生运行时异常/);
    console.log('Startup diagnostic', original.report);
  } else if (quick) {
    const { file, saved, before } = quick;
    const result = original;
    assert.equal(result.status, 'completed', JSON.stringify(result));
    assert.equal(result.steps, 5);
    if (handoff) {
      assert.ok(result.loginConfirmedAt && result.releasedAt >= result.loginConfirmedAt);
      assert.deepEqual(await api.activeMonkeySessions(root), []);
    }
    assert.equal(result.cleanup, 'confirmed');
    if (!handoff) assert.ok(result.startObservations[1].controls > 0);
    assert.ok(result.analysis.coverage.exercisedOperations > 0);
    assert.equal(await readFile(file, 'utf8'), saved);
    assert.equal(await readFile(join(reports, 'scenes/index.json'), 'utf8'), before);
    assert.match(await readFile(result.report, 'utf8'), /Flutter Pilot · Monkey/);
    console.log('One-Prompt Flutter report:', result.report);
  } else if (disconnect) {
    const evidence = (await api.monkeyEvidence(root, original.runId, 'issues')).issues;
    assert.ok(
      evidence.some(({ kind, severity }) => kind === 'VM_DISCONNECTED' && severity === 'environment'),
      JSON.stringify({ original, evidence }),
    );
    assert.ok(!evidence.some(({ kind }) => kind === 'FLUTTER_APP_EXITED'));
    assert.equal(original.steps, pausedSteps);
    assert.ok(!original.segments?.some(({ restartAfterCrash }) => restartAfterCrash));
    const transport = JSON.parse(await readFile(join(root, 'vm-disconnected.json'), 'utf8'));
    assert.ok(transport.activeSocketEnds > 0);
    assert.match(await readFile(original.report, 'utf8'), /VM_DISCONNECTED/);
  } else if (multi) {
    assert.equal(original.status, 'completed', JSON.stringify(original));
    assert.equal(original.cleanup, 'confirmed');
    assert.equal(original.issues, 0);
    assert.deepEqual(
      original.segments.map(({ mockSceneId, status }) => [mockSceneId, status]),
      mockMatrix.map(([id]) => [id, 'passed']),
    );
    for (const [index, [id, status, body, minDelay]] of mockMatrix.entries()) {
      const resource = await api.monkeyReportResource(
        root,
        original.runId,
        index === 0 ? 'network.jsonl' : 'network-segment-' + (index + 1) + '.jsonl',
      );
      const receipts = resource.data.toString().trim().split('\n').map(JSON.parse);
      const rule = createHash('sha256')
        .update(id + '-response')
        .digest('hex')
        .slice(0, 24);
      assert.ok(
        receipts.some(
          (receipt) =>
            receipt.mocked &&
            receipt.status === status &&
            receipt.rule === rule &&
            (!minDelay || receipt.durationMs >= minDelay - 10),
        ),
        JSON.stringify({ id, receipts }),
      );
      const trace = await api.monkeyReportResource(
        root,
        original.runId,
        index === 0 ? 'trace.jsonl' : 'trace-segment-' + (index + 1) + '.jsonl',
      );
      const marker = status === 503 ? 'error' : body === '[]' ? 'empty' : 'normal';
      assert.match(trace.data.toString(), new RegExp('monkey\\.result-' + marker));
    }
    assert.match(await readFile(original.report, 'utf8'), /Mock 运行段/);
  } else if (isolate || native || webview) {
    assert.equal(original.status, 'completed', JSON.stringify(original));
    assert.equal(original.cleanup, 'confirmed');
    assert.equal(unexpected, 0, 'Undeclared native/WebView path reached the canary listener');
    const attempts = JSON.parse(
      await readFile(join(reports, 'reports', original.runId, 'attempts.json'), 'utf8'),
    );
    const batch = JSON.parse(
      await readFile(
        join(reports, 'reports', original.runId, 'attempts', attempts[0].id, 'batch.json'),
        'utf8',
      ),
    );
    for (const { id, source } of channels)
      assert.deepEqual(
        batch.cases[0].network.channels.find((row) => row.id === id),
        { id, source, status: 'verified', required: true },
      );
  } else if (fault) {
    const evidence = (await api.monkeyEvidence(root, original.runId, 'issues')).issues;
    const kind = {
      blank: 'SUSPECTED_BLANK',
      loading: 'SUSPECTED_LOADING',
      overflow: 'FLUTTER_ERROR',
      dispose: 'FLUTTER_ERROR',
      hang: 'UI_UNRESPONSIVE',
      loop: 'SUSPECTED_REQUEST_LOOP',
      missing: 'missing_mock',
      exit: 'FLUTTER_APP_EXITED',
      unhandled: 'FLUTTER_ERROR',
      'ws-close': 'FLUTTER_WS_ABNORMAL_CLOSE',
      heap: 'SUSPECTED_HEAP_GROWTH',
    }[fault];
    if (fault === 'network-volume') {
      assert.equal(original.status, 'completed', JSON.stringify(original));
      assert.equal(original.cleanup, 'confirmed');
      assert.equal(original.issues, 0, JSON.stringify(evidence));
      const receipts = (await readFile(join(reports, 'reports', original.runId, 'network.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map(JSON.parse);
      const rule = createHash('sha256').update('monkey-fault-response').digest('hex').slice(0, 24);
      assert.equal(
        receipts.filter((item) => item.rule === rule && item.status === 200 && item.mocked).length,
        40,
      );
      assert.ok(
        (await traceOf(original)).some(({ action }) => action.stable?.key === 'monkey.result-volume'),
      );
    } else if (fault === 'expected') {
      assert.equal(original.issues, 0, JSON.stringify(evidence));
      assert.equal(original.status, 'completed');
      assert.match(
        await readFile(join(reports, 'reports', original.runId, 'network.jsonl'), 'utf8'),
        /"status":503,"mocked":true/,
      );
    } else {
      assert.ok(
        evidence.some((item) => item.kind === kind),
        JSON.stringify({ original, evidence }),
      );
      assert.ok((await readFile(original.report, 'utf8')).includes(kind));
      if (fault === 'heap') {
        assert.equal(original.cleanup, 'confirmed');
        assert.ok(original.trends.filter(({ heapBytes }) => heapBytes > 0).length >= 6);
      }
      if (fault === 'ws-close') {
        assert.ok(evidence.some((issue) => issue.kind === kind && issue.summary === 'WebSocket close 4001'));
        assert.doesNotMatch(await readFile(original.report, 'utf8'), /synthetic close reason/);
        assert.match(
          await readFile(join(reports, 'reports', original.runId, 'network.jsonl'), 'utf8'),
          /"domain":"ws".*"outcome":"dropped".*"rule":/,
        );
      }
      if (fault === 'dispose' || fault === 'overflow') {
        const summary = fault === 'dispose' ? 'setState after dispose' : 'RenderFlex overflow';
        const issue = evidence.find((item) => item.kind === kind && item.summary === summary);
        assert.equal(issue?.source, 'framework', JSON.stringify(evidence));
        if (fault === 'dispose') {
          assert.ok(
            issue.frames?.some((frame) => frame.includes('_DisposedStateFixtureState')),
            'Expected the stale State callback in the redacted stack',
          );
          assert.ok(issue.frames.every((frame) => !/[/\\:]/.test(frame)));
        }
        assert.equal(original.cleanup, 'confirmed');
        const executed = await traceOf(original);
        assert.ok(
          executed.some(({ step, action }) => step === issue.firstStep && action.tool === 'tap'),
          'The diagnostic must follow an actual fixture tap',
        );
        assert.ok(issue.screenshot, 'Expected a screenshot of the runtime fault');
        const image = await api.monkeyReportResource(root, original.runId, issue.screenshot);
        assert.equal(image.type, 'image/png');
        assert.equal(image.data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
        assert.ok(image.data.readUInt32BE(16) > 0 && image.data.readUInt32BE(20) > 0);
        assert.ok(
          (
            await readFile(join(reports, 'reports', original.runId, 'issue-' + issue.id + '.html'), 'utf8')
          ).includes(summary),
        );
      }
      if (fault === 'unhandled') {
        assert.ok(
          evidence.some(
            (issue) => issue.kind === kind && issue.source === 'unhandled' && issue.summary === 'StateError',
          ),
          JSON.stringify(evidence),
        );
      }
      if (visualRegression) {
        const issue = evidence.find((item) => item.kind === kind);
        const replay = await run({}, { sourceRunId: original.runId, issueId: issue.id });
        assert.equal(replay.replay, 'reproduced', JSON.stringify(replay));
        const draft = await api.exportMonkeyCase(root, original.runId, issue.id);
        assert.equal(draft.assertion, 'noVisualStall', JSON.stringify(draft));
        await runRegression(draft, 'ASSERTION_VISUAL_STALL');
      }
    }
  } else if (egress) {
    assert.equal(original.steps, 0, JSON.stringify(original));
    assert.equal(original.reason, 'EGRESS_BLOCKED', JSON.stringify(original));
    assert.equal(unexpected, 0);
    assert.ok((await readFile(original.report, 'utf8')).includes('EGRESS_BLOCKED'));
  } else {
    const verifyBusinessEnd = async (state) => {
      if (state.status === 'completed') return;
      // Replaced controls and a confirmed delete can leave historical states that the fixture cannot re-enter.
      assert.equal(state.status, 'blocked', JSON.stringify(state));
      assert.equal(state.reason, 'NO_REACHABLE_FRONTIER');
      assert.ok(state.explorationPlan.frontier > 0);
      const { issues } = await api.monkeyEvidence(root, state.runId, 'issues');
      assert.deepEqual(
        issues.map(({ kind }) => kind),
        ['NO_REACHABLE_FRONTIER'],
      );
    };
    if (business) await verifyBusinessEnd(original);
    else if (!unexpectedBackground || verifyNativeRestore)
      assert.equal(original.status, 'completed', JSON.stringify(original));
    assert.equal(original.cleanup, 'confirmed');
    assert.ok(original.steps > 0);
    if (mode === 'soak') {
      const receipt = await verifySoakDirectory(join(reports, 'reports', original.runId));
      assert.ok(receipt.elapsedMs >= 1800000, JSON.stringify(receipt));
      console.log('Monkey soak evidence:', JSON.stringify(receipt));
    } else if (business) {
      const trace = await traceOf(original);
      for (const marker of [
        'monkey.logout',
        'monkey.sign-in',
        'monkey.confirm-delete',
        'monkey.delete-observed',
        'monkey.repeat-observed',
        'monkey.temporary-observed',
      ])
        assert.ok(
          trace.some(({ action }) => action.stable?.key === marker),
          'Missing UI event receipt: ' + marker,
        );
      assert.ok(original.states >= 5, JSON.stringify(original));
      assert.ok(
        new Set(trace.filter(({ action }) => !action.stable).map(({ action }) => action.identity)).size >= 2,
        'Both unkeyed generations must receive a confirmed UI interaction',
      );
      assert.ok(
        trace.every(
          ({ action }) =>
            !['monkey.occluded', 'monkey.disabled', 'monkey.occlusion-failed'].includes(action.stable?.key),
        ),
        'A disabled or obscured control was executed',
      );
      assert.match(await readFile(original.report, 'utf8'), /页面与模块关系/);
      if (compare) {
        const results = {};
        for (const mode of ['random', 'smart', 'stress', 'hybrid', 'planned']) {
          const explored = await run({ ...request, mode, maxSteps: 80 });
          await verifyBusinessEnd(explored);
          assert.equal(explored.cleanup, 'confirmed');
          assert.ok(explored.steps > 0 && explored.steps <= 80);
          assert.ok(explored.states >= 2);
          results[mode] = {
            runId: explored.runId,
            status: explored.status,
            reason: explored.reason,
            states: explored.states,
            discovered: explored.discovered,
            exercised: explored.exercised,
            repeated: explored.repeated,
          };
        }
        await writeFile(join(root, 'mode-comparison.json'), JSON.stringify(results, null, 2));
        console.log('Flutter mode comparison:', JSON.stringify(results));
      }
    } else if (recovery) {
      const trace = await traceOf(original);
      assert.ok(original.recoveries >= 1, JSON.stringify(original));
      assert.equal(original.recoveryAttempts, original.recoveries);
      assert.ok(trace.some((row) => row.action.tool === 'scene_reset' && row.after));
      const reset = trace.findIndex(({ action }) => action.tool === 'scene_reset');
      assert.ok(trace.slice(reset + 1).some(({ action }) => action.stable?.key === 'monkey.recovery-marker'));
    } else if (unexpectedBackground) {
      const trace = await traceOf(original);
      assert.equal(trace.filter(({ action }) => action.stable?.key === 'monkey.home').length, 1);
      assert.equal(trace[0].reproducible, false);
      assert.equal(original.explorationPlan.external.confirmed, 1);
      assert.equal(original.explorationPlan.external.recovered, Number(verifyNativeRestore));
      if (verifyNativeRestore) {
        assert.equal(original.status, 'completed');
        assert.equal(trace[0].code, 'APP_FOREGROUND_RECOVERED');
        assert.equal(trace[1].action.stable?.key, 'monkey.device-resumed');
      } else {
        assert.equal(original.reason, 'APP_FOREGROUND_LOST');
        assert.equal(original.steps, 1);
      }
    } else if (lifecycle) {
      const trace = await traceOf(original);
      for (const tool of [
        'cycle_background',
        'rotate_device',
        ...(deviceId.startsWith('emulator-') ? ['back'] : []),
      ])
        assert.ok(
          trace.some(
            ({ action, before, after }) =>
              action.tool === tool && after && (tool === 'cycle_background' || after !== before),
          ),
          'Missing confirmed native action: ' + tool,
        );
      const resumed = trace.filter(({ action }) => action.tool === 'cycle_background');
      assert.equal(resumed.length, 1);
      assert.equal(resumed[0].step, trace.at(-1).step);
      assert.equal(original.explorationPlan.external.executed, 1);
      assert.ok(!trace.some(({ action }) => action.tool === 'back' && action.identity !== 'device-back'));
      const graph = await api.monkeyEvidence(root, original.runId, 'graph');
      assert.ok(graph.nodes.every(({ page }) => /^[a-f0-9]{24}$/.test(page)));
      assert.ok(new Set(graph.nodes.map(({ page }) => page)).size >= 2);
      assert.match(await readFile(original.report, 'utf8'), /rotate_device/);
    } else if (gestures) {
      const trace = await traceOf(original);
      for (const tool of ['clear_text', 'press_key', 'drag', 'pinch', 'rotate_gesture'])
        assert.ok(
          trace.some(({ action }) => action.tool === tool),
          'Missing executed action: ' + tool,
        );
      for (const marker of ['monkey.pan-observed', 'monkey.pinch-observed', 'monkey.rotation-observed'])
        assert.ok(
          trace.some(({ action }) => action.stable?.key === marker),
          'Missing UI event receipt: ' + marker,
        );
    } else if (mode === 'issue') {
      const issue = (await api.monkeyEvidence(root, original.runId, 'issues')).issues.find(
        ({ kind }) => kind === 'FLUTTER_ERROR',
      );
      assert.ok(issue);
      const replay = await run({}, { sourceRunId: original.runId, issueId: issue.id });
      assert.equal(replay.replay, 'reproduced', JSON.stringify(replay));
      if (reduction) {
        assert.ok(issue.firstStep > 1, JSON.stringify(issue));
        const reduced = await run({}, { sourceRunId: original.runId, issueId: issue.id, minimize: true });
        assert.equal(reduced.replay, 'reproduced', JSON.stringify(reduced));
        assert.equal(reduced.shortestVerifiedSteps, 1, JSON.stringify(reduced));
      }
      const draft = await api.exportMonkeyCase(root, original.runId, issue.id);
      assert.equal(draft.ready, true, JSON.stringify(draft));
      if (process.argv.includes('--regression')) await runRegression(draft, 'ASSERTION_RUNTIME_ERROR');
    }
  }
  console.log('Flutter Monkey passed. Reports:', root);
} finally {
  if (upstream) await closeServer(upstream);
}
