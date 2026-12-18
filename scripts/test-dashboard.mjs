import { spawn as nodeSpawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createFlutterBatch } from './flutter-test-batch.mjs';
import { legacyFlutterSuite, loadFlutterE2eConfig } from './flutter-e2e-config.mjs';
import { createPilotBatch } from './pilot-test-batch.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const reportRoot = join(root, 'artifacts', 'test-dashboard');
const experimentReportPath = join(
  root,
  'docs',
  'roadmap',
  'long-lifecycle-e2e',
  'flutter-pilot-experiment.json',
);
const port = Number(process.env.PILOT_TEST_DASHBOARD_PORT || 4189);
const host = '127.0.0.1';

async function loadTestingModule(name) {
  const folder = await mkdtemp(join(tmpdir(), 'pilot-dashboard-runtime-'));
  const outfile = join(folder, 'runner.cjs');
  try {
    await build({
      entryPoints: [join(root, 'src/testing', name + '.ts')],
      outfile,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      logLevel: 'silent',
    });
    return createRequire(import.meta.url)(outfile);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export async function discoverTests(packageFile) {
  const pkg = JSON.parse(await readFile(packageFile, 'utf8'));
  return Object.entries(pkg.scripts || {})
    .filter(
      ([name, command]) =>
        /^test(?::|$)/.test(name) && name !== 'test:dashboard' && typeof command === 'string',
    )
    .map(([id, command]) => ({ id, command }));
}

export function redactSecrets(value = '') {
  return String(value)
    .replace(/(authorization\s*[:=]\s*bearer\s+)[^\s,;]+/gi, '$1[已脱敏]')
    .replace(/((?:https?|wss?):\/\/(?:127\.0\.0\.1|localhost):\d+\/)[^\s'"<>]+/gi, '$1[已脱敏]')
    .replace(/(bearer\s+)[A-Za-z0-9._~+\/-]+=*/gi, '$1[已脱敏]')
    .replace(
      /((?:access[_-]?token|refresh[_-]?token|password|passwd|secret|api[_-]?key)\s*[:=]\s*['"]?)[^\s,;'"]+/gi,
      '$1[已脱敏]',
    );
}

export function summarizeFailure(exitCode, signal, stderr, stdout, errorMessage) {
  if (errorMessage) return redactSecrets(errorMessage);
  if (signal) return `测试进程收到信号 ${signal} 后退出。`;
  if (exitCode === 0) return null;
  const text = stderr.trim() || stdout.trim();
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.at(-1) || `测试进程退出码：${exitCode ?? '未知'}`;
}

export function createTestRunner({ tests, reportDir, cwd, spawn = nodeSpawn, now = () => new Date() }) {
  let active = null;

  async function run(testId) {
    if (active) throw new Error('已有测试正在运行，请等待当前测试结束。');
    const test = tests.find(({ id }) => id === testId);
    if (!test) throw new Error('测试项不存在或不在允许列表中。');
    const record = {
      id: randomUUID(),
      testId,
      command: `npm run ${testId}`,
      status: 'running',
      startedAt: now().toISOString(),
      finishedAt: null,
      durationMs: null,
      exitCode: null,
      signal: null,
      failure: null,
      stdout: '',
      stderr: '',
    };
    active = record;
    try {
      const started = Date.now();
      try {
        await new Promise((resolveRun, rejectRun) => {
          const child = spawn('npm', ['run', testId], {
            cwd,
            shell: false,
            env: process.env,
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          child.stdout.setEncoding('utf8');
          child.stderr.setEncoding('utf8');
          child.stdout.on('data', (chunk) => {
            record.stdout = (record.stdout + chunk).slice(-200_000);
          });
          child.stderr.on('data', (chunk) => {
            record.stderr = (record.stderr + chunk).slice(-200_000);
          });
          child.once('error', rejectRun);
          child.once('close', (code, signal) => {
            record.exitCode = code;
            record.signal = signal;
            resolveRun();
          });
        });
        record.status = record.exitCode === 0 ? 'passed' : 'failed';
        record.failure = summarizeFailure(record.exitCode, record.signal, record.stderr, record.stdout);
      } catch (error) {
        record.status = 'failed';
        record.failure = summarizeFailure(
          null,
          null,
          '',
          '',
          error instanceof Error ? error.message : String(error),
        );
      }
      record.stdout = redactSecrets(record.stdout);
      record.stderr = redactSecrets(record.stderr);
      record.failure = record.failure && redactSecrets(record.failure);
      record.finishedAt = now().toISOString();
      record.durationMs = Date.now() - started;
      const safe = { ...record, stdout: record.stdout, stderr: record.stderr };
      await saveReport(reportDir, safe);
      return safe;
    } finally {
      active = null;
    }
  }
  return { run, getActive: () => active && { id: active.id, testId: active.testId, status: active.status } };
}

function escapeHtml(value = '') {
  return String(value).replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  );
}

export async function saveReport(dir, run) {
  await mkdir(dir, { recursive: true });
  const json = join(dir, `${run.id}.json`);
  const temp = `${json}.tmp`;
  try {
    if (run.cases) {
      const caseDir = join(dir, run.id);
      await mkdir(caseDir, { mode: 0o700, recursive: true });
      for (const [index, test] of run.cases.entries()) {
        await writeFile(
          join(caseDir, `${index + 1}.json`),
          JSON.stringify(
            {
              batchId: run.id,
              source: run.source,
              scope: run.scope,
              device: run.device,
              test,
            },
            null,
            2,
          ),
          { mode: 0o600 },
        );
      }
    }
    await writeFile(temp, JSON.stringify(run, null, 2), { mode: 0o600 });
    await writeFile(join(dir, `${run.id}.html`), renderReport(run), { mode: 0o600 });
    await rename(temp, json);
  } finally {
    await rm(temp, { force: true });
  }
}

const { renderReportPage, statusBadge } = await loadTestingModule('debug-report');

// Dashboard runs use their own evidence filenames and may not have a Debug batch.
function dashboardEntry(test, number, suite, folder) {
  const e = test.environment;
  const life = test.lifecycle;
  const failure = [
    test.failure,
    e?.cleanupFailure,
    test.previousFailure && '前序失败：' + test.previousFailure + '（请检查可能的残留状态）',
  ]
    .filter(Boolean)
    .join(' · ');
  const routes = [...new Set((e?.http ?? []).filter((r) => r.path).map((r) => r.method + ' ' + r.path))];
  const info = [
    test.assertionsTotal != null
      ? '断言 ' + (test.assertionsPassed ?? '—') + '/' + test.assertionsTotal
      : typeof test.assertions === 'number'
        ? '断言 ' + test.assertions
        : '',
    test.runId && 'Run ID ' + test.runId,
    test.runnerId && 'Runner ID ' + test.runnerId,
    life &&
      'PID / Binding / 序号 / 页面 State：' +
        [life.pid, life.binding, life.sequence, life.pageState].join(' / '),
    e &&
      'Scene ' +
        e.sceneId +
        ' · HTTP ' +
        (e.http?.length ?? 0) +
        ' ' +
        routes.join(', ') +
        ' · WS ' +
        (e.ws?.length ?? 0),
    (e?.reset ?? test.reset) && '重置 ' + (e?.reset ?? test.reset),
    (e?.cleanup ?? test.cleanup) && '清理 ' + (e?.cleanup ?? test.cleanup),
  ].filter(Boolean);
  const steps = (test.steps ?? [])
    .map(
      (step) =>
        '<li>' +
        [step.path, step.tool, step.status, step.failure].filter(Boolean).map(escapeHtml).join(' · ') +
        '</li>',
    )
    .join('');
  const files = folder
    ? '<nav class="row links"><a href="' +
      folder +
      '.json">逐例 JSON</a>' +
      (e?.screenshot ? '<a href="' + folder + '.png">截图</a>' : '') +
      '</nav>'
    : '';
  return {
    number,
    name: test.name ?? test.testId,
    durationMs: Number.isFinite(test.durationMs) ? test.durationMs : undefined,
    item: {
      testId: test.testId ?? test.id ?? test.name ?? String(number),
      suiteId: suite,
      status: test.status ?? 'uncertain',
      skippedReason: failure || undefined,
    },
    supplementalHtml:
      info.map((value) => '<p class="reason">' + escapeHtml(value) + '</p>').join('') +
      (steps ? '<h3>操作步骤</h3><ol class="timeline">' + steps + '</ol>' : '') +
      files,
  };
}

export function renderReport(run) {
  const flutter = run.source === 'flutter-runner';
  const title = flutter ? 'Flutter Integration Test 报告' : run.cases ? 'Flutter Pilot 批次报告' : '测试报告';
  const cases = (run.cases ?? [run]).map((test, i) =>
    dashboardEntry(
      test,
      i + 1,
      run.testId,
      run.cases && run.id ? encodeURIComponent(run.id) + '/' + (i + 1) : undefined,
    ),
  );
  const counts = ['passed', 'failed', 'error', 'cancelled', 'uncertain', 'skipped']
    .map((status) => statusBadge(status) + ' ' + cases.filter((c) => c.item.status === status).length)
    .join(' · ');
  const session = run.pilot
    ? '<p>Pilot 目标 ' +
      escapeHtml(run.pilot.targetId) +
      ' · VM PID ' +
      escapeHtml(run.pilot.vmPid ?? '—') +
      '</p><p>Scene 快照 SHA-256 ' +
      escapeHtml(run.pilot.sceneDigest) +
      '</p>'
    : '';
  const context = flutter
    ? '<p>' +
      escapeHtml(run.suiteFile ?? '') +
      ' · ' +
      (run.pilot ? 'Pilot 本机夹具证据' : '仅 Flutter Runner 结果（不含 Pilot 重置或网络证据）') +
      '</p>'
    : run.cases
      ? '<p>覆盖交易实验台的内存订单状态。逐例 JSON 包含准备步骤、Mock 清理和 Pilot 断言记录。</p>'
      : '';
  const output =
    flutter || !run.cases
      ? '<details><summary>' +
        (flutter ? 'Flutter Runner 输出' : '运行日志') +
        '</summary><p>命令：' +
        escapeHtml(redactSecrets(run.command ?? '')) +
        '</p><h3>标准错误</h3><pre>' +
        escapeHtml(redactSecrets(run.stderr ?? '')) +
        '</pre><h3>标准输出</h3><pre>' +
        escapeHtml(redactSecrets(run.stdout ?? '')) +
        '</pre></details>'
      : '';
  const meta = [
    run.id,
    run.startedAt,
    run.finishedAt,
    run.durationMs != null ? run.durationMs + ' ms' : '',
    run.exitCode != null ? '退出码 ' + run.exitCode : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return renderReportPage({
    dashboard: true,
    title,
    cases,
    header:
      '<header><p class="brand">FLUTTER PILOT / ' +
      title +
      '</p><h1>' +
      escapeHtml(run.testId ?? title) +
      '</h1>' +
      statusBadge(run.status ?? 'uncertain') +
      '<p>' +
      escapeHtml(meta) +
      '</p></header>' +
      (run.failure ? '<p class="problem">' + escapeHtml(run.failure) + '</p>' : ''),
    links:
      '<details><summary>执行信息</summary><p>' + counts + '</p>' + session + context + '</details>' + output,
  });
}

export function renderExperimentReport(experiment) {
  const cases = [];
  const groups = [
    ['Flutter Integration Test', experiment.integration],
    ['Flutter Pilot Test Case', experiment.pilot],
  ];
  const summary = groups
    .map(([name, group]) => {
      for (const test of group.tests) cases.push(dashboardEntry(test, cases.length + 1, name));
      const tally = [
        group.passed ?? '—',
        '/',
        group.total ?? group.tests.length,
        ' 通过，',
        group.failed ?? '—',
        ' 失败，',
        group.assertionsPassed ?? '—',
        group.assertionsTotal != null ? '/' + group.assertionsTotal : '',
        ' 项断言',
      ].join('');
      return '<p>' + name + '：' + escapeHtml(tally) + '</p>';
    })
    .join('');
  const title = 'Flutter E2E 实验报告';
  const meta = [
    experiment.date,
    experiment.project,
    experiment.device,
    'Flutter ' + experiment.flutter,
    'Flutter Pilot ' + experiment.flutterPilot,
  ].join(' · ');
  return renderReportPage({
    dashboard: true,
    title,
    cases,
    header: '<header><h1>' + title + '</h1><p>' + escapeHtml(meta) + '</p></header>',
    links:
      summary + '<p>' + escapeHtml(experiment.boundary) + ' 本记录为初始实验，不代表当前最新运行状态。</p>',
  });
}

const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Flutter Pilot 测试运行台</title><style>
:root{font:15px system-ui;color:#172033;background:#f5f7fb}body{max-width:1120px;margin:32px auto;padding:0 20px}h1{margin-bottom:4px}.muted{color:#687386}.stats{display:flex;gap:12px;margin:22px 0}.stat,.test{background:white;border:1px solid #e4e9f1;border-radius:12px;padding:16px}.stat{min-width:110px}.stat b{display:block;font-size:23px}.list{display:grid;gap:12px}.test{display:grid;grid-template-columns:1fr auto;gap:12px;align-items:center}.test code{color:#526078}.test button{border:0;border-radius:8px;background:#315bea;color:white;padding:10px 16px;cursor:pointer}.test button:disabled{opacity:.5;cursor:wait}.failure{grid-column:1/-1;color:#b42318;white-space:pre-wrap}.links{grid-column:1/-1;display:flex;gap:12px}.links a{color:#315bea}.running{color:#b54708}.passed{color:#067647}.failed{color:#b42318}details{grid-column:1/-1}pre{white-space:pre-wrap;max-height:260px;overflow:auto;background:#f6f7fa;padding:12px;border-radius:8px}</style>
<h1>测试运行台</h1><p class="muted">选择一个 Flutter 测试套件，在模拟器中依次运行用例。运行台会记录失败原因，并在结束后生成报告。</p><section class="test"><div><strong>Flutter Pilot · 交易实验</strong><p id="pilot-connection" role="status" class="muted">正在检查 Flutter Pilot 连接…</p><p id="pilot-progress" role="status" class="muted"></p><ul id="pilot-cases"></ul></div><div><button id="pilot-start" disabled>开始运行 3 条用例</button> <button id="pilot-stop" hidden>停止</button></div></section><section class="test" id="flutter-runner"><div><strong>Flutter Integration Test</strong><p><label for="flutter-suite">测试套件</label> <select id="flutter-suite" disabled></select></p><p id="flutter-runner-config" class="muted"></p><p id="flutter-runner-progress" role="status" class="muted"></p><ul id="flutter-runner-cases"></ul></div><div><button id="flutter-runner-start" disabled>运行 Dart E2E + Pilot</button> <button id="flutter-runner-stop" hidden>停止</button></div></section><h2>仓库 npm 测试</h2><div class="stats" id="stats"></div><div id="tests" class="list"></div><section><h2>Flutter E2E 实验记录</h2><p class="muted" id="experiment-meta"></p><div id="experiment"></div></section><h2>运行历史</h2><div id="history" class="list"></div>
<script src="/dashboard.mjs" type="module"></script></html>`;

async function readRuns(reportDir) {
  const files = (await readdir(reportDir))
    .filter((name) => /^[0-9a-f-]{36}\.json$/.test(name))
    .sort()
    .reverse();
  const runs = [];
  for (const file of files) {
    try {
      runs.push(JSON.parse(await readFile(join(reportDir, file), 'utf8')));
    } catch {
      /* ignore partial/corrupt reports */
    }
  }
  return runs.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
}

function sanitize(batch) {
  return JSON.parse(
    JSON.stringify(batch, (_key, value) => (typeof value === 'string' ? redactSecrets(value) : value)),
  );
}

export async function createFlutterRunners(config, { reportDir, launch, openEnvironment } = {}) {
  let environmentModule;
  return Promise.all(
    config.suites.map((suite) =>
      createFlutterBatch({
        cwd: config.cwd,
        suite,
        flutterArgs: config.args,
        flutterBin: config.flutterBin,
        device: config.device,
        save: (batch) => saveReport(reportDir, sanitize(batch)),
        launch,
        openEnvironment:
          suite.mode !== 'pilot'
            ? undefined
            : (openEnvironment ??
              (launch
                ? undefined
                : async (batch, signal) => {
                    environmentModule ??= loadTestingModule('runner-environment').catch((error) => {
                      environmentModule = undefined;
                      throw error;
                    });
                    const { openRunnerEnvironment } = await environmentModule;
                    return openRunnerEnvironment({
                      workspace: config.workspace,
                      cases: suite.cases,
                      batch,
                      reportDir,
                      resources: join(root, 'resources/vm'),
                      signal,
                    });
                  })),
      }),
    ),
  );
}

export async function startDashboard({
  listenPort = port,
  reportDir = reportRoot,
  cwd = root,
  pilotWorkspace = process.env.PILOT_DASHBOARD_WORKSPACE,
  pilotConnect,
  flutterBin = process.env.PILOT_DASHBOARD_FLUTTER_BIN,
  flutterDevice = process.env.PILOT_DASHBOARD_FLUTTER_DEVICE,
  flutterConfig = process.env.PILOT_E2E_CONFIG,
  flutterLaunch,
  flutterEnvironment,
} = {}) {
  await mkdir(reportDir, { recursive: true });
  const archived = await readRuns(reportDir);
  const archivedPilot = archived.find(({ testId }) => testId === 'Flutter Pilot 实验批次');
  const archivedFlutter = archived.find(({ source }) => source === 'flutter-runner');
  const experiment = JSON.parse(await readFile(experimentReportPath, 'utf8'));
  const browserScript = await readFile(new URL('./test-dashboard-client.mjs', import.meta.url), 'utf8');
  const cases = experiment.pilot.tests.map(({ id, name }) => ({ id, name }));
  const pilot = pilotWorkspace
    ? createPilotBatch({
        workspace: resolve(pilotWorkspace),
        cases,
        connect: pilotConnect,
        save: (batch) => saveReport(reportDir, sanitize(batch)),
      })
    : null;
  let flutters = [];
  let flutterConfigError;
  if (flutterConfig || (pilotWorkspace && flutterBin && flutterDevice)) {
    try {
      const config = flutterConfig
        ? await loadFlutterE2eConfig(flutterConfig, { flutterBin, device: flutterDevice })
        : {
            workspace: resolve(pilotWorkspace),
            cwd: resolve(pilotWorkspace, 'apps', 'exio_app'),
            flutterBin,
            device: flutterDevice,
            args: ['--no-pub', '--flavor', 'dev', '--dart-define=EXIO_ENV=dev'],
            suites: [legacyFlutterSuite(experiment.integration.tests)],
          };
      flutters = await createFlutterRunners(config, {
        reportDir,
        launch: flutterLaunch,
        openEnvironment: flutterEnvironment,
      });
    } catch (error) {
      flutterConfigError = redactSecrets(error.message);
    }
  }
  const tests = await discoverTests(join(cwd, 'package.json'));
  const runner = createTestRunner({ tests, reportDir, cwd });
  const currentFlutter = () => flutters.find((runner) => runner.getActive());
  let lastFlutter;
  const isBusy = () => !!(runner.getActive() || pilot?.getActive() || currentFlutter());
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    const json = (code, value) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(value));
    };
    try {
      const expectedHost = `${host}:${server.address().port}`;
      if (req.headers.host !== expectedHost) return json(403, { error: '请使用页面显示的本机地址。' });
      if (
        req.method === 'POST' &&
        ((req.headers.origin && req.headers.origin !== `http://${expectedHost}`) ||
          req.headers['content-type']?.split(';')[0] !== 'application/json')
      )
        return json(403, { error: '只允许本地运行台发起测试。' });
      const url = new URL(req.url || '/', `http://${expectedHost}`);
      if (req.method === 'GET' && url.pathname === '/dashboard.mjs') {
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
        return res.end(browserScript);
      }
      if (req.method === 'GET' && url.pathname === '/api/pilot/connection') {
        return json(200, pilot ? await pilot.getConnection() : { status: 'disabled' });
      }
      if (req.method === 'GET' && url.pathname === '/api/pilot') {
        const active = pilot?.getActive();
        const last = pilot?.getLast() || archivedPilot;
        return json(200, {
          enabled: !!pilot,
          cases,
          active: active && sanitize(active),
          last: last && sanitize(last),
          busy: isBusy(),
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/pilot') {
        if (!pilot) return json(409, { error: '请先配置实验工作区。' });
        if (isBusy()) return json(409, { error: '已有测试正在运行。' });
        req.resume();
        return json(202, { id: pilot.start() });
      }
      const pilotStop = /^\/api\/pilot\/([0-9a-f-]{36})\/stop$/.exec(url.pathname);
      if (req.method === 'POST' && pilotStop) {
        req.resume();
        if (!pilot?.stop(pilotStop[1])) return json(409, { error: '无法停止该批次，请检查当前运行状态。' });
        return json(202, { id: pilotStop[1] });
      }
      if (req.method === 'GET' && url.pathname === '/api/flutter') {
        const active = currentFlutter()?.getActive();
        const run = active || lastFlutter?.getLast() || archivedFlutter;
        const { stdout, stderr, ...progress } = run || {};
        return json(200, {
          enabled: !!flutters.length,
          device: flutters[0]?.device,
          error: flutterConfigError,
          busy: isBusy(),
          active: !!active,
          suites: flutters.map(({ suite }) => ({
            id: suite.id,
            label: suite.label,
            file: suite.file,
            mode: suite.mode,
            cases: suite.cases.map(({ name }) => ({ name })),
          })),
          cases: run ? undefined : flutters[0]?.suite.cases.map(({ name }) => ({ name })),
          batch: run && sanitize(progress),
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/flutter') {
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 4096) return json(413, { error: '请求过大' });
        }
        let command;
        try {
          command = body ? JSON.parse(body) : {};
        } catch {
          return json(400, { error: '无效 JSON' });
        }
        if (!command || typeof command !== 'object' || Array.isArray(command))
          return json(400, { error: '无效测试请求' });
        if (!flutters.length)
          return json(409, { error: flutterConfigError || '请先配置 Flutter E2E 套件与设备。' });
        const runner =
          command.suiteId === undefined && flutters.length === 1
            ? flutters[0]
            : flutters.find(({ suite }) => suite.id === command.suiteId);
        if (!runner) return json(400, { error: '请选择清单中的 Flutter E2E 套件。' });
        if (isBusy()) return json(409, { error: '已有测试正在运行。' });
        const id = runner.start();
        lastFlutter = runner;
        return json(202, { id });
      }
      const flutterStop = /^\/api\/flutter\/([0-9a-f-]{36})\/stop$/.exec(url.pathname);
      if (req.method === 'POST' && flutterStop) {
        req.resume();
        if (!currentFlutter()?.stop(flutterStop[1]))
          return json(409, { error: '无法停止该批次，请检查当前运行状态。' });
        return json(202, { id: flutterStop[1] });
      }
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(page);
      }
      if (req.method === 'GET' && url.pathname === '/api/tests') return json(200, { tests });
      if (req.method === 'GET' && url.pathname === '/api/active') return json(200, { active: isBusy() });
      if (req.method === 'GET' && url.pathname === '/api/runs')
        return json(200, { runs: await readRuns(reportDir) });
      if (req.method === 'GET' && url.pathname === '/api/experiment') return json(200, { experiment });
      if (req.method === 'GET' && url.pathname === '/reports/flutter-pilot-experiment') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(renderExperimentReport(experiment));
      }
      if (req.method === 'GET' && url.pathname.startsWith('/reports/')) {
        const name = url.pathname.slice('/reports/'.length);
        if (!/^[0-9a-f-]{36}(?:\.html|\.json|\/[1-9][0-9]*\.(?:json|png))$/.test(name))
          return json(400, { error: '无效报告 ID' });
        const content = await readFile(join(reportDir, name));
        res.writeHead(200, {
          'content-type': name.endsWith('.html')
            ? 'text/html; charset=utf-8'
            : name.endsWith('.png')
              ? 'image/png'
              : 'application/json; charset=utf-8',
        });
        return res.end(content);
      }
      if (req.method === 'POST' && url.pathname === '/api/run') {
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 4096) return json(413, { error: '请求过大' });
        }
        let parsed;
        try {
          parsed = JSON.parse(body);
        } catch {
          return json(400, { error: '无效 JSON' });
        }
        if (isBusy()) return json(409, { error: '已有测试正在运行' });
        const test = tests.find(({ id }) => id === parsed?.testId);
        if (!test) return json(400, { error: '测试项不在允许列表中' });
        void runner.run(test.id).catch(() => console.error('无法保存 npm 测试报告。'));
        return json(202, { accepted: true, testId: test.id });
      }
      return json(404, { error: 'Not found' });
    } catch (error) {
      return error?.code === 'ENOENT'
        ? json(404, { error: '报告不存在' })
        : json(500, { error: '运行台暂时无法完成请求。' });
    }
  });
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(listenPort, host, resolveListen);
  });
  return {
    server,
    port: server.address().port,
    close: async () => {
      const active = currentFlutter();
      if (active) {
        active.stop(active.getActive().id);
        await active.wait();
      }
      await new Promise((resolveClose) => server.close(resolveClose));
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dashboard = await startDashboard();
  console.log(`测试运行台已启动：http://${host}:${dashboard.port}`);
  console.log(`报告目录：${reportRoot}`);
  const stop = () => dashboard.close().then(() => process.exit(0));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
