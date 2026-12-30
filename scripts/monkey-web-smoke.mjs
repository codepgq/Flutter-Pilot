import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { lstat, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { listen, closeServer, productionHost } from './web-test-support.mjs';
import { verifySoakDirectory } from './monkey-soak-evidence.mjs';

const require = createRequire(import.meta.url);
const api = require('../dist/debug-runner.cjs');
const { SceneStore } = await productionHost();
const soak = process.argv.includes('--soak');
const replayOnly = process.argv.includes('--replay');
const roleOnly = process.argv.includes('--role-regression');
const businessOnly = process.argv.includes('--business');
const networkOnly = process.argv.includes('--network-diagnostics');
const heapOnly = process.argv.includes('--heap');
const headed = process.argv.includes('--headed');
const reportUI = process.argv.includes('--report-ui');
const quickOnly = process.argv.includes('--quick');
const ignoredOnly = process.argv.includes('--ignore-targets');
const opener = { darwin: 'open', linux: 'xdg-open' }[process.platform];
const ownedServer = process.argv.includes('--owned-server');
const root = await mkdtemp(join(tmpdir(), 'pilot-monkey-web-'));
const project = join(root, '.flutter-pilot');
await mkdir(project);
const openReceipt = join(root, 'opened-reports');
if (quickOnly && opener) {
  const bin = join(root, 'test-bin');
  await mkdir(bin);
  await writeFile(join(bin, opener), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$PILOT_MONKEY_OPEN_RECEIPT"\n', {
    mode: 0o700,
  });
  process.env.PILOT_MONKEY_OPEN_RECEIPT = openReceipt;
  process.env.PATH = bin + ':' + process.env.PATH;
}
async function expectOpened(report) {
  if (!opener) return;
  const deadline = Date.now() + 5000;
  do {
    const paths = await readFile(openReceipt, 'utf8').catch(() => '');
    if (paths.split('\n').includes(report)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error('Report was not opened: ' + report);
}
const routes = [],
  upgrades = [];
let browserApp = 'issue';
const startHTML = () => {
  if (browserApp === 'entry-busy')
    return '<!doctype html><title>Fixture</title><div role="progressbar" aria-label="Fixture startup"></div>';
  if (browserApp === 'quick')
    return '<!doctype html><button onclick="this.dataset.clicked=1">Fixture control without a test ID</button>';
  if (browserApp === 'ignore-targets')
    return `<!doctype html><p data-testid="submit">Ready</p>
      <button data-testid="skip" onclick="throw new Error('protected direct click')">Direct</button>
      <button data-testid="skip" onclick="throw new Error('protected duplicate click')">Duplicate</button>
      <div data-test-id="wrapper"><button data-testid="descendant" onclick="throw new Error('protected ancestor click')">Nested</button></div>
      <button test-id="inline" onclick="throw new Error('protected alternate attribute')">Inline</button>
      <button data-testid="mixed-case">Allowed</button>
      <button data-testid="skip-extra" onclick="throw new Error('protected after pointerdown')">Changes during input</button>
      <iframe data-testid="frame-skip" src="/embedded"></iframe>
      <script>
        document.querySelector('[data-testid=skip-extra]').addEventListener('pointerdown', (event) => {
          if (event.button === 0) event.currentTarget.setAttribute('test-id','dynamic');
        });
      </script>`;
  if (browserApp.startsWith('visibility'))
    return `<!doctype html><link rel="icon" href="data:,"><button data-testid="submit">Fixture home</button>
      <button data-testid="visibility-observed" hidden>Observed both visibility transitions</button>
      <script>
        let hidden = false, returned = false, blockedWorker = false;
        const marker = document.querySelector('[data-testid=visibility-observed]');
        function reveal() { marker.hidden = !(returned && blockedWorker); }
        navigator.serviceWorker.register('/never-register.js').then(async registration => {
          blockedWorker = registration === undefined &&
            (await navigator.serviceWorker.getRegistrations()).length === 0;
          reveal();
        });
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) hidden = true;
          else if (hidden) { returned = true; reveal(); }
        });
        ${browserApp === 'visibility-egress' ? "marker.onclick = () => fetch('/visibility-http-canary', { method: 'POST' }).catch(() => {});" : ''}
      </script>`;
  if (browserApp.startsWith('role-'))
    return `<!doctype html><link rel="icon" href="data:,"><p data-testid="submit">Verified fixture home</p>
      <button onclick="${browserApp === 'role-issue' ? "throw new Error('fixture role error')" : ''}">Fixture critical action</button>
      ${browserApp === 'role-ambiguous' ? '<button>Fixture critical action</button>' : ''}`;
  if (browserApp === 'heap')
    return `<!doctype html><link rel="icon" href="data:,"><button data-testid="submit">Fixture</button>
    <script>
      const retained = [];
      const timer = setInterval(() => {
        retained.push(Array.from({length: 1000000}, (_, index) => index));
        if (retained.length >= 20) clearInterval(timer);
      }, 3000);
    </script>`;
  if (browserApp === 'viewport')
    return `<!doctype html><link rel="icon" href="data:,">
    <button data-testid="submit">Fixture</button>
    <button data-testid="viewport-observed" hidden>Portrait in configured locale</button>
    <script>
      const marker = document.querySelector('[data-testid=viewport-observed]');
      function observe() { marker.hidden = navigator.language !== 'fr-CA' || innerHeight <= innerWidth; }
      addEventListener('resize', observe);
      observe();
    </script>`;
  if (browserApp === 'business')
    return `<!doctype html><link rel="icon" href="data:,">
    <button data-testid="sign-in" onclick="show('home')">Sign in</button>
    <section id="home" hidden>
      <button data-testid="submit" onclick="if(++submitted===2)document.querySelector('[data-testid=repeat-observed]').hidden=false">Submit synthetic order</button>
      <button data-testid="repeat-observed" hidden>Repeat observed</button>
      <button data-testid="details" onclick="show('detail')">Open details</button>
      <button data-testid="logout" onclick="show('login')">Sign out</button>
    </section>
    <section id="detail" hidden>
      <button data-testid="home" onclick="show('home')">Back</button>
      <button onclick="replaceTemporary(this)">Temporary control</button>
      <button data-testid="temporary-observed" hidden>Temporary control observed</button>
      <div style="position:relative;display:inline-block">
        <button data-testid="occluded" onclick="document.querySelector('[data-testid=occlusion-failed]').hidden=false">Occluded</button>
        <div style="position:absolute;inset:0;background:gray"></div>
      </div>
      <button data-testid="disabled" disabled>Disabled</button>
      <button data-testid="occlusion-failed" hidden>Occluded control executed</button>
      <button data-testid="delete" onclick="document.querySelector('dialog').showModal()">Delete synthetic record</button>
      <button data-testid="delete-observed" hidden>Deletion observed</button>
    </section>
    <dialog><p>Confirm deletion?</p><button data-testid="confirm-delete" onclick="this.closest('dialog').close();document.querySelector('[data-testid=delete-observed]').hidden=false">Confirm</button></dialog>
    <script>
      let submitted=0;
      function replaceTemporary(previous) {
        const replacement = document.createElement('button');
        replacement.textContent = 'Replacement control';
        replacement.onclick = () => {
          replacement.remove();
          document.querySelector('[data-testid=temporary-observed]').hidden=false;
        };
        previous.replaceWith(replacement);
      }
      function show(screen) {
        document.querySelector('[data-testid=sign-in]').hidden=screen!=='login';
        document.querySelector('#home').hidden=screen!=='home';
        document.querySelector('#detail').hidden=screen!=='detail';
      }
    </script>`;
  if (browserApp === 'deferred-external')
    return `<!doctype html><button data-testid="submit">In-app action</button>
      <a data-testid="external-link" href="http://127.0.0.1:${upstreamPort}/deferred-canary">External</a>`;
  const onClick =
    browserApp === 'ws-match'
      ? "let ws=new WebSocket('ws://'+location.host+'/socket');ws.onopen=()=>ws.send('fixture')"
      : browserApp === 'ws-abnormal'
        ? "let ws=new WebSocket('ws://'+location.host+'/socket');ws.onopen=()=>{ws.send('fixture');ws.close(4001,'synthetic marker')}"
        : browserApp === 'redirect-block'
          ? "location.assign('/redirect')"
          : browserApp === 'redirect-loop'
            ? "location.assign('/nav-a')"
            : browserApp === 'ws-block'
              ? `new WebSocket('ws://127.0.0.1:${upstreamPort}/socket')`
              : browserApp === 'external'
                ? `window.open('http://127.0.0.1:${upstreamPort}/production-canary')`
                : browserApp === 'issue'
                  ? "throw new Error('fixture-private-error')"
                  : browserApp === 'blocked'
                    ? "fetch('/production-canary',{method:'POST'})"
                    : browserApp === 'popup'
                      ? "window.open('http://127.0.0.1:' + location.port + '/production-canary?popup')"
                      : browserApp === 'loop'
                        ? "for(let i=0;i<20;i++)fetch('/repeat')"
                        : browserApp === 'blank'
                          ? 'document.body.replaceChildren()'
                          : browserApp === 'fixed'
                            ? "this.textContent='Confirmed'"
                            : 'this.dataset.count=+(this.dataset.count||0)+1';
  if (browserApp === 'multi')
    return `<!doctype html><button data-testid="submit" onclick="this.disabled=true;this.setAttribute('aria-busy','true');fetch('/batch').then(r=>{if(r.status===503) throw new Error('synthetic batch error');return r.json()}).then(v=>{this.textContent=Array.isArray(v)?'Empty':'Submit'}).finally(()=>{this.disabled=false;this.setAttribute('aria-busy','false')})">Submit</button>`;
  if (browserApp === 'history')
    return `<!doctype html><button data-testid="submit" onclick="history.pushState({},'', '/details');this.hidden=true;document.querySelector('p').hidden=false">Open details</button><p hidden>Details</p><script>addEventListener('popstate',()=>{document.querySelector('button').hidden=false;document.querySelector('p').hidden=true})</script>`;
  if (browserApp === 'controls')
    return `<!doctype html><p data-testid="submit">Controls</p><input data-testid="text" value="fixture"><input data-testid="number" type="number"><input data-testid="range" type="range" oninput="this.setAttribute('aria-selected','true')">`;
  if (browserApp === 'hang')
    return `<!doctype html><button data-testid="submit" onclick="this.hidden=true;setTimeout(()=>{const deadline=Date.now()+2000;while(Date.now()<deadline){}},10)">Simulate slow render</button>`;
  if (browserApp === 'expected-error')
    return `<!doctype html><button data-testid="submit" onclick="fetch('/expected',{method:'POST'}).then(r=>{this.textContent='Expected '+r.status;this.disabled=true})">Synthetic order</button>`;
  if (browserApp === 'start-block')
    return '<!doctype html><button data-testid="submit">Ready</button><script>fetch("/missing-startup")</script>';
  if (browserApp === 'loading')
    return `<!doctype html><button data-testid="submit" onclick="document.body.innerHTML='<progress aria-label=Loading></progress>'">Submit</button>`;
  if (browserApp === 'frame')
    return '<!doctype html><p data-testid="submit">Ready</p><iframe data-testid="order-frame" src="/embedded"></iframe>';
  return `<!doctype html><link rel="icon" href="data:,"><button data-testid="submit" onclick="${onClick}">Submit order</button>`;
};
const server = createServer((request, response) => {
  routes.push(request.url);
  if (request.url === '/redirect')
    return response
      .writeHead(302, { location: 'http://127.0.0.1:' + upstreamPort + '/redirect-canary' })
      .end();
  if (request.url === '/nav-a' || request.url === '/nav-b') {
    const next = request.url === '/nav-a' ? '/nav-b' : '/nav-a';
    return response
      .writeHead(200, { 'content-type': 'text/html' })
      .end(
        `<!doctype html><progress aria-label="Loading route"></progress><script>setTimeout(()=>location.replace('${next}'), 80)</script>`,
      );
  }
  response
    .writeHead(200, { 'content-type': 'text/html' })
    .end(
      request.url === '/embedded'
        ? `<!doctype html><button data-testid="frame-control" onclick="throw new Error('frame runtime')">Synthetic delete</button>`
        : startHTML(),
    );
});
server.on('upgrade', (request, socket) => {
  upgrades.push(request.url);
  socket.destroy();
});
const port = await listen(server);
const upstream = createServer((request, response) => {
  routes.push('upstream:' + request.url);
  response.end();
});
upstream.on('upgrade', (request, socket) => {
  upgrades.push('upstream:' + request.url);
  socket.destroy();
});
const upstreamPort = await listen(upstream);
const verify = { sceneId: 'ui', actionId: 'verify' };
await writeFile(join(project, 'tests.json'), JSON.stringify({ version: 2, tests: [] }));
await writeFile(
  join(project, 'suites.json'),
  JSON.stringify({
    version: 1,
    runtime: 'web',
    webUrl: 'http://127.0.0.1:' + port + '/',
    monkeyProfiles: [
      {
        id: 'smoke',
        name: 'Monkey Web smoke',
        runtime: 'web',
        mode: 'smart',
        verify,
        mockSceneId: 'ui',
        webAssets: ['/'],
        evidence: { screenshots: 'failure', network: true },
      },
    ],
    suites: [],
  }),
);
const scenes = new SceneStore(project);
await scenes.load();
await scenes.importPackage(
  {
    version: 2,
    scenes: [
      {
        id: 'ui',
        name: 'Fixture UI',
        targets: {
          submit: { source: 'web', testId: 'submit' },
          signIn: { source: 'web', testId: 'sign-in' },
          ...(businessOnly
            ? { details: { source: 'web', testId: 'details' }, home: { source: 'web', testId: 'home' } }
            : {}),
          ...(ignoredOnly ? { nested: { source: 'web', role: 'button', name: 'Nested' } } : {}),
          ...(roleOnly
            ? { roleFixture: { source: 'web', role: 'button', name: 'Fixture critical action' } }
            : {}),
        },
        actions: [
          {
            id: 'verify',
            name: 'Verify home',
            steps: [{ id: 'visible', type: 'wait_for_widget', target: 'submit', state: 'visible' }],
          },
          {
            id: 'sign-in',
            name: 'Open synthetic home',
            steps: [{ id: 'submit', type: 'tap', target: 'signIn' }],
          },
          ...(businessOnly
            ? [
                {
                  id: 'open-details',
                  name: 'Open details',
                  steps: [
                    { id: 'before', type: 'wait_for_widget', target: 'details', state: 'actionable' },
                    { id: 'open', type: 'tap', target: 'details' },
                  ],
                },
                {
                  id: 'verify-details',
                  name: 'Verify details',
                  steps: [{ id: 'after', type: 'wait_for_widget', target: 'home', state: 'visible' }],
                },
              ]
            : []),
          ...(ignoredOnly
            ? [
                {
                  id: 'protected-setup',
                  name: 'Attempt protected control by role',
                  steps: [{ id: 'nested', type: 'tap', target: 'nested' }],
                },
              ]
            : []),
        ],
        httpRules: [
          {
            id: 'batch-normal',
            name: 'Normal Mock segment',
            enabled: true,
            priority: 10,
            match: { method: 'GET', path: '/batch' },
            mock: { status: 200, headers: { 'content-type': 'application/json' }, body: '{}' },
          },
          {
            id: 'expected',
            name: 'Expected rejection',
            enabled: true,
            priority: 10,
            match: { method: 'POST', path: '/expected' },
            mock: { status: 503, headers: { 'content-type': 'application/json' }, body: '{}' },
          },
          {
            id: 'repeat',
            name: 'repeat',
            enabled: true,
            priority: 10,
            match: { method: 'GET', path: '/repeat' },
            mock: { status: 200, headers: { 'content-type': 'application/json' }, body: '{}' },
          },
        ],
        wsRules: [],
      },
      {
        id: 'batch-error',
        name: 'Error Mock segment',
        httpRules: [
          {
            id: 'batch-error',
            name: 'Rejected fixture',
            enabled: true,
            priority: 10,
            match: { method: 'GET', path: '/batch' },
            mock: { status: 503, headers: { 'content-type': 'application/json' }, body: '{}' },
          },
        ],
        wsRules: [],
      },
      ...['batch-empty', 'batch-delayed'].map((id) => ({
        id,
        name: id,
        httpRules: [
          {
            id,
            name: id,
            enabled: true,
            priority: 10,
            match: { method: 'GET', path: '/batch' },
            mock: {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: id === 'batch-empty' ? '[]' : '{}',
            },
          },
        ],
        wsRules: [],
      })),
      {
        id: 'ws-fixture',
        name: 'WS only',
        httpRules: [],
        wsRules: [
          {
            id: 'fixture-ws',
            name: 'Fixture WS',
            enabled: true,
            priority: 10,
            match: {
              url: 'ws://127.0.0.1:' + port + '/socket',
              direction: 'outbound',
              textEquals: 'fixture',
            },
            action: { type: 'drop' },
          },
        ],
      },
    ],
  },
  false,
);
const host = { workspace: root, node: process.execPath, entry: resolve('dist/pilot-debug.mjs') };
const cli = (...args) =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [resolve('scripts/pilot-debug.mjs'), 'monkey', ...args, '--project', root],
      { encoding: 'utf8', timeout: 15000 },
    ),
  );
const traceOf = async ({ runId }) =>
  (await readFile(join(project, 'reports', runId, 'trace.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map(JSON.parse)
    .filter((step) => step.status === 'executed');
async function verifyVisibilityTrace(state, negative = false) {
  assert.equal(state.plan.effective.headless, false);
  assert.equal(state.plan.effective.webCycleVisibility, true);
  assert.ok(state.plan.actions.includes('cycle_page_visibility'));
  const rows = await traceOf(state);
  const cycle = rows.find(({ action }) => action.tool === 'cycle_page_visibility');
  assert.ok(
    cycle && rows.some(({ step, action }) => step < cycle.step && action.stable?.testId === 'submit'),
    JSON.stringify(rows),
  );
  assert.equal(state.explorationPlan.external.executed, negative ? 2 : 1);
  assert.ok(cycle.after && cycle.after !== cycle.before, JSON.stringify(cycle));
  if (negative) assert.equal(rows.at(-1).action.stable?.testId, 'visibility-observed');
  else assert.equal(cycle.step, rows.at(-1).step);
  return rows.at(-1).step;
}
async function waitUntil(runId, predicate, timeout = 20000) {
  const end = Date.now() + timeout;
  do {
    const state = await api.getMonkeyRun(root, runId);
    if (predicate(state)) return state;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < end);
  throw new Error('State not reached: ' + JSON.stringify(await api.getMonkeyRun(root, runId)));
}
const run = async (request, replay) => {
  const { runId } = await api.startMonkey(host, request, undefined, replay);
  console.log('Monkey run', runId, root, browserApp);
  const deadline = Date.now() + (soak ? 30 * 60000 : 90000);
  while (Date.now() < deadline) {
    const state = await api.getMonkeyRun(root, runId);
    if (['completed', 'failed', 'uncertain', 'blocked', 'cancelled'].includes(state.status)) return state;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error('Monkey task did not finish.');
};
const ownedProcesses = async (runId) => {
  const owner = Number(await readFile(join(project, 'reports', runId, 'owner'), 'utf8'));
  assert.ok(Number.isSafeInteger(owner) && owner > 1);
  const ps = execFileSync('ps', ['-ax', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' });
  const children = ps.split('\n').flatMap((line) => {
    const row = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    return row ? [{ pid: Number(row[1]), parent: Number(row[2]), command: row[3] }] : [];
  });
  const descendants = new Set([owner]);
  let count;
  do {
    count = descendants.size;
    for (const child of children) if (descendants.has(child.parent)) descendants.add(child.pid);
  } while (count !== descendants.size);
  return children.filter(({ pid }) => pid !== owner && descendants.has(pid));
};
async function verifyPausedTimeout() {
  const limited = cli(
    'run',
    '--profile',
    'smoke',
    '--steps',
    '10000',
    '--runner-timeout',
    '5',
    '--mode',
    'stress',
    '--seed',
    '7',
  );
  console.log('Monkey run', limited.runId, root, 'runner-timeout');
  await waitUntil(limited.runId, (state) => state.status === 'running' && state.steps > 1);
  await api.controlMonkey(root, limited.runId, 'pause');
  const pausedLimit = await waitUntil(limited.runId, ({ status }) => status === 'paused');
  const timedOut = await waitUntil(limited.runId, ({ finishedAt }) => !!finishedAt, 15000);
  assert.equal(timedOut.status, 'failed', JSON.stringify(timedOut));
  assert.equal(timedOut.reason, 'MONKEY_RUNNER_TIMEOUT');
  assert.equal(timedOut.cleanup, 'confirmed');
  assert.equal(timedOut.steps, pausedLimit.steps);
  assert.equal(timedOut.plan.effective.runnerTimeoutSeconds, 5);
  assert.ok(timedOut.finishedAt - timedOut.startedAt >= 5000);
  assert.match(await readFile(timedOut.report, 'utf8'), /MONKEY_RUNNER_TIMEOUT/);
  return timedOut;
}
async function verifyReportPages(runs) {
  const { chromium } = await import('playwright');
  // The center migrates legacy definitions on startup. Set up the current layout
  // explicitly so we check the actual launch configuration, not its legacy copy.
  await api.migrateTests(root, 'apply');
  const indexPath = join(project, 'tests', 'index.json');
  const prior = await readFile(indexPath, 'utf8');
  const index = JSON.parse(prior);
  const noProfiles = JSON.stringify({
    ...index,
    launch: {
      ...index.launch,
      monkeyProfiles: [],
      ...(quickOnly ? { monkeyDefaults: { mockSceneId: 'ui' } } : {}),
    },
  });
  await writeFile(indexPath, noProfiles);
  const center = spawn(process.execPath, [host.entry, 'center', '--project', root], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const finished = once(center, 'exit');
  let browser;
  try {
    const url = String((await once(center.stdout, 'data'))[0]).trim();
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext();
    const centerPage = await context.newPage();
    const pageErrors = [];
    centerPage.on('pageerror', (error) => pageErrors.push(error.message));
    await centerPage.goto(url);
    await centerPage.getByRole('link', { name: 'Monkey 测试' }).click();
    if (quickOnly) {
      const check = centerPage.getByRole('button', { name: '检查环境' });
      await check.click();
      await centerPage.getByText('请登记或传入 webAssets', { exact: false }).waitFor();
      const advanced = centerPage.getByText('高级选项', { exact: true });
      await advanced.click();
      // This synthetic host serves the entire fixture as the static entry.
      await centerPage.locator('#monkey-assets').fill('/');
      await centerPage.getByLabel('忽略 Web test-id（每行一个）').fill('danger-one\ndanger-two');
      await check.click();
      await centerPage.getByText('运行时观察起点', { exact: false }).waitFor();
      assert.equal(await centerPage.locator('#monkey-profile').inputValue(), '@auto');
      assert.equal(await centerPage.locator('#monkey-verify').isVisible(), false);
      await centerPage.locator('#monkey-steps').fill('2');
      const pending = centerPage.waitForResponse(
        (response) => response.url().endsWith('/monkey/quick-run') && response.request().method() === 'POST',
      );
      await centerPage.getByRole('button', { name: '开始探索' }).click();
      const response = await pending;
      assert.deepEqual(response.request().postDataJSON().ignoreTargets, {
        testIds: ['danger-one', 'danger-two'],
      });
      assert.ok(response.ok(), await response.text());
      const { runId } = await response.json();
      const automatic = await waitUntil(runId, (state) => state.status === 'completed');
      assert.equal(automatic.steps, 2);
      assert.ok(automatic.startObservations[1].samples >= 3);
      await expectOpened(automatic.report);
      runs.push({ ...automatic, severity: 'passed' });
      await advanced.click();
    }
    await centerPage.locator('#monkey-profile').selectOption('');
    await centerPage.locator('#monkey-verify').fill('ui/verify');
    await centerPage.locator('#monkey-mocks').fill('ui');
    await centerPage.locator('#monkey-steps').fill('3');
    await centerPage.getByText('高级选项', { exact: true }).click();
    await centerPage.locator('#monkey-runner-timeout').fill('60');
    await centerPage.getByRole('button', { name: '检查环境' }).click();
    await centerPage.getByText('隔离与起点将在启动时验证。').waitFor();
    await centerPage.getByText(/模式 planned.*3 步/).waitFor();
    const dispatched = centerPage.waitForResponse(
      (response) => response.url().endsWith('/monkey/run') && response.request().method() === 'POST',
    );
    await centerPage.getByRole('button', { name: '开始探索' }).click();
    const response = await dispatched;
    assert.ok(response.ok(), await response.text());
    assert.match(response.request().postDataJSON().confirmedPlanHash, /^[a-f0-9]{64}$/);
    const { runId } = await response.json();
    const direct = await waitUntil(runId, (state) => state.status === 'completed');
    assert.equal(direct.steps, 3);
    assert.equal(direct.cleanup, 'confirmed');
    assert.equal(direct.issues, 0);
    assert.equal((await traceOf(direct)).length, direct.steps);
    assert.equal(direct.plan.effective.runnerTimeoutSeconds, 60);
    assert.equal(await readFile(indexPath, 'utf8'), noProfiles);
    console.log('Monkey run', runId, root, 'center-one-shot');
    runs.push({ ...direct, severity: 'passed' });
    await centerPage.locator('#monkey-mode').selectOption('stress');
    await centerPage.locator('#monkey-steps').fill('');
    await centerPage.locator('#monkey-duration').fill('30');
    const liveDispatch = centerPage.waitForResponse(
      (response) => response.url().endsWith('/monkey/run') && response.request().method() === 'POST',
    );
    await centerPage.getByRole('button', { name: '开始探索' }).click();
    const live = await liveDispatch;
    assert.ok(live.ok(), await live.text());
    const { runId: liveId } = await live.json();
    try {
      await centerPage.locator('#monkey-progress').filter({ hasText: 'running' }).waitFor({ timeout: 15000 });
      await centerPage
        .locator('#monkey-exploration-summary')
        .filter({ hasText: /深度探索.*页面 1.*覆盖动作/ })
        .waitFor({ timeout: 10000 });
      await centerPage.locator('#monkey-exploration-modules tr').filter({ hasText: '自动探索' }).waitFor();
      assert.equal((await api.getMonkeyRun(root, liveId)).status, 'running');
      console.log('Monkey run', liveId, root, 'center-live-plan');
    } finally {
      await api.controlMonkey(root, liveId, 'cancel');
      await waitUntil(liveId, ({ status }) => status === 'cancelled');
    }
    for (const { runId, report, status, severity, empty, screenshotIssue, trends } of runs) {
      await centerPage.locator('#monkey-runs').selectOption(runId);
      await centerPage.locator('#monkey-progress').filter({ hasText: status }).waitFor();
      const reportPath = 'monkey-report/' + runId + '/report.html';
      const open = centerPage
        .getByRole('link', { name: '打开 HTML 报告' })
        .and(centerPage.locator('[href="' + reportPath + '"]'));
      const pending = context.waitForEvent('page');
      await open.click();
      const page = await pending;
      await page.getByRole('heading', { name: 'Monkey 探索', level: 1 }).waitFor();
      assert.equal(page.url(), url + reportPath);
      assert.equal(await (await page.request.get(page.url())).text(), await readFile(report, 'utf8'));
      assert.match(await page.locator('header').innerText(), new RegExp(status));
      if (!empty && !screenshotIssue && status === 'completed') {
        await page.getByRole('heading', { name: '运行时探索计划', exact: true }).waitFor();
        await page.getByText('本轮已发现范围内的动作覆盖率', { exact: false }).waitFor();
        await page.getByRole('columnheader', { name: '未完成原因' }).waitFor();
      }
      if (trends?.length) {
        await page.getByText('运行配置与诊断数据', { exact: true }).click();
        const details = page.getByText('状态、网络和内存采样', { exact: false });
        await details.click();
        const rows = details.locator('..').locator('tbody tr');
        assert.equal(await rows.count(), Math.min(trends.length, 24));
      }
      if (empty) {
        assert.equal(await page.getByRole('search').count(), 0);
      } else {
        const search = page.getByRole('searchbox', { name: '搜索用例' });
        await search.fill('no such synthetic case 000');
        await page.getByText('没有匹配的用例', { exact: false }).waitFor();
        await page.getByRole('button', { name: '清除筛选' }).click();
        await page.getByLabel('用例状态').selectOption(severity);
        await page.getByLabel('耗时筛选').selectOption('0');
        await page.getByLabel('排序').selectOption('failed');
        await page.getByRole('navigation', { name: '用例导航' }).getByRole('button').first().click();
        const linked = await page.getByRole('link', { name: '逐例 HTML' }).first().getAttribute('href');
        assert.ok(linked?.endsWith('/1.html'), linked);
        const linkedUrl = new URL(linked, page.url());
        assert.ok(linkedUrl.href.startsWith(url + 'monkey-report/' + runId + '/attempts/'));
        const detail = await page.request.get(linkedUrl.href);
        assert.equal(detail.status(), 200);
        assert.equal(await detail.text(), await readFile(join(project, 'reports', runId, linked), 'utf8'));
        if (screenshotIssue) {
          await page.getByRole('link', { name: screenshotIssue, exact: true }).click();
          await page.getByRole('heading', { name: '异常现场' }).waitFor();
          const screenshot = page.getByRole('img', { name: '异常现场截图' });
          await screenshot.waitFor();
          assert.equal(
            await screenshot.evaluate(async (image) => {
              await image.decode();
              return image.naturalWidth > 0;
            }),
            true,
          );
        }
      }
      await page.close();
    }
    assert.deepEqual(pageErrors, []);
  } finally {
    await browser?.close();
    center.kill('SIGTERM');
    await finished;
    await writeFile(indexPath, prior);
  }
}
try {
  const preflight = await api.preflightMonkey(root, { profileId: 'smoke' });
  assert.equal(preflight.profile.runtime, 'web');
  assert.equal(preflight.environment.browser, 'chromium');
  assert.equal(preflight.environment.localServer, 'existing_required');
  if (ignoredOnly) {
    browserApp = 'ignore-targets';
    const launchFile = join(project, 'suites.json');
    const current = JSON.parse(await readFile(launchFile, 'utf8'));
    const monkeyProfiles = current.monkeyProfiles.map((profile) => ({
      ...profile,
      ignoreTargets: { testIds: ['inline'] },
      webAssets: ['/', '/embedded'],
    }));
    current.monkeyIgnoreTargets = { testIds: ['skip'] };
    delete current.monkeyProfiles;
    await writeFile(launchFile, JSON.stringify(current));
    await writeFile(join(project, 'monkey.json'), JSON.stringify({ monkeyProfiles }));
    await writeFile(
      join(project, 'monkey-ignore.json'),
      JSON.stringify({ testIds: ['wrapper', 'frame-skip'] }),
    );
    const request = { profileId: 'smoke', ignoreTargets: { testIds: ['dynamic', 'MIXED-CASE'] } };
    const planned = await api.planQuickMonkey(root, request);
    assert.deepEqual(planned.ignoreTargets.testIds, [
      'skip',
      'wrapper',
      'frame-skip',
      'inline',
      'dynamic',
      'MIXED-CASE',
    ]);
    const state = await run({ ...request, mode: 'smart', maxSteps: 20, seed: 7 });
    assert.equal(state.status, 'completed', JSON.stringify(state));
    assert.equal(state.issues, 0);
    assert.equal(state.plan.effective.ignoredTargetCount, 6);
    const trace = (await readFile(join(project, 'reports', state.runId, 'trace.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map(JSON.parse)
      .filter(({ status }) => status !== 'dispatched');
    assert.ok(
      trace.some(({ action, status }) => action.stable?.testId === 'mixed-case' && status === 'executed'),
    );
    assert.ok(
      trace.some(
        ({ action, code }) => action.stable?.testId === 'skip-extra' && code === 'MONKEY_TARGET_IGNORED',
      ),
    );
    assert.ok(trace.every(({ action }) => ['mixed-case', 'skip-extra'].includes(action.stable?.testId)));
    const beforeSetup = await run({ ...request, setup: { sceneId: 'ui', actionId: 'protected-setup' } });
    assert.equal(beforeSetup.steps, 0);
    assert.match(beforeSetup.status, /^(failed|blocked)$/);
    assert.match(await readFile(beforeSetup.report, 'utf8'), /MONKEY_TARGET_IGNORED/);
    console.log(
      'Protected Web targets were excluded, blocked in setup by role, and blocked when marked during input.',
    );
  } else if (quickOnly) {
    const launchFile = join(project, 'suites.json');
    const current = JSON.parse(await readFile(launchFile, 'utf8'));
    const launch = JSON.stringify({
      ...current,
      monkeyProfiles: [],
      monkeyDefaults: { mockSceneId: 'ui', webAssets: ['/'] },
    });
    await writeFile(launchFile, launch);
    const before = await readFile(join(project, 'scenes', 'index.json'), 'utf8');
    const plan = cli('plan', '--steps', '2', '--seed', '0');
    assert.equal(plan.runtime, 'web');
    assert.equal(plan.start, 'observe');
    assert.equal(plan.mockSceneId, 'ui');
    assert.equal(plan.limits.maxSteps, 2);
    await assert.rejects(
      api.quickRunMonkey({ ...host, confirmedPlanHash: plan.definitionHash }, { maxSteps: 2, seed: 1 }),
      { code: 'EDIT_CONFLICT' },
    );
    assert.deepEqual((await api.listMonkeyRuns(root)).runs, []);
    const request = join(root, 'quick.json');
    await writeFile(request, JSON.stringify(opener ? {} : { openReport: false }));
    browserApp = 'quick';
    const launched = cli('quick', '--steps', '2', '--seed', '0', '--file', request);
    const passed = await waitUntil(launched.runId, ({ finishedAt }) => finishedAt);
    assert.equal(passed.status, 'completed', JSON.stringify(passed));
    await expectOpened(passed.report);
    assert.equal(passed.steps, 2);
    assert.equal(passed.seed, 0);
    assert.ok(passed.startObservations[1].samples >= 3);
    assert.equal(passed.analysis.findings.length, 0);
    assert.equal(passed.analysis.coverage.states, passed.states);
    assert.equal((await traceOf(passed)).length, 2);
    assert.equal(await readFile(launchFile, 'utf8'), launch);
    assert.equal(await readFile(join(project, 'scenes', 'index.json'), 'utf8'), before);

    browserApp = 'blocked';
    const blocked = await api.quickRunMonkey(host, { maxSteps: 2, openReport: Boolean(opener) });
    const failure = await waitUntil(blocked.runId, ({ finishedAt }) => finishedAt);
    assert.equal(failure.status, 'failed', JSON.stringify(failure));
    await expectOpened(failure.report);
    assert.ok(failure.analysis.findings.some(({ kind }) => kind === 'MISSING_MOCK'));
    assert.ok(routes.every((path) => path === '/'));

    browserApp = 'entry-busy';
    const idle = await api.quickRunMonkey(host, { maxSteps: 2, openReport: Boolean(opener) });
    const empty = await waitUntil(idle.runId, ({ finishedAt }) => finishedAt, 25000);
    assert.equal(empty.reason, 'MONKEY_START_UNVERIFIED', JSON.stringify(empty));
    assert.equal(empty.steps, 0);
    assert.equal(empty.cleanup, 'confirmed');
    await expectOpened(empty.report);

    browserApp = 'issue';
    const original = await api.quickRunMonkey(host, { maxSteps: 2, openReport: false });
    const issueRun = await waitUntil(original.runId, ({ finishedAt }) => finishedAt);
    const [issue] = (await api.monkeyEvidence(root, issueRun.runId, 'issues')).issues;
    assert.equal(issue.kind, 'WEB_PAGE_ERROR', JSON.stringify(issueRun));
    const replay = await run({}, { sourceRunId: issueRun.runId, issueId: issue.id });
    assert.equal(replay.replay, 'reproduced', JSON.stringify(replay));
    assert.equal(replay.startObservations[1].fingerprint, issueRun.startObservations[1].fingerprint);
    browserApp = 'quick';
    const changed = await run({}, { sourceRunId: issueRun.runId, issueId: issue.id });
    assert.equal(changed.reason, 'MONKEY_START_CHANGED', JSON.stringify(changed));
    assert.equal(changed.steps, 0);
    assert.equal(changed.cleanup, 'confirmed');

    browserApp = 'soak';
    if (reportUI)
      await verifyReportPages([
        { ...passed, severity: 'passed' },
        { ...failure, severity: 'failed' },
        { ...empty, severity: 'failed' },
      ]);
    console.log('One-Prompt Web reports:', passed.report, failure.report, empty.report);
  } else if (headed) {
    const cache = join(root, 'unprepared-browser');
    const missingBrowser = JSON.parse(
      execFileSync(
        process.execPath,
        [host.entry, 'monkey', 'preflight', '--project', root, '--profile', 'smoke'],
        { env: { ...process.env, PILOT_BROWSER_STORAGE: cache }, encoding: 'utf8' },
      ),
    );
    assert.equal(missingBrowser.environment.prepared, false);
    assert.equal(missingBrowser.environment.preparationRequired, true);
    await assert.rejects(lstat(cache), { code: 'ENOENT' });
    await assert.rejects(api.preflightMonkey(root, { profileId: 'smoke', webCycleVisibility: true }), {
      code: 'HEADED_REQUIRED',
    });
    browserApp = 'visibility';
    const oneOff = join(root, 'monkey-once.json');
    await writeFile(
      oneOff,
      JSON.stringify({
        verify,
        mockSceneIds: ['ui', 'batch-error'],
        webAssets: ['/'],
        evidence: { trace: true },
      }),
    );
    const requested = cli(
      'run',
      '--runtime',
      'web',
      '--file',
      oneOff,
      '--mock-scene',
      'ui',
      '--headed',
      '--page-visibility',
      '--steps',
      '5',
      '--seed',
      '77',
    );
    console.log('Monkey run', requested.runId, root, 'headed-one-off');
    const state = await waitUntil(requested.runId, (value) => !!value.finishedAt, 60000);
    assert.equal(state.status, 'completed', JSON.stringify(state));
    assert.equal(state.cleanup, 'confirmed');
    assert.ok(state.steps >= 2 && state.steps <= 5);
    assert.equal(state.seed, 77);
    assert.equal(state.plan.mockSceneId, 'ui');
    assert.equal(state.segments, undefined);
    assert.equal(state.issues, 0);
    assert.equal(state.plan.effective.evidence.trace, true);
    await verifyVisibilityTrace(state);
    assert.ok(routes.includes('/'), 'The isolated fixture entry was not loaded');
    const loaded = routes.length;
    assert.match(await readFile(state.report, 'utf8'), /Flutter Pilot · Monkey 探索/);
    browserApp = 'visibility-egress';
    const isolated = await run({
      profileId: 'smoke',
      headless: false,
      webCycleVisibility: true,
      deferTargets: { testIds: ['visibility-observed'] },
      maxSteps: 100,
      seed: 77,
    });
    assert.equal(isolated.status, 'failed', JSON.stringify(isolated));
    assert.equal(isolated.cleanup, 'confirmed');
    assert.equal(isolated.reason, 'MISSING_MOCK');
    const markerStep = await verifyVisibilityTrace(isolated, true);
    assert.equal(cli('status', '--run-id', isolated.runId).report, isolated.report);
    assert.ok(routes.length > loaded, 'Negative control did not load a fresh fixture');
    const findings = (await api.monkeyEvidence(root, isolated.runId, 'issues')).issues;
    const page = cli('issues', '--run-id', isolated.runId, '--limit', '1', '--offset', '0');
    assert.equal(page.total, findings.length);
    assert.deepEqual(page.issues, findings.slice(0, 1));
    assert.ok(
      findings.some(
        ({ kind, severity, firstStep }) =>
          kind === 'MISSING_MOCK' && severity === 'environment' && firstStep === markerStep,
      ),
      JSON.stringify(findings),
    );
    assert.match(await readFile(isolated.report, 'utf8'), /MISSING_MOCK/);
    assert.ok(
      routes.every((route) => route === '/'),
      JSON.stringify(routes),
    );
    assert.deepEqual(upgrades, []);
    if (reportUI) {
      browserApp = 'soak';
      const timedOut = await verifyPausedTimeout();
      await verifyReportPages([
        { ...state, severity: 'passed' },
        // The absolute deadline fails the Monkey run and cancels the active child case.
        { ...timedOut, severity: 'cancelled' },
        { ...isolated, severity: 'failed', screenshotIssue: 'MISSING_MOCK' },
      ]);
    }
  } else if (ownedServer) {
    browserApp = 'owned-server';
    const reservation = createServer();
    const ownedPort = await listen(reservation);
    await closeServer(reservation);
    const url = 'http://127.0.0.1:' + ownedPort + '/';
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ name: 'monkey-owned-server', scripts: { 'test:serve': 'node fixture-server.cjs' } }),
    );
    await writeFile(
      join(root, 'fixture-server.cjs'),
      `const fs = require('node:fs');
      require('node:http').createServer((request, response) => {
        const redirect = fs.existsSync('redirect-ready');
        fs.appendFileSync('served.jsonl', JSON.stringify({pid: process.pid, method: request.method, url: request.url, redirect}) + '\\n');
        if (redirect) return response.writeHead(302, {location: 'http://127.0.0.1:${port}/owned-readiness-canary'}).end();
        response.setHeader('content-type', 'text/html');
        response.end('<button data-testid="submit">Fixture on the owned server</button>');
      }).listen(${ownedPort}, '127.0.0.1');`,
    );
    await writeFile(
      join(project, 'launch.json'),
      JSON.stringify({
        version: 1,
        profiles: [
          {
            id: 'fixture',
            name: 'Owned synthetic server',
            type: 'web',
            root: '.',
            packageManager: 'npm',
            script: 'test:serve',
            url,
            readyTimeoutMs: 10000,
          },
        ],
      }),
    );
    const configPath = join(project, 'suites.json');
    const config = JSON.parse(await readFile(configPath, 'utf8'));
    await writeFile(configPath, JSON.stringify({ ...config, webUrl: url, webProfile: 'fixture' }));
    const options = { profileId: 'smoke', maxSteps: 5, seed: 77 };
    assert.equal((await api.preflightMonkey(root, options)).environment.localServer, 'configured_launch');
    const owned = await run(options);
    assert.equal(owned.status, 'completed', JSON.stringify(owned));
    assert.equal(owned.steps, 5);
    assert.equal(owned.cleanup, 'confirmed');
    assert.equal(owned.issues, 0);
    const interactions = await traceOf(owned);
    assert.equal(interactions.length, owned.steps);
    assert.ok(interactions.some(({ action }) => action.tool === 'tap' && action.stable?.testId === 'submit'));
    const assertServerStopped = async (redirect) => {
      const served = (await readFile(join(root, 'served.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map(JSON.parse)
        .filter((receipt) => receipt.redirect === redirect);
      assert.ok(
        served.some(({ method, url }) => method === 'GET' && url === '/'),
        JSON.stringify(served),
      );
      for (const pid of new Set(served.map((receipt) => receipt.pid))) {
        assert.ok(Number.isSafeInteger(pid) && pid > 1);
        assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'Fixture server process was not reaped');
      }
      await assert.rejects(
        fetch(url, { signal: AbortSignal.timeout(2000), redirect: 'error' }),
        (error) => error.cause?.code === 'ECONNREFUSED',
      );
      assert.deepEqual(routes, [], 'The other local fixture must not be reached, including during readiness');
    };
    assert.match(await readFile(owned.report, 'utf8'), /Flutter Pilot · Monkey 探索/);
    await assertServerStopped(false);
    browserApp = 'owned-server-redirect';
    await writeFile(join(root, 'redirect-ready'), '302');
    const redirected = await run(options);
    await assertServerStopped(true);
    assert.equal(redirected.steps, 0, JSON.stringify(redirected));
    assert.equal(redirected.status, 'failed', JSON.stringify(redirected));
    assert.equal(redirected.reason, 'WEB_REDIRECT_UNSUPPORTED', JSON.stringify(redirected));
    assert.equal(redirected.cleanup, 'confirmed');
    assert.match(await readFile(redirected.report, 'utf8'), /WEB_REDIRECT_UNSUPPORTED/);
  } else if (businessOnly) {
    browserApp = 'business';
    for (const mode of ['random', 'smart', 'scenario', 'stress', 'hybrid', 'planned']) {
      const explored = await run({
        profileId: 'smoke',
        mode,
        maxSteps: mode === 'smart' ? 120 : 24,
        seed: 7,
        setup: { sceneId: 'ui', actionId: 'sign-in' },
        ...(mode === 'planned'
          ? {
              planning: {
                scanPercent: 0,
                focus: [
                  {
                    name: '详情',
                    entry: {
                      action: { sceneId: 'ui', actionId: 'open-details' },
                      verify: { sceneId: 'ui', actionId: 'verify-details' },
                    },
                    weight: 3,
                  },
                ],
              },
            }
          : {}),
      });
      assert.ok(
        explored.status === 'completed' ||
          (explored.status === 'blocked' &&
            ['NO_REACHABLE_FRONTIER', 'LOOP_ESCAPE_EXHAUSTED'].includes(explored.reason)),
        JSON.stringify(explored),
      );
      assert.equal(explored.cleanup, 'confirmed');
      assert.equal(explored.explorationPlan.end, explored.reason);
      if (mode === 'planned') {
        const journal = await traceOf(explored);
        const focus = journal.filter(({ action }) => action.tool === 'scene_focus');
        assert.equal(focus.length, 1);
        assert.equal(focus[0].status, 'executed');
        assert.equal(focus[0].action.reproducible, false);
        assert(explored.explorationPlan.events.some(({ kind }) => kind === 'focus:entered'));
        assert(
          explored.explorationPlan.modules.some(
            ({ name, pages, covered }) => name === '详情' && pages && covered,
          ),
        );
      }
      if (mode === 'smart') {
        const rows = (await api.monkeyReportResource(root, explored.runId, 'trace.jsonl')).data
          .toString()
          .trim()
          .split('\n')
          .map(JSON.parse)
          .filter(({ status }) => status === 'executed');
        for (const marker of [
          'logout',
          'sign-in',
          'confirm-delete',
          'delete-observed',
          'repeat-observed',
          'temporary-observed',
        ])
          assert.ok(
            rows.some(({ action }) => action.stable?.testId === marker),
            'Missing UI receipt: ' + marker,
          );
        assert.ok(explored.states >= 5, JSON.stringify(explored));
        assert.ok(
          new Set(rows.filter(({ action }) => !action.stable).map(({ action }) => action.identity)).size >= 2,
        );
        assert.ok(
          rows.every(
            ({ action }) => !['occluded', 'disabled', 'occlusion-failed'].includes(action.stable?.testId),
          ),
        );
      }
    }
    browserApp = 'viewport';
    const responsive = await run({
      profileId: 'smoke',
      mode: 'stress',
      webRotateViewport: true,
      webLocale: 'fr-CA',
      seed: 9,
      maxSteps: 80,
    });
    assert.equal(responsive.status, 'completed', JSON.stringify(responsive));
    const journal = (await api.monkeyReportResource(root, responsive.runId, 'trace.jsonl')).data
      .toString()
      .trim()
      .split('\n')
      .map(JSON.parse)
      .filter(({ status }) => status === 'executed');
    assert.ok(
      journal.some(
        ({ action }) => action.tool === 'rotate_viewport' && action.viewport.width > action.viewport.height,
      ),
    );
    assert.ok(
      journal.some(
        ({ action }) => action.tool === 'rotate_viewport' && action.viewport.width < action.viewport.height,
      ),
    );
    assert.ok(journal.some(({ action }) => action.stable?.testId === 'viewport-observed'));
  } else if (heapOnly) {
    browserApp = 'heap';
    const state = await run({ profileId: 'smoke', durationSeconds: 65, seed: 7 });
    assert.equal(state.status, 'completed');
    assert.equal(state.cleanup, 'confirmed');
    assert.ok(state.trends.filter(({ heapBytes }) => heapBytes > 0).length >= 6);
    assert.match(await readFile(state.report, 'utf8'), /SUSPECTED_HEAP_GROWTH/);
  } else if (networkOnly) {
    browserApp = 'ws-abnormal';
    const ws = await run({ profileId: 'smoke', durationSeconds: 3, mockSceneId: 'ws-fixture' });
    assert.equal(ws.status, 'completed', JSON.stringify(ws));
    assert.equal(ws.cleanup, 'confirmed');
    const abnormal = (await api.monkeyEvidence(root, ws.runId, 'issues')).issues;
    assert.ok(
      abnormal.some(
        (issue) => issue.kind === 'WEB_WS_ABNORMAL_CLOSE' && issue.summary === 'WebSocket close 4001',
      ),
      JSON.stringify(abnormal),
    );
    assert.doesNotMatch(await readFile(ws.report, 'utf8'), /synthetic marker/);
    const wsReceipts = await readFile(join(project, 'reports', ws.runId, 'network.jsonl'), 'utf8');
    assert.match(wsReceipts, /"domain":"ws".*"outcome":"dropped".*"rule":/);
    browserApp = 'redirect-block';
    const redirect = await run({ profileId: 'smoke', durationSeconds: 3, webAssets: ['/', '/redirect'] });
    assert.ok(
      (await api.monkeyEvidence(root, redirect.runId, 'issues')).issues.some(
        (issue) => issue.kind === 'WEB_REDIRECT_UNSUPPORTED' && issue.severity === 'environment',
      ),
    );
    assert.match(await readFile(redirect.report, 'utf8'), /WEB_REDIRECT_UNSUPPORTED/);
    assert.equal(redirect.cleanup, 'confirmed');
    assert.ok(!routes.includes('upstream:/redirect-canary'));
    browserApp = 'redirect-loop';
    const loop = await run({
      profileId: 'smoke',
      durationSeconds: 4,
      webAssets: ['/', '/nav-a', '/nav-b'],
      detectors: { blankMs: 5000 },
    });
    assert.ok(
      (await api.monkeyEvidence(root, loop.runId, 'issues')).issues.some(
        (issue) => issue.kind === 'SUSPECTED_NAVIGATION_LOOP',
      ),
      JSON.stringify(loop),
    );
    assert.match(await readFile(loop.report, 'utf8'), /SUSPECTED_NAVIGATION_LOOP/);
    assert.equal(loop.cleanup, 'confirmed');
    assert.deepEqual(upgrades, []);
  } else if (soak) {
    browserApp = 'soak';
    const state = await run({ profileId: 'smoke', mode: 'stress', maxSteps: 10000, seed: 77 });
    assert.equal(state.steps, 10000);
    console.log(
      'Monkey soak evidence:',
      JSON.stringify(await verifySoakDirectory(join(project, 'reports', state.runId))),
    );
    assert.equal(state.status, 'completed');
    assert.equal(state.cleanup, 'confirmed');
  } else {
    if (roleOnly) {
      browserApp = 'role-ambiguous';
      const ambiguous = await run({ profileId: 'smoke', maxSteps: 3, seed: 77 });
      const trace = (await api.monkeyReportResource(root, ambiguous.runId, 'trace.jsonl')).data.toString();
      assert.doesNotMatch(trace, /"role":"button"/);
      assert.match(trace, /"status":"executed"/);
      browserApp = 'role-issue';
    }
    const original = await run({ profileId: 'smoke', maxSteps: 8, seed: 77 });
    assert.equal(original.status, 'completed', JSON.stringify(original));
    assert.equal(original.cleanup, 'confirmed');
    const { issues } = await api.monkeyEvidence(root, original.runId, 'issues');
    const issue = issues.find((item) => item.kind === 'WEB_PAGE_ERROR');
    assert.ok(issue, JSON.stringify(issues));
    assert.ok(issue.screenshot);
    assert.ok((await readFile(original.report, 'utf8')).includes('用例导航'));
    const trace = await readFile(
      join(root, '.flutter-pilot', 'reports', original.runId, 'trace.jsonl'),
      'utf8',
    );
    assert.doesNotMatch(trace, /fixture-private-error|web:[a-f0-9-]+:/);
    assert.match(trace, /"status":"executed"/);
    const replay = await run({}, { sourceRunId: original.runId, issueId: issue.id });
    assert.equal(replay.replay, 'reproduced', JSON.stringify(replay));
    const minimized = await run({}, { sourceRunId: original.runId, issueId: issue.id, minimize: true });
    assert.equal(minimized.replay, 'reproduced', JSON.stringify(minimized));
    const draft = await api.exportMonkeyCase(root, original.runId, issue.id);
    assert.equal(draft.ready, true, JSON.stringify(draft));
    assert.ok(
      routes.every((path) => path === '/'),
      routes.join(', '),
    );
    const { scene, test, testVersion } = JSON.parse(await readFile(draft.file, 'utf8'));
    if (roleOnly)
      assert.deepEqual(Object.values(scene.targets), [
        { source: 'web', role: 'button', name: 'Fixture critical action' },
      ]);
    await scenes.importPackage({ version: 2, scenes: [scene] }, false);
    await writeFile(join(project, 'tests.json'), JSON.stringify({ version: testVersion, tests: [test] }));
    const verifyRegression = () =>
      api.runDebugSuite({
        workspace: root,
        resources: resolve('resources'),
        testId: test.id,
        reportDir: join(root, 'regression'),
        signal: AbortSignal.timeout(90000),
      });
    assert.equal((await verifyRegression()).cases[0].run?.failure?.code, 'ASSERTION_RUNTIME_ERROR');
    browserApp = roleOnly ? 'role-fixed' : 'fixed';
    assert.equal((await verifyRegression()).status, 'passed');
    routes.length = 0;
    if (!replayOnly && !roleOnly) {
      browserApp = 'soak';
      const { runId: detached } = JSON.parse(
        execFileSync(
          process.execPath,
          [
            host.entry,
            'monkey',
            'run',
            '--project',
            root,
            '--profile',
            'smoke',
            '--duration',
            '30',
            '--mode',
            'stress',
            '--seed',
            '7',
          ],
          { encoding: 'utf8', timeout: 10000 },
        ),
      );
      await waitUntil(detached, (state) => state.status === 'running' && state.steps > 1);
      const conflicting = await run({ profileId: 'smoke', maxSteps: 1 });
      assert.equal(conflicting.reason, 'DEVICE_BUSY', JSON.stringify(conflicting));
      await api.controlMonkey(root, detached, 'pause');
      const paused = await waitUntil(detached, ({ status }) => status === 'paused');
      await api.controlMonkey(root, detached, 'resume');
      await waitUntil(detached, (state) => state.status === 'running' && state.steps > paused.steps);
      await api.controlMonkey(root, detached, 'cancel');
      const cancelled = await waitUntil(detached, ({ status }) => status === 'cancelled');
      assert.equal(cancelled.cleanup, 'confirmed');
      assert.match(await readFile(cancelled.report, 'utf8'), /CANCELLED/);
      const timedOut = await verifyPausedTimeout();
      // Kill only renderers owned by this disposable runner (not the browser or any user's context).
      const crash = await api.startMonkey(host, {
        profileId: 'smoke',
        maxSteps: 80,
        seed: 7,
        mode: 'stress',
        crashRestarts: 1,
      });
      await waitUntil(crash.runId, (state) => state.status === 'running' && state.steps > 1);
      await api.controlMonkey(root, crash.runId, 'pause');
      await waitUntil(crash.runId, (state) => state.status === 'paused');
      const renderers = (await ownedProcesses(crash.runId)).filter(({ command }) =>
        /--type=renderer(?:\s|$)/.test(command),
      );
      assert.ok(renderers.length > 0, 'No disposable Chromium renderers found.');
      for (const { pid } of renderers) process.kill(pid, 'SIGKILL');
      await api.controlMonkey(root, crash.runId, 'resume');
      const restarted = await waitUntil(
        crash.runId,
        ({ status }) => ['completed', 'failed', 'uncertain', 'cancelled', 'blocked'].includes(status),
        90000,
      );
      assert.equal(restarted.status, 'completed', JSON.stringify(restarted));
      assert.equal(restarted.steps, 80);
      assert.equal(restarted.cleanup, 'confirmed');
      assert.equal(restarted.segments[1].restartAfterCrash, true);
      const crashHTML = await readFile(restarted.report, 'utf8');
      assert.match(crashHTML, /WEB_PAGE_CRASH/);
      assert.match(crashHTML, /已确认崩溃后的新段/);
      console.log('Chromium renderer restart', crash.runId, root);

      browserApp = 'start-block';
      const noActions = await run({ profileId: 'smoke', maxSteps: 3 });
      assert.equal(noActions.steps, 0, JSON.stringify(noActions));
      assert.equal(noActions.reason, 'MISSING_MOCK');
      const startReport = await readFile(noActions.report, 'utf8');
      assert.match(startReport, /Flutter Pilot · Monkey 探索/);
      assert.match(startReport, /MISSING_MOCK/);
      browserApp = 'blocked';
      const denied = await run({ profileId: 'smoke', maxSteps: 3 });
      const problems = await api.monkeyEvidence(root, denied.runId, 'issues');
      assert.ok(
        problems.issues.some((item) => item.kind === 'MISSING_MOCK'),
        JSON.stringify({ denied, problems }),
      );
      browserApp = 'popup';
      await run({ profileId: 'smoke', maxSteps: 4 });
      browserApp = 'external';
      const external = await run({ profileId: 'smoke', maxSteps: 3 });
      assert.ok(
        (await api.monkeyEvidence(root, external.runId, 'issues')).issues.some(
          (item) => item.kind === 'EXTERNAL_NAVIGATION',
        ),
      );
      browserApp = 'deferred-external';
      const deferred = await run({ profileId: 'smoke', mode: 'random', maxSteps: 60 });
      const externalTrace = await traceOf(deferred);
      assert(externalTrace.slice(0, -1).some(({ action }) => action.stable?.testId === 'submit'));
      assert.equal(externalTrace.filter(({ action }) => action.stable?.testId === 'external-link').length, 1);
      assert.equal(externalTrace.at(-1).action.stable?.testId, 'external-link');
      assert.equal(deferred.explorationPlan.phase, 'external');
      assert(!routes.includes('upstream:/deferred-canary'));
      browserApp = 'ws-match';
      const socket = await run({ profileId: 'smoke', maxSteps: 8, mockSceneId: 'ws-fixture' });
      assert.equal(socket.status, 'completed', JSON.stringify(socket));
      const wsReceipts = await readFile(join(project, 'reports', socket.runId, 'network.jsonl'), 'utf8');
      assert.match(wsReceipts, /"domain":"ws".*"outcome":"dropped".*"rule":/);
      browserApp = 'ws-block';
      const deniedWs = await run({ profileId: 'smoke', maxSteps: 6 });
      assert.ok(
        (await api.monkeyEvidence(root, deniedWs.runId, 'issues')).issues.some(
          (item) => item.kind === 'MISSING_WS_MOCK',
        ),
      );
      browserApp = 'loop';
      const loop = await run({ profileId: 'smoke', maxSteps: 8 });
      assert.ok(
        (await api.monkeyEvidence(root, loop.runId, 'issues')).issues.some(
          (item) => item.kind === 'SUSPECTED_REQUEST_LOOP',
        ),
      );
      const loopReceipts = await readFile(join(project, 'reports', loop.runId, 'network.jsonl'), 'utf8');
      assert.match(loopReceipts, /"domain":"http".*"status":200,"mocked":true,"rule":/);
      assert.doesNotMatch(loopReceipts, /\/repeat/);
      browserApp = 'blank';
      const blank = await run({ profileId: 'smoke', durationSeconds: 3, detectors: { blankMs: 600 } });
      assert.ok(
        (await api.monkeyEvidence(root, blank.runId, 'issues')).issues.some(
          (item) => item.kind === 'SUSPECTED_BLANK',
        ),
      );
      const blankIssue = (await api.monkeyEvidence(root, blank.runId, 'issues')).issues.find(
        ({ kind }) => kind === 'SUSPECTED_BLANK',
      );
      assert.match(await readFile(blank.report, 'utf8'), /SUSPECTED_BLANK/);
      const blankReplay = await run({}, { sourceRunId: blank.runId, issueId: blankIssue.id });
      assert.equal(blankReplay.replay, 'reproduced', JSON.stringify(blankReplay));
      const visual = await api.exportMonkeyCase(root, blank.runId, blankIssue.id);
      assert.equal(visual.ready, true, JSON.stringify(visual));
      assert.equal(visual.assertion, 'noVisualStall');
      const visualDraft = JSON.parse(await readFile(visual.file, 'utf8'));
      await scenes.importPackage({ version: 2, scenes: [visualDraft.scene] }, false);
      await writeFile(join(project, 'tests.json'), JSON.stringify({ version: 3, tests: [visualDraft.test] }));
      const verifyVisual = () =>
        api.runDebugSuite({
          workspace: root,
          resources: resolve('resources'),
          testId: visualDraft.test.id,
          reportDir: join(root, 'visual-regression'),
          signal: AbortSignal.timeout(30000),
        });
      const broken = await verifyVisual();
      assert.equal(broken.cases[0].run?.failure?.code, 'ASSERTION_VISUAL_STALL', JSON.stringify(broken));
      browserApp = 'fixed';
      const fixedVisual = await verifyVisual();
      assert.equal(fixedVisual.status, 'passed', JSON.stringify(fixedVisual));
      assert.match(
        await readFile(join(root, 'visual-regression', broken.id, 'report.html'), 'utf8'),
        /持续至少/,
      );
      browserApp = 'loading';
      const loading = await run({ profileId: 'smoke', durationSeconds: 3, detectors: { loadingMs: 600 } });
      assert.ok(
        (await api.monkeyEvidence(root, loading.runId, 'issues')).issues.some(
          (item) => item.kind === 'SUSPECTED_LOADING',
        ),
      );
      assert.ok(
        routes.every((path) => path === '/'),
        routes.join(', '),
      );
      browserApp = 'history';
      const history = await run({ profileId: 'smoke', maxSteps: 3, seed: 7 });
      assert.equal(history.status, 'completed', JSON.stringify(history));
      const historyGraph = await api.monkeyEvidence(root, history.runId, 'graph');
      assert.ok(historyGraph.nodes.every(({ page }) => /^[a-f0-9]{24}$/.test(page)));
      assert.equal(new Set(historyGraph.nodes.map(({ page }) => page)).size, 2);
      assert.deepEqual(
        (await traceOf(history)).map(({ action }) => action.tool),
        ['tap', 'back', 'tap'],
      );
      browserApp = 'controls';
      const controls = await run({ profileId: 'smoke', maxSteps: 60, seed: 77 });
      assert.ok(
        controls.status === 'completed' ||
          (controls.status === 'blocked' && controls.reason === 'NO_REACHABLE_FRONTIER'),
        JSON.stringify(controls),
      );
      const executed = (await traceOf(controls)).map(({ action }) => action.tool);
      for (const tool of ['clear_text', 'press_key', 'drag'])
        assert.ok(executed.includes(tool), JSON.stringify(executed));

      browserApp = 'hang';
      const hang = await run({
        profileId: 'smoke',
        maxSteps: 4,
        detectors: { healthMs: 250, healthFailures: 2 },
      });
      assert.equal(hang.reason, 'UI_UNRESPONSIVE', JSON.stringify(hang));
      assert.match(await readFile(hang.report, 'utf8'), /UI_UNRESPONSIVE/);

      browserApp = 'expected-error';
      const expected = await run({ profileId: 'smoke', maxSteps: 1 });
      assert.equal(expected.status, 'completed', JSON.stringify(expected));
      assert.equal(expected.issues, 0, JSON.stringify(expected));
      assert.match(
        await readFile(join(project, 'reports', expected.runId, 'network.jsonl'), 'utf8'),
        /"status":503,"mocked":true/,
      );
      browserApp = 'frame';
      const frame = await run({ profileId: 'smoke', maxSteps: 5, webAssets: ['/', '/embedded'] });
      assert.ok(
        (await api.monkeyEvidence(root, frame.runId, 'issues')).issues.some(
          (item) => item.kind === 'WEB_PAGE_ERROR',
        ),
      );
      const frameTrace = await readFile(join(project, 'reports', frame.runId, 'trace.jsonl'), 'utf8');
      assert.match(frameTrace, /"frame":\{"testId":"order-frame"\}/);
      browserApp = 'multi';
      const multi = await run({
        profileId: 'smoke',
        maxSteps: 4,
        mockSceneIds: ['ui', 'batch-error', 'batch-empty', 'batch-delayed'],
        mockDelayMsByScene: { 'batch-delayed': 450 },
      });
      assert.equal(multi.status, 'completed', JSON.stringify(multi));
      assert.equal(
        multi.steps,
        multi.segments.reduce((sum, segment) => sum + segment.steps, 0),
      );
      assert.equal(multi.cleanup, 'confirmed');
      assert.deepEqual(
        multi.segments.map(({ mockSceneId, status, cleanup }) => [mockSceneId, status, cleanup]),
        [
          ['ui', 'passed', 'browser_confirmed'],
          ['batch-error', 'passed', 'browser_confirmed'],
          ['batch-empty', 'passed', 'browser_confirmed'],
          ['batch-delayed', 'passed', 'browser_confirmed'],
        ],
      );
      for (const segment of multi.segments) {
        assert(segment.steps >= 1 && segment.steps <= 4, JSON.stringify(segment));
        assert.equal(segment.explorationPlan.pages, 1);
        assert.equal(segment.explorationPlan.states, 1);
        assert.equal(
          Object.values(segment.explorationPlan.phases).reduce((sum, phase) => sum + phase.steps, 0),
          segment.steps,
        );
        assert.equal(segment.explorationPlan.events[0].step, 0);
      }
      const html = await readFile(multi.report, 'utf8');
      assert.match(html, /Mock 运行段/);
      assert.match(html, /trace-segment-2\.jsonl/);
      const batchIssues = (await api.monkeyEvidence(root, multi.runId, 'issues')).issues;
      assert.equal(batchIssues.length, 1, JSON.stringify(batchIssues));
      assert.equal(batchIssues[0].segment, 2);
      const segmentTrace = await api.monkeyReportResource(root, multi.runId, 'trace-segment-2.jsonl');
      assert.match(segmentTrace.data.toString(), /"segment":2/);
      const graph = await api.monkeyEvidence(root, multi.runId, 'graph');
      assert.deepEqual(new Set(graph.nodes.map(({ segment }) => segment)), new Set([1, 2, 3, 4]));
      const delayEvidence = await api.monkeyReportResource(root, multi.runId, 'network-segment-4.jsonl');
      assert.ok(
        delayEvidence.data
          .toString()
          .trim()
          .split('\n')
          .map(JSON.parse)
          .some(({ status, mocked, durationMs }) => status === 200 && mocked && durationMs >= 440),
      );
      const second = await run({}, { sourceRunId: multi.runId, issueId: batchIssues[0].id });
      assert.equal(second.replay, 'reproduced', JSON.stringify(second));
      assert.equal(second.plan.mockSceneId, 'batch-error');
      const reduced = await run({}, { sourceRunId: multi.runId, issueId: batchIssues[0].id, minimize: true });
      assert.equal(reduced.replay, 'reproduced', JSON.stringify(reduced));
      assert.equal(reduced.shortestVerifiedSteps, 1);
      const segmentDraft = await api.exportMonkeyCase(root, multi.runId, batchIssues[0].id);
      assert.equal(segmentDraft.ready, true, JSON.stringify(segmentDraft));
      assert.equal(JSON.parse(await readFile(segmentDraft.file, 'utf8')).test.sceneId, 'batch-error');
      const isolated = await run({ profileId: 'smoke', maxSteps: 3, mockSceneIds: ['ws-fixture', 'ui'] });
      assert.equal(isolated.reason, 'MISSING_MOCK');
      assert.equal(isolated.segments[1].status, 'skipped');
      assert.equal(isolated.segments[1].steps, 0);

      browserApp = 'soak';
      if (reportUI) {
        await verifyReportPages([
          { ...expected, severity: 'passed' },
          { ...multi, severity: 'failed', screenshotIssue: 'WEB_PAGE_ERROR' },
          { ...noActions, severity: 'failed' },
          { ...conflicting, empty: true },
          { ...cancelled, severity: 'cancelled' },
          { ...timedOut, severity: 'cancelled' },
        ]);
        console.log('Monkey real Chromium report navigation passed.');
      }

      const disconnected = await api.startMonkey(host, {
        profileId: 'smoke',
        mode: 'stress',
        durationSeconds: 30,
      });
      await waitUntil(disconnected.runId, (state) => state.status === 'running' && state.steps > 1);
      await api.controlMonkey(root, disconnected.runId, 'pause');
      await waitUntil(disconnected.runId, (state) => state.status === 'paused');
      const workers = (await ownedProcesses(disconnected.runId)).filter(({ command }) =>
        /[/]browser-worker\.cjs(?:\s|$)/.test(command),
      );
      assert.equal(workers.length, 1, JSON.stringify(workers));
      process.kill(workers[0].pid, 'SIGTERM');
      const lost = await waitUntil(disconnected.runId, ({ status }) =>
        ['failed', 'uncertain'].includes(status),
      );
      const lostIssues = await api.monkeyEvidence(root, lost.runId, 'issues');
      assert.ok(
        lostIssues.issues.some(
          ({ kind, severity }) => kind === 'WEB_WORKER_DISCONNECTED' && severity === 'environment',
        ),
        JSON.stringify({ lost, lostIssues }),
      );
      assert.match(await readFile(lost.report, 'utf8'), /WEB_WORKER_DISCONNECTED/);
      console.log('Monkey run', lost.runId, root, 'worker-disconnect');
    }
  }
  assert.deepEqual(upgrades, []);
  console.log('Monkey Web passed. Reports:', root);
} finally {
  await closeServer(server);
  await closeServer(upstream);
}
