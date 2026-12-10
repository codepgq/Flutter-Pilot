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
const pilotProgress = document.querySelector('#pilot-progress');
const pilotConnection = document.querySelector('#pilot-connection');
let connected = false;
let starting = false;
let pilotBusy = false;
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
  const tally = (status) => batch.cases.filter((test) => test.status === status).length;
  const headline = { running: phaseLabel[batch.phase] || '运行中', passed: '批次通过', failed: '批次未通过' }[
    batch.status
  ];
  const message = [
    headline,
    `${tally('passed')} 通过`,
    `${tally('failed')} 断言失败`,
    batch.reportError || batch.failure,
  ]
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
      body: '{}',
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
async function refresh() {
  await refreshPilot();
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
}, 400);
