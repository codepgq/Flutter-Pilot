const testsEl = document.querySelector('#tests'),
  historyEl = document.querySelector('#history'),
  statsEl = document.querySelector('#stats');
let busy = false;
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const pilotStart = document.querySelector('#pilot-start');
const pilotStop = document.querySelector('#pilot-stop');
const pilotProgress = document.querySelector('#pilot-progress');
const pilotConnection = document.querySelector('#pilot-connection');
let connected = false;
let starting = false;
let pilotBusy = false;
let pilotStopping = false;
let pilotActiveId;
let connectionRequest;
let startError = '';
const pilotCases = document.querySelector('#pilot-cases');
const statusLabel = {
  pending: '待运行',
  running: '运行中',
  passed: '通过',
  failed: '断言失败',
  error: '运行错误',
  cancelled: '取消',
  uncertain: '未确认',
  skipped: '未执行',
  completed: '完成',
};
function summarizeCases(cases) {
  return ['passed', 'failed', 'error', 'cancelled', 'uncertain', 'skipped'].flatMap((status) => {
    const count = cases.filter((test) => test.status === status).length;
    return count || status === 'passed' || status === 'failed' ? [`${count} ${statusLabel[status]}`] : [];
  });
}
const phaseLabel = {
  'checking-connection': '正在检查 Flutter Pilot 连接',
  'checking-page': '正在确认交易实验台已就绪',
  testing: '正在执行测试',
};
function updatePilotButton() {
  pilotStart.disabled = busy || starting || pilotBusy || !connected;
}

function refreshConnection() {
  if (connectionRequest || pilotBusy || starting) return;
  connectionRequest = fetch('/api/pilot/connection', { signal: AbortSignal.timeout(5000) })
    .then(async (response) => {
      if (!response.ok) throw Error();
      const { status, message } = await response.json();
      connected = status === 'connected';
      pilotConnection.textContent = connected
        ? 'Flutter App 已连接。请在模拟器打开「头像 → Develop → 交易实验台」。'
        : message || '使用 PILOT_DASHBOARD_WORKSPACE 指定实验工作区。';
    })
    .catch(() => {
      connected = false;
      pilotConnection.textContent = '无法读取连接状态，正在重新检查…';
    })
    .finally(() => {
      connectionRequest = undefined;
      updatePilotButton();
    });
}

async function refreshPilot() {
  const state = await fetch('/api/pilot').then((response) => response.json());
  pilotBusy = state.busy;
  updatePilotButton();
  const batch = state.active || state.last;
  pilotActiveId = state.active?.id;
  pilotStop.hidden = !state.active;
  pilotStop.disabled = pilotStopping || !!state.active?.stopRequested;
  const casesContent = (batch?.cases || state.cases)
    .map((test) => {
      const status = test.status ? ` · ${esc(statusLabel[test.status])}` : '';
      const failure = test.failure ? ` · ${esc(test.failure)}` : '';
      const steps = (test.steps || [])
        .map(
          (step) =>
            `<li>${esc(step.path)} · ${esc(step.tool)} · ${esc(statusLabel[step.status] || step.status)}${step.failure ? ` · ${esc(step.failure)}` : ''}</li>`,
        )
        .join('');
      const completed = test.steps?.filter((step) => step.status === 'completed').length;
      const details = steps
        ? `<details${test.status === 'running' ? ' open' : ''}><summary>操作步骤 ${completed}/${test.steps.length}</summary><ol>${steps}</ol></details>`
        : '';
      return `<li>${esc(test.name)}${status}${failure}${details}</li>`;
    })
    .join('');
  if (pilotCases.dataset.rendered !== casesContent) {
    pilotCases.innerHTML = casesContent;
    pilotCases.dataset.rendered = casesContent;
  }
  if (starting) return;
  if (startError) {
    pilotProgress.textContent = startError;
    return;
  }
  if (!batch) {
    pilotProgress.textContent = '';
    return;
  }
  const headline = {
    running: batch.stopRequested ? '正在停止后续用例' : phaseLabel[batch.phase] || '运行中',
    passed: '批次通过',
    failed: '批次未通过',
    cancelled: '批次已取消',
  }[batch.status];
  const message = [headline, ...summarizeCases(batch.cases), batch.reportError || batch.failure]
    .filter(Boolean)
    .join(' · ');
  const reportId = encodeURIComponent(batch.id);
  const report =
    !state.active && !batch.reportError
      ? ` · <a href="/reports/${reportId}.html">查看本轮报告</a> · <a href="/reports/${reportId}.json">JSON</a>`
      : '';
  const content = esc(message) + report;
  if (pilotProgress.innerHTML !== content) pilotProgress.innerHTML = content;
}
pilotStart.onclick = async () => {
  starting = true;
  startError = '';
  updatePilotButton();
  pilotProgress.textContent = '正在发起测试…';
  try {
    const response = await fetch('/api/pilot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error((await response.json()).error);
    pilotBusy = true;
  } catch (error) {
    startError = error.message;
    pilotProgress.textContent = startError;
  } finally {
    starting = false;
    updatePilotButton();
    refreshPilot().catch(console.error);
  }
};
pilotStop.onclick = async () => {
  if (!pilotActiveId) return;
  pilotStopping = true;
  pilotStop.disabled = true;
  try {
    await postBatch(`/api/pilot/${encodeURIComponent(pilotActiveId)}/stop`);
  } catch (error) {
    startError = error.message;
  } finally {
    pilotStopping = false;
    refreshPilot().catch(console.error);
  }
};

const flutterStart = document.querySelector('#flutter-runner-start');
const flutterStop = document.querySelector('#flutter-runner-stop');
const flutterProgress = document.querySelector('#flutter-runner-progress');
const flutterConfig = document.querySelector('#flutter-runner-config');
const flutterCases = document.querySelector('#flutter-runner-cases');
let flutterStarting = false;
let flutterStopping = false;
let flutterActiveId;
let flutterError = '';

const flutterSuite = document.querySelector('#flutter-suite');
let flutterSuites = [];

function updateFlutterButton() {
  const selected = flutterSuites.find(({ id }) => id === flutterSuite.value);
  flutterStart.textContent = selected?.mode === 'runner' ? '运行 Dart E2E' : '运行 Dart E2E + Pilot';
  return selected;
}
flutterSuite.onchange = () => refreshFlutter().catch(console.error);

async function refreshFlutter() {
  const state = await fetch('/api/flutter').then((response) => response.json());
  flutterActiveId = state.active ? state.batch.id : undefined;
  if (JSON.stringify(flutterSuites) !== JSON.stringify(state.suites)) {
    const chosen = flutterSuite.value;
    flutterSuites = state.suites;
    flutterSuite.replaceChildren(...flutterSuites.map((suite) => new Option(suite.label, suite.id)));
    const preferred = chosen || state.batch?.suiteId;
    if (flutterSuites.some(({ id }) => id === preferred)) flutterSuite.value = preferred;
  }
  flutterSuite.disabled = !state.enabled || state.active || flutterStarting;
  if (state.active && state.batch.suiteId && flutterSuites.some(({ id }) => id === state.batch.suiteId)) {
    flutterSuite.value = state.batch.suiteId;
  }
  const selected = updateFlutterButton();
  flutterStart.disabled = !selected || state.busy || busy || flutterStarting;
  flutterStop.hidden = !state.active;
  flutterStop.disabled = flutterStopping || !!state.batch?.stopRequested;
  flutterConfig.textContent = selected
    ? `${selected.file} · Flutter Runner 目标 ${state.device} · ${selected.mode === 'pilot' ? '逐例重置并采集 Pilot 证据' : '原生运行，不注入 Pilot Mock；用例在运行中发现'}`
    : state.error || '设置 PILOT_E2E_CONFIG 后重启运行台以载入测试套件。';
  const batch =
    state.batch?.suiteId === selected?.id || (!state.batch?.suiteId && selected?.id === 'exio-legacy')
      ? state.batch
      : undefined;
  const cases = batch?.cases || selected?.cases || [];
  const environmentStatus = {
    preparing: '正在接入 VM 和准备 Mock',
    ready: 'Mock 已就绪，正在执行',
    collecting: '正在采集本用例证据',
    completed: '证据已保存，Mock 已清理',
    failed: 'Pilot 环境失败',
  };
  flutterCases.innerHTML = cases
    .map((test) => {
      const evidence = test.environment;
      const parts = [
        test.name,
        statusLabel[test.status],
        environmentStatus[evidence?.phase],
        test.failure || evidence?.failure,
      ];
      return `<li>${parts.filter(Boolean).map(esc).join(' · ')}</li>`;
    })
    .join('');
  if (flutterStarting) return;
  const phase = {
    building: '正在构建并启动 Flutter 测试',
    testing: '正在执行 Dart E2E',
    stopping: '正在等待 Flutter Runner 退出',
  };
  const startup = {
    'waiting-dds': '正在等待 Flutter 调试服务',
    resuming: '正在恢复 Flutter Runner',
    'waiting-handshake': '正在等待首条用例接入 Pilot',
  };
  const running =
    batch?.phase === 'building' ? startup[batch.pilot?.startup] || phase.building : phase[batch?.phase];
  const progress = !batch
    ? ''
    : [state.active ? running : statusLabel[batch.status], ...summarizeCases(cases)].join(' · ');
  const text = [progress, batch?.failure, batch?.reportError, batch?.lockError, flutterError]
    .filter(Boolean)
    .join(' · ');
  flutterProgress.innerHTML =
    esc(text) +
    (batch && !state.active && !batch.reportError
      ? ` · <a href="/reports/${encodeURIComponent(batch.id)}.html">查看 Dart 测试报告</a> · <a href="/reports/${encodeURIComponent(batch.id)}.json">JSON</a>`
      : '');
}

async function postBatch(path, body = {}) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error((await response.json()).error);
}

flutterStart.onclick = async () => {
  flutterStarting = true;
  flutterStart.disabled = true;
  flutterError = '';
  flutterProgress.textContent = '正在发起 Dart E2E…';
  try {
    await postBatch('/api/flutter', { suiteId: flutterSuite.value });
  } catch (error) {
    flutterError = error.message;
  } finally {
    flutterStarting = false;
    refresh().catch(console.error);
  }
};

flutterStop.onclick = async () => {
  if (!flutterActiveId) return;
  flutterStopping = true;
  flutterStop.disabled = true;
  try {
    await postBatch(`/api/flutter/${encodeURIComponent(flutterActiveId)}/stop`);
  } catch (error) {
    flutterError = error.message;
  } finally {
    flutterStopping = false;
    refreshFlutter().catch(console.error);
  }
};

async function refresh() {
  await Promise.all([refreshPilot(), refreshFlutter()]);
  const [t, r, e, a] = await Promise.all([
    fetch('/api/tests').then((x) => x.json()),
    fetch('/api/runs').then((x) => x.json()),
    fetch('/api/experiment').then((x) => x.json()),
    fetch('/api/active').then((x) => x.json()),
  ]);
  const runs = r.runs;
  statsEl.innerHTML = [
    ['总运行', runs.length],
    ['通过', runs.filter((x) => x.status === 'passed').length],
    ['失败', runs.filter((x) => x.status === 'failed').length],
    ['运行中', a.active ? 1 : 0],
  ]
    .map(([a, b]) => '<div class="stat">' + esc(a) + '<b>' + b + '</b></div>')
    .join('');
  testsEl.innerHTML = t.tests
    .map(
      (x) =>
        '<article class="test"><div><strong>' +
        esc(x.id) +
        '</strong><br><code>' +
        esc(x.command) +
        '</code></div><button ' +
        (busy || a.active ? 'disabled' : '') +
        ' data-run="' +
        esc(x.id) +
        '">开始测试</button></article>',
    )
    .join('');
  if (e.experiment) {
    document.querySelector('#experiment-meta').textContent =
      e.experiment.date +
      ' · ' +
      e.experiment.device +
      ' · Flutter ' +
      e.experiment.flutter +
      ' · Flutter Pilot ' +
      e.experiment.flutterPilot;
    document.querySelector('#experiment').innerHTML =
      '<p><strong>Integration Test ' +
      esc(e.experiment.integration.passed) +
      '/' +
      esc(e.experiment.integration.total) +
      ' · Pilot ' +
      esc(e.experiment.pilot.passed) +
      '/' +
      esc(e.experiment.pilot.total) +
      ' · 失败 ' +
      esc(e.experiment.integration.failed + e.experiment.pilot.failed) +
      '</strong><br><span class="muted">断言分别统计：Integration ' +
      esc(e.experiment.integration.assertionsPassed) +
      ' · Pilot ' +
      esc(e.experiment.pilot.assertionsPassed) +
      '/' +
      esc(e.experiment.pilot.assertionsTotal) +
      '</span> · <a href="/reports/flutter-pilot-experiment" target="_blank">查看完整实验报告</a></p><div class="list">' +
      e.experiment.integration.tests
        .map(
          (x) =>
            '<article class="test"><div><strong>' +
            esc(x.name) +
            '</strong> <span class="' +
            esc(x.status) +
            '">' +
            esc(x.status) +
            '</span><br><span class="muted">Flutter Integration Test · ' +
            esc(x.assertions) +
            ' 条断言</span>' +
            (x.failure ? '<div class="failure">' + esc(x.failure) + '</div>' : '') +
            '</div><span class="muted">历史记录</span></article>',
        )
        .join('') +
      e.experiment.pilot.tests
        .map(
          (x) =>
            '<article class="test"><div><strong>' +
            esc(x.name) +
            '</strong> <span class="' +
            esc(x.status) +
            '">' +
            esc(x.status) +
            '</span><br><span class="muted">Flutter Pilot · ' +
            esc(x.assertionsPassed) +
            '/' +
            esc(x.assertionsTotal) +
            ' 断言 · ' +
            esc(x.durationMs) +
            ' ms · Run ID ' +
            esc(x.runId) +
            '</span>' +
            (x.failure ? '<div class="failure">' + esc(x.failure) + '</div>' : '') +
            '</div><span class="muted">历史记录</span></article>',
        )
        .join('') +
      '</div><p class="muted">' +
      esc(e.experiment.boundary) +
      '</p>';
  } else {
    document.querySelector('#experiment').textContent = '暂无 Flutter E2E 实验记录';
  }
  historyEl.innerHTML =
    runs
      .map(
        (x) =>
          '<article class="test"><div><strong>' +
          esc(x.testId) +
          '</strong> <span class="' +
          esc(x.status) +
          '">' +
          esc(x.status) +
          '</span><br><span class="muted">' +
          esc(x.startedAt) +
          ' · ' +
          esc(x.durationMs) +
          ' ms' +
          (x.exitCode != null ? ' · 退出码 ' + esc(x.exitCode) : '') +
          '</span>' +
          (x.failure ? '<div class="failure">' + esc(x.failure) + '</div>' : '') +
          '</div><a href="/reports/' +
          encodeURIComponent(x.id) +
          '.html" target="_blank">查看报告</a><details><summary>运行日志</summary><h4>stderr</h4><pre>' +
          esc(x.stderr) +
          '</pre><h4>stdout</h4><pre>' +
          esc(x.stdout) +
          '</pre></details></article>',
      )
      .join('') || '<p class="muted">暂无运行记录</p>';
  document.querySelectorAll('[data-run]').forEach((b) => (b.onclick = () => start(b.dataset.run)));
}
async function start(testId) {
  if (busy) return;
  busy = true;
  await refresh();
  try {
    const res = await fetch('/api/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ testId }),
    });
    const data = await res.json();
    if (!res.ok) throw Error(data.error || '启动失败');
    while (true) {
      const state = await fetch('/api/active').then((x) => x.json());
      if (!state.active) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    await refresh();
  } catch (e) {
    alert(e.message);
  } finally {
    busy = false;
    await refresh();
  }
}
refreshConnection();
refresh().catch(console.error);
setInterval(refreshConnection, 2000);
setInterval(() => {
  if (!busy) refresh().catch(console.error);
}, 1500);
setInterval(() => {
  if (pilotBusy || starting) refreshPilot().catch(console.error);
  if (flutterActiveId || flutterStarting) refreshFlutter().catch(console.error);
}, 400);
