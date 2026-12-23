import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { productionHost, listen, closeServer, until } from './web-test-support.mjs';
const { BrowserController, SceneStore, parseTool } = await productionHost();
const root = await mkdtemp(join(tmpdir(), 'pilot-web-e2e-')),
  artifact = resolve(
    'artifacts/web-flutter-runtime/web-batch',
    new Date().toISOString().replace(/[:.]/g, '-'),
  );
await mkdir(artifact, { recursive: true });
const checks = [],
  runs = [],
  upstream = [];
let port;
const check = (name, value) => {
  assert.ok(value, name);
  checks.push(name);
};
const server = http.createServer((req, res) => {
  upstream.push(req.url);
  res.setHeader('content-type', 'text/html');
  res.end(
    `<!doctype html><button data-testid="connect">Connect</button><button data-testid="confirm">Confirm</button><button data-testid="refresh">Refresh</button><button data-testid="noop">Noop</button><input data-testid="amount"><p data-testid="ready"></p><p data-testid="result"></p><p data-testid="order"></p><p data-testid="state"></p><script>console.warn('console-private-marker');if(document.cookie||localStorage.length||sessionStorage.length)fetch('/dirty');document.cookie='seen=1';localStorage.x=sessionStorage.x='1';document.querySelector('[data-testid=connect]').disabled=true;fetch('/boot').then(r=>r.json()).then(v=>{if(v.ok)document.querySelector('[data-testid=connect]').disabled=false});let socket;document.querySelector('[data-testid=connect]').onclick=()=>{if(socket)socket.close();socket=new WebSocket('ws://127.0.0.1:${port}/orders');socket.onopen=()=>{document.querySelector('[data-testid=ready]').textContent='ready';fetch('/setup')};socket.onmessage=e=>{let v=JSON.parse(e.data);document.querySelector('[data-testid=order]').textContent=v.orderId+' '+v.status;}};document.querySelector('[data-testid=confirm]').onclick=()=>{const submit=()=>fetch('/orders',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({amount:document.querySelector('input').value})}).then(r=>r.json()).then(v=>{document.querySelector('[data-testid=result]').textContent=v.code??v.orderId;fetch('/orders-state').then(r=>r.json()).then(v=>document.querySelector('[data-testid=state]').textContent=v.state);});submit();if(new URL(location).searchParams.has('duplicate'))submit();};document.querySelector('[data-testid=refresh]').onclick=()=>fetch('/orders-state').then(r=>r.json()).then(v=>document.querySelector('[data-testid=state]').textContent=v.state);</script>`,
  );
});
port = await listen(server);
const ws = new WebSocketServer({ server });
ws.on('connection', (socket) => socket.on('message', () => {}));
const controller = new BrowserController({
  project: { projectId: 'e2e', workspacePath: root },
  rulesDirectory: join(root, '.flutter-pilot'),
  storage: resolve('artifacts/web-flutter-runtime/browser-validation'),
  resources: resolve('resources/browser'),
  workerPath: resolve('dist/browser-worker.cjs'),
});
const sel = (testId) => ({ source: 'web', testId });
const rule = (id, path, body, method = 'GET') => ({
  id,
  name: id,
  enabled: true,
  priority: 10,
  match: { method, path },
  mock: { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
});
const orderRule = rule('order', '/orders', { orderId: 'order-${run.id}' }, 'POST');
const success = {
  id: 'success',
  name: 'Order succeeds',
  action: { sceneId: 'actions', actionId: 'order' },
  setup: [{ action: { sceneId: 'actions', actionId: 'setup' } }],
  inputs: { amount: '10' },
  timeoutMs: 5000,
  mock: {
    initialState: 'empty',
    states: [
      {
        id: 'empty',
        httpRules: [
          rule('boot', '/boot', { ok: true }),
          { ...orderRule, nextState: 'committed' },
          rule('empty', '/orders-state', { state: 'empty' }),
        ],
      },
      { id: 'committed', httpRules: [orderRule, rule('committed', '/orders-state', { state: 'committed' })] },
    ],
  },
  expect: {
    http: [
      {
        id: 'order',

        match: { method: 'POST', path: '/orders' },
        requestJson: { '/amount': '10' },
        status: 200,
        mocked: true,
        responseJson: { '/orderId': 'order-${run.id}' },
        extract: { orderId: '/response/body/orderId' },
        timeoutMs: 600,
      },
    ],
    ws: [
      {
        id: 'update',
        url: `ws://127.0.0.1:${port}/orders`,
        direction: 'inbound',
        outcome: 'synthetic',
        json: { '/orderId': '${vars.orderId}', '/status': 'confirmed' },
        timeoutMs: 600,
      },
    ],
    ui: [
      {
        id: 'row',
        selector: sel('order'),
        state: 'text_equals',
        text: '${vars.orderId} confirmed',
        timeoutMs: 600,
      },
      { id: 'state', selector: sel('state'), state: 'text_equals', text: 'committed', timeoutMs: 600 },
    ],
  },
  events: [
    {
      id: 'update',
      after: 'order',
      url: `ws://127.0.0.1:${port}/orders`,
      text: '{"orderId":"${vars.orderId}","status":"confirmed"}',
    },
  ],
};
const clone = (id, mutate) => {
  const test = structuredClone(success);
  test.id = id;
  test.name = id;
  mutate(test);
  return test;
};
const definitions = [
  success,
  clone('refusal', (t) => {
    t.mock.states[0].httpRules.find((rule) => rule.id === 'order').mock.body = '{"code":"INSUFFICIENT"}';
    t.expect = {
      http: [
        {
          id: 'refused',
          match: { path: '/orders', method: 'POST' },
          status: 200,
          mocked: true,
          responseJson: { '/code': 'INSUFFICIENT' },
        },
      ],
      ui: [{ id: 'code', selector: sel('result'), state: 'text_equals', text: 'INSUFFICIENT' }],
    };
    t.events = [];
  }),
];
try {
  const store = new SceneStore(join(root, '.flutter-pilot'));
  await store.load();
  await store.importPackage(
    {
      version: 2,
      scenes: [
        {
          id: 'actions',
          name: 'Order actions',
          httpRules: [],
          wsRules: [],
          targets: Object.fromEntries(
            ['connect', 'ready', 'confirm', 'amount', 'noop', 'missing'].map((id) => [id, sel(id)]),
          ),
          actions: [
            {
              id: 'fill',
              name: 'fill',
              steps: [{ id: 'amount', type: 'enter_text', target: 'amount', text: '10' }],
            },

            { id: 'owned', name: 'owned', steps: [{ id: 'click', type: 'tap', target: 'confirm' }] },
            {
              id: 'setup',
              name: 'Setup',
              steps: [
                { id: 'connect', type: 'tap', target: 'connect' },
                {
                  id: 'ready',
                  type: 'wait_for_widget',
                  target: 'ready',
                  state: 'text_equals',
                  text: 'ready',
                },
              ],
            },
            {
              id: 'order',
              name: 'Order',
              inputs: { amount: { required: true } },
              steps: [
                { id: 'input', type: 'enter_text', target: 'amount', text: '${inputs.amount}' },
                { id: 'confirm', type: 'tap', target: 'confirm' },
              ],
            },
            {
              id: 'noop',
              name: 'Noop',
              inputs: { amount: { required: true } },
              steps: [{ id: 'noop', type: 'tap', target: 'noop' }],
            },
            {
              id: 'waiting',
              name: 'Waiting',
              inputs: { amount: { required: true } },
              steps: [
                { id: 'wait', type: 'wait_for_widget', target: 'missing', timeoutMs: 30000 },
                { id: 'confirm', type: 'tap', target: 'confirm' },
              ],
            },
          ],
        },
      ],
    },
    false,
  );
  await writeFile(
    join(root, '.flutter-pilot/tests.json'),
    JSON.stringify({ version: 2, tests: definitions }),
  );

  await writeFile(
    join(root, '.flutter-pilot/suites.json'),
    JSON.stringify({
      version: 1,
      runtime: 'web',
      webUrl: 'http://127.0.0.1:' + port + '/app',
      suites: [{ id: 'orders', cases: ['success', 'refusal', 'success'] }],
    }),
  );
  const { promisify } = await import('node:util');
  const { execFile } = await import('node:child_process');
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['scripts/pilot-debug.mjs', 'run', '--project', root, '--suite', 'orders', '--reports', artifact],
    {
      env: {
        ...process.env,
        PILOT_BROWSER_STORAGE: resolve('artifacts/web-flutter-runtime/browser-validation'),
      },
      timeout: 60000,
    },
  );
  const { readdir } = await import('node:fs/promises');
  const batch = JSON.parse(
    await readFile(join(artifact, (await readdir(artifact))[0], 'batch.json'), 'utf8'),
  );
  assert.equal(batch.status, 'passed', stdout);
  assert.equal(batch.coldStarts, 1);
  assert.equal(batch.cleanup, 'browser_confirmed');
  for (const { run } of batch.cases) {
    assert.equal(run.cleanup.status, 'completed');
    assert.ok(run.assertions.every((a) => a.status === 'passed'));
    assert.ok(run.evidence.ui.length);
    const hit = run.assertions.find((a) => a.kind === 'http').evidence;
    assert.equal(hit.mocked, true);
    assert.equal(
      hit.ruleId,
      'run-' + createHash('sha256').update(run.runId).digest('hex').slice(0, 24) + '-0-1',
    );
  }
  assert.deepEqual(
    batch.cases.map((c) => c.testId),
    ['success', 'refusal', 'success'],
  );
  assert.equal(new Set(batch.cases.map((c) => c.run.runId)).size, 3);
  assert.equal(upstream.filter((p) => p === '/app').length, 3);
  assert.ok(!upstream.some((p) => ['/boot', '/orders', '/dirty'].includes(p)));
  const dispatch = structuredClone(success);
  delete dispatch.inputs;
  delete dispatch.action;
  dispatch.id = 'dispatch';
  dispatch.steps = [
    { id: 'fill', action: { sceneId: 'actions', actionId: 'fill' } },
    { id: 'submit', action: { sceneId: 'actions', actionId: 'owned' } },
    { await: 'order', since: 'submit.dispatch', timeoutMs: 2000 },
    { await: 'update', since: 'submit.dispatch', timeoutMs: 2000 },
    { await: 'row', since: 'order.passed', timeoutMs: 2000 },
    { await: 'state', since: 'order.passed', timeoutMs: 2000 },
  ];
  await writeFile(
    join(root, '.flutter-pilot/tests.json'),
    JSON.stringify({ version: 3, tests: [...definitions, dispatch] }),
  );
  await writeFile(
    join(root, '.flutter-pilot/suites.json'),
    JSON.stringify({
      version: 1,
      runtime: 'web',
      webUrl: 'http://127.0.0.1:' + port + '/app',
      reportScreenshots: 'case_end',
      webConcurrency: 2,
      webViewport: { width: 888, height: 600 },
      suites: [{ id: 'reverse', cases: ['refusal', 'dispatch', 'dispatch'] }],
    }),
  );
  const reverse = await promisify(execFile)(
    process.execPath,
    ['scripts/pilot-debug.mjs', 'run', '--project', root, '--suite', 'reverse', '--reports', artifact],
    {
      env: {
        ...process.env,
        PILOT_BROWSER_STORAGE: resolve('artifacts/web-flutter-runtime/browser-validation'),
      },
      timeout: 30000,
    },
  );
  const reverseReport = JSON.parse(
    await readFile(join(artifact, JSON.parse(reverse.stdout).id, 'batch.json'), 'utf8'),
  );
  assert.equal(reverseReport.status, 'passed');
  assert.deepEqual(
    reverseReport.cases.map((c) => c.testId),
    ['refusal', 'dispatch', 'dispatch'],
  );
  assert.ok(
    reverseReport.cases.some((a, i) =>
      reverseReport.cases.some(
        (b, j) => i !== j && a.run.startedAt < b.run.finishedAt && b.run.startedAt < a.run.finishedAt,
      ),
    ),
  );
  for (const [i, item] of reverseReport.cases.entries()) {
    assert.equal(item.consoleSummary.warning, 1);
    assert.ok(!JSON.stringify(item).includes('console-private-marker'));
    const shot = item.screenshots[0];
    assert.equal(shot.status, 'saved');
    const png = await readFile(join(artifact, reverseReport.id, shot.file));
    assert.equal(png.readUInt32BE(16), 888);
    assert.equal(png.readUInt32BE(20), 600);
    assert.ok(
      (await readFile(join(artifact, reverseReport.id, i + 1 + '.html'), 'utf8')).includes(shot.file),
    );
  }
  assert.equal(new Set(reverseReport.cases.map((c) => c.browserTarget.runtimeId)).size, 3);
  assert.equal(new Set(reverseReport.cases.map((c) => c.run.assertions[0].evidence.httpId)).size, 3);
  assert.ok(!upstream.some((p) => ['/boot', '/orders', '/dirty'].includes(p)));
  await store.importPackage(
    {
      version: 2,
      scenes: [
        {
          id: 'privateActions',
          name: 'private',
          httpRules: [],
          wsRules: [],
          targets: { amount: sel('amount') },
          actions: [
            {
              id: 'private',
              name: 'private',
              inputs: { value: { required: true, secret: true } },
              steps: [{ id: 'fill', type: 'enter_text', target: 'amount', text: '${inputs.value}' }],
            },
          ],
        },
      ],
    },
    false,
  );
  const continuityStart = upstream.length;
  await writeFile(
    join(root, '.flutter-pilot/suites.json'),
    JSON.stringify({
      version: 1,
      runtime: 'web',
      webUrl: 'http://127.0.0.1:' + port + '/app',
      suites: [
        { id: 'flow', webState: 'continuous', cases: ['success', 'success'] },
        { id: 'fresh', cases: ['success'] },
      ],
    }),
  );
  const chain = await promisify(execFile)(
    process.execPath,
    [
      'scripts/pilot-debug.mjs',
      'run',
      '--project',
      root,
      '--suites',
      JSON.stringify(['flow', 'fresh']),
      '--reports',
      artifact,
    ],
    {
      env: {
        ...process.env,
        PILOT_BROWSER_STORAGE: resolve('artifacts/web-flutter-runtime/browser-validation'),
      },
      timeout: 30000,
    },
  );
  assert.equal(JSON.parse(chain.stdout).status, 'passed');
  assert.deepEqual(
    upstream.slice(continuityStart).filter((path) => ['/app', '/dirty'].includes(path)),
    ['/app', '/app', '/dirty', '/app'],
  );
  const stalled = structuredClone(success);
  stalled.id = 'stalled';
  stalled.timeoutMs = 30000;
  stalled.action.actionId = 'waiting';
  await writeFile(
    join(root, '.flutter-pilot/tests.json'),
    JSON.stringify({ version: 2, tests: [success, stalled] }),
  );
  await writeFile(
    join(root, '.flutter-pilot/suites.json'),
    JSON.stringify({
      version: 1,
      runtime: 'web',
      webUrl: 'http://127.0.0.1:' + port + '/app',
      suites: [{ id: 'stop', cases: ['stalled', 'success'] }],
    }),
  );
  const { randomUUID } = await import('node:crypto');
  const stopId = randomUUID();
  const shared = ['--project', root, '--reports', artifact];
  const cli = (...args) =>
    promisify(execFile)(process.execPath, ['scripts/pilot-debug.mjs', ...args, ...shared], {
      env: {
        ...process.env,
        PILOT_BROWSER_STORAGE: resolve('artifacts/web-flutter-runtime/browser-validation'),
      },
      timeout: 40000,
    });
  const setupCount = () => upstream.filter((p) => p === '/setup').length;
  const prior = setupCount();
  const activeRun = cli('run', '--batch-id', stopId, '--suite', 'stop');
  const pending = activeRun.catch((error) => error);
  const descendants = async (pid) => {
    const { stdout } = await promisify(execFile)('ps', ['-axo', 'pid=,ppid=']);
    const rows = stdout
      .trim()
      .split('\n')
      .map((row) => row.trim().split(/\s+/).map(Number));
    const found = new Set([pid]);
    for (let size = 0; size !== found.size;) {
      size = found.size;
      for (const [child, parent] of rows) if (found.has(parent)) found.add(child);
    }
    return [...found];
  };
  await until(() => setupCount() > prior, 'setup before cancel', 15000);
  const ownedPids = await descendants(activeRun.child.pid);
  assert.ok(ownedPids.length >= 3, 'CLI, Worker and Chromium must be running');
  await cli('cancel', stopId);
  await pending;
  await until(
    () =>
      ownedPids.every((pid) => {
        try {
          process.kill(pid, 0);
          return false;
        } catch (error) {
          return error.code === 'ESRCH';
        }
      }),
    'CLI, Worker and Chromium descendants exited',
    10000,
  );
  await writeFile(
    join(artifact, 'exit-audit.json'),
    JSON.stringify({ count: ownedPids.length, remaining: 0, batchId: stopId }),
  );
  const stopped = JSON.parse(await readFile(join(artifact, stopId, 'batch.json'), 'utf8'));
  assert.equal(stopped.status, 'uncertain');
  assert.equal(stopped.cases[0].run.cancelRequested, true);
  assert.equal(stopped.cleanup, 'browser_confirmed');
  assert.deepEqual(
    stopped.cases.map((c) => c.status),
    ['uncertain', 'skipped'],
  );
  assert.equal(stopped.cases[0].run.cleanup.status, 'completed');
  assert.equal(setupCount(), prior + 1);
  const changed = randomUUID();
  await assert.rejects(
    cli('run', '--batch-id', changed, '--suite', 'stop', '--definition-hash', '0'.repeat(64)),
  );
  const conflict = JSON.parse(await readFile(join(artifact, changed, 'batch.json'), 'utf8'));
  assert.equal(conflict.coldStarts, 0);
  assert.match(conflict.failure, /排队期间/);
  const bad = structuredClone(success);
  bad.id = 'wrong';
  bad.mock.states[0].httpRules.find((r) => r.id === 'order').mock.body =
    '{"orderId":"private-response-marker"}';
  await writeFile(
    join(root, '.flutter-pilot/tests.json'),
    JSON.stringify({ version: 2, tests: [bad, success] }),
  );
  await writeFile(
    join(root, '.flutter-pilot/suites.json'),
    JSON.stringify({
      version: 1,
      runtime: 'web',
      webFailureTrace: true,
      webUrl: 'http://127.0.0.1:' + port + '/app',
      suites: [{ id: 'failure', cases: ['wrong', 'success'] }],
    }),
  );
  const failureId = randomUUID();
  await assert.rejects(
    cli('run', '--suite', 'failure', '--batch-id', failureId, '--continue-on-error'),
    (error) => error.code === 1,
  );
  const failedBatch = JSON.parse(await readFile(join(artifact, failureId, 'batch.json'), 'utf8'));
  assert.deepEqual(
    failedBatch.cases.map((c) => c.status),
    ['failed', 'passed'],
  );
  assert.equal(failedBatch.cases[0].failureTrace, '1.jsonl');
  assert.equal(failedBatch.cases[1].failureTrace, undefined);
  const trace = await readFile(join(artifact, failureId, '1.jsonl'), 'utf8');
  assert.doesNotMatch(trace, /private-response-marker|console-private-marker|amount|orderId/);
  assert.ok(
    trace
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .some((e) => e.event === 'assertion' && e.status === 'failed' && e.kind === 'http'),
  );
  const invalid = structuredClone(success);
  invalid.id = 'invalid';
  invalid.inputs = {};
  await writeFile(
    join(root, '.flutter-pilot/tests.json'),
    JSON.stringify({ version: 2, tests: [success, invalid] }),
  );
  await writeFile(
    join(root, '.flutter-pilot/suites.json'),
    JSON.stringify({
      version: 1,
      runtime: 'web',
      webUrl: 'http://127.0.0.1:' + port + '/app',
      suites: [{ id: 'preflight', cases: ['success', 'invalid'] }],
    }),
  );
  const invalidId = randomUUID();
  await assert.rejects(cli('run', '--suite', 'preflight', '--batch-id', invalidId));
  const invalidBatch = JSON.parse(await readFile(join(artifact, invalidId, 'batch.json'), 'utf8'));
  assert.equal(invalidBatch.coldStarts, 0);
  assert.match(invalidBatch.failure, /preflight.*invalid/);
  const allocated = http.createServer();
  const ownedPort = await listen(allocated);
  await closeServer(allocated);
  const ownedUrl = 'http://127.0.0.1:' + ownedPort;
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({ name: 'pilot-batch-test', scripts: { dev: 'node server.cjs' } }),
  );
  await writeFile(
    join(root, 'server.cjs'),
    "require('node:http').createServer((req,res)=>{res.setHeader('content-type','text/html');res.end('<input data-testid=amount><button data-testid=confirm>ready</button>')}).listen(" +
      ownedPort +
      ",'127.0.0.1')",
  );
  await writeFile(
    join(root, '.flutter-pilot/launch.json'),
    JSON.stringify({
      version: 1,
      profiles: [
        {
          type: 'web',
          id: 'dev',
          name: 'dev',
          root: '.',
          packageManager: 'npm',
          script: 'dev',
          url: ownedUrl,
          readyTimeoutMs: 10000,
        },
      ],
    }),
  );
  await writeFile(
    join(root, '.flutter-pilot/tests.json'),
    JSON.stringify({
      version: 2,
      tests: [
        {
          id: 'owned',
          name: 'owned',
          action: { sceneId: 'privateActions', actionId: 'private' },
          inputs: { value: 'private-fixture-marker' },
          expect: { ui: [{ id: 'ready', selector: sel('confirm'), state: 'text_equals', text: 'ready' }] },
        },
      ],
    }),
  );
  await writeFile(
    join(root, '.flutter-pilot/suites.json'),
    JSON.stringify({
      version: 1,
      runtime: 'web',
      webUrl: ownedUrl,
      reportScreenshots: 'case_end',
      webProfile: 'dev',
      suites: [
        { id: 'owned', cases: ['owned'] },
        { id: 'repeated', cases: ['owned', 'owned'] },
      ],
    }),
  );
  const result = await promisify(execFile)(
    process.execPath,
    ['scripts/pilot-debug.mjs', 'run', '--project', root, '--suite', 'owned', '--reports', artifact],
    {
      env: {
        ...process.env,
        PILOT_BROWSER_STORAGE: resolve('artifacts/web-flutter-runtime/browser-validation'),
      },
      timeout: 30000,
    },
  );
  assert.equal(JSON.parse(result.stdout).status, 'passed');
  const privateDir = join(artifact, JSON.parse(result.stdout).id);
  const privateReport = JSON.parse(await readFile(join(privateDir, 'batch.json'), 'utf8'));
  assert.equal(privateReport.cases[0].screenshots[0].reason, 'SECRET_INPUT');
  for (const name of await readdir(privateDir)) {
    assert.ok(!name.endsWith('.png'));
    if (/\.(json|html|jsonl)$/.test(name))
      assert.ok(!(await readFile(join(privateDir, name), 'utf8')).includes('private-fixture-marker'));
  }
  await assert.rejects(
    fetch(ownedUrl, { signal: AbortSignal.timeout(2000) }),
    (error) => error.cause?.code === 'ECONNREFUSED',
  );
  assert.ok(server.listening);
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { createRequire } = await import('node:module');
  const api = createRequire(import.meta.url)('../dist/debug-runner.cjs');
  const host = { workspace: root, node: process.execPath, entry: resolve('scripts/pilot-debug.mjs') };
  const center = spawn(host.node, [host.entry, 'center', '--project', root], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      PILOT_BROWSER_STORAGE: resolve('artifacts/web-flutter-runtime/browser-validation'),
    },
  });
  const exited = once(center, 'exit');
  try {
    let base;
    await until(async () => !!(base = await api.findDebugCenter(root)), 'center ready', 12000);
    const { config } = await api.readDebugProject(root);
    const subset = api.batchSubset(
      [config.suites.find((s) => s.id === 'repeated')],
      [{ suite: 'repeated', keys: ['owned#2'] }],
    );
    const first = await api.startDebugBatch(host, { suiteIds: ['repeated'], subset });
    await until(
      async () =>
        (await api.debugBatch(root, first.batchId).catch(() => undefined))?.report?.status === 'running',
      'client launched',
      15000,
    );
    const queued = JSON.parse(
      (
        await promisify(execFile)(process.execPath, [
          host.entry,
          'run',
          '--project',
          root,
          '--suite',
          'owned',
        ])
      ).stdout,
    );
    assert.equal(queued.status, 'queued');
    assert.equal((await api.debugBatch(root, queued.id)).report.status, 'queued');
    assert.equal((await api.debugBatch(root, queued.id, 'cancel')).report.status, 'cancelled');
    const response = await api.debugCenterRequest(base, 'batch/' + first.batchId);
    assert.equal((await response.json()).report.id, first.batchId);
    center.kill('SIGTERM');
    await exited;
    let terminal;
    await until(
      async () => {
        terminal = await api.debugBatch(root, first.batchId);
        return terminal.report.status !== 'running';
      },
      'independent runner after center exit',
      30000,
    );
    assert.equal(terminal.report.status, 'passed');
    assert.equal(terminal.report.cleanup, 'browser_confirmed');
    assert.equal(terminal.report.cases.length, 1);
    assert.equal(terminal.report.cases[0].suiteId, 'repeated');
    assert.match(await readFile(terminal.reportPath, 'utf8'), /owned/);
    const fromCli = JSON.parse(
      (await promisify(execFile)(process.execPath, [host.entry, 'status', first.batchId, '--project', root]))
        .stdout,
    );
    assert.equal((fromCli.report ?? fromCli).id, first.batchId);
  } finally {
    if (center.exitCode === null && center.signalCode === null) center.kill('SIGTERM');
    await exited;
  }
  console.log({ artifact, upstream, ownedPort });
} finally {
  await controller.dispose();
  for (const client of ws.clients) client.terminate();
  await new Promise((done) => ws.close(done));
  await closeServer(server);
  await rm(root, { recursive: true, force: true });
}
