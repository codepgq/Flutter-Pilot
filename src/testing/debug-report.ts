import { reportControls, reportScript, reportStyles } from './debug-report-view';
import { formatDuration } from './quick-modes';
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DebugBatchReport, DebugCaseReport } from './debug-runner';

export const debugBatchId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const offlineReportNote =
  '无法确认运行器在线。这里只显示最后已持久化的证据；批次和清理结果未确认，不自动重跑。';

export async function readDebugReportFile<T>(path: string, max = 8 * 1024 * 1024): Promise<T> {
  const info = await lstat(path);
  if (!info.isFile() || info.size > max) throw new Error('Invalid local state file');
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

/** Never resume or rewrite a batch from disk. Queue positions may have changed before the interruption. */
export async function recoverDebugReport(dir: string, report: DebugBatchReport): Promise<DebugBatchReport> {
  if (report.status !== 'running') return report;
  const cases = report.cases.slice();
  const readConcurrency = 32;
  for (let offset = 0; offset < cases.length; offset += readConcurrency) {
    await Promise.all(
      cases.slice(offset, offset + readConcurrency).map(async (item, position) => {
        const index = offset + position;
        const saved = await readDebugReportFile<DebugCaseReport>(join(dir, `${index + 1}.json`)).catch(
          () => undefined,
        );
        if (saved?.occurrence && saved.occurrence === item.occurrence && saved.testId === item.testId)
          cases[index] = saved;
      }),
    );
  }
  return { ...report, cases };
}

export function summarizeDebugCase(item: DebugCaseReport): DebugCaseReport {
  const run = item.run;
  if (!run) return item;
  const { screenshots, ...summary } = item;
  return {
    ...summary,
    screenshotCount: item.screenshotCount ?? screenshots?.filter(({ status }) => status === 'saved').length,
    run: {
      ...run,
      name: run.name.slice(0, 256),
      steps: [],
      assertions: [],
      events: [],
      inputs: {},
      vars: {},
    },
  };
}

// HTML needs checkpoint receipts even when the JSON index keeps only counts.
export function summarizeDebugCaseForHtml(item: DebugCaseReport): DebugCaseReport {
  const summary = summarizeDebugCase(item);
  // Keep only structural events and already sanitised diagnostics. The JSON index
  // still goes through summarizeDebugCase, including after repeated compaction.
  if (summary.run && item.run) {
    summary.run.steps = (item.run.steps ?? []).map(
      ({ id, sceneId, actionId, path, tool, status, target, startedAt, durationMs, failure }) => ({
        id,
        sceneId,
        actionId,
        path,
        tool,
        status,
        target,
        startedAt,
        durationMs,
        failure,
      }),
    );
    summary.run.assertions = (item.run.assertions ?? []).map(({ id, kind, status, message, finishedAt }) => ({
      id,
      kind,
      status,
      message,
      finishedAt,
    }));
    summary.run.events = (item.run.events ?? []).map(({ id, status, finishedAt }) => ({
      id,
      status,
      finishedAt,
    }));
  }
  return { ...summary, screenshots: item.screenshots };
}

export function summarizeDebugBatch(batch: DebugBatchReport, activeIndex?: number): DebugBatchReport {
  return {
    ...batch,
    cases: batch.cases.map((item, index) => (index === activeIndex ? item : summarizeDebugCase(item))),
  };
}

export function flutterScreenshotPolicy(
  configured: boolean | 'case_end' | 'failure' | undefined,
  scenes: readonly { actions?: readonly { inputs?: Record<string, { secret?: boolean }> }[] }[],
) {
  // Flutter PNGs contain the unmasked screen, including state retained across cases.
  const sensitive = scenes.some((scene) =>
    scene.actions?.some((action) => Object.values(action.inputs ?? {}).some((input) => input.secret)),
  );
  return sensitive ? false : (configured ?? true);
}

export interface DebugScreenshot {
  status: 'saved' | 'unavailable';
  checkpoint: 'assertion' | 'failure' | 'case_end';
  runId: string;
  at: number;
  generation?: number;
  assertionId?: string;
  sharedCheckpoints?: Array<Pick<DebugScreenshot, 'at' | 'assertionId' | 'snapshotId'>>;
  snapshotId?: string;
  step?: string;
  failureCode?: string;
  file?: string;
  width?: number;
  height?: number;
  reason?: string;
}

export const escaped = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

const statusText: Record<string, string> = {
  completed: '完成',
  pending: '等待中',
  dispatching: '投递中',
  sent: '已投递',
  running: '运行中',
  passed: '通过',
  failed: '未通过',
  error: '运行错误',
  uncertain: '结果待确认',
  cancelled: '已取消',
  skipped: '未执行',
};
export const statusBadge = (status: string) =>
  `<span class="badge ${escaped(status)}">${escaped(statusText[status] ?? status)}</span>`;

export function screenshotGallery(
  shots: DebugScreenshot[] = [],
  caseNumber: number,
  web: boolean,
  url = (file: string) => file,
) {
  const pattern = new RegExp('^' + caseNumber + '[.]screen-[1-9][0-9]{0,2}[.]png$');
  const images = shots.flatMap((shot) =>
    shot.status === 'saved' && shot.file && pattern.test(shot.file)
      ? [
          {
            src: url(shot.file),
            title: checkpointLabel(shot) ?? (shot.checkpoint === 'failure' ? '失败现场' : '用例结束'),
            shot,
          },
        ]
      : [],
  );
  const first = images[0];
  const missing = shots.filter((shot) => !images.some((image) => image.shot === shot));
  const cover = first
    ? evidenceCard(
        first.shot,
        web,
        images.map(({ src, title }) => ({ src, title })),
      )
    : '';
  const reasons = missing.map((shot) => evidenceCard(shot, web, [])).join('');
  return (
    cover +
    (missing.length > 1 || (cover && reasons)
      ? '<details><summary>未保存 ' + missing.length + ' 张截图</summary>' + reasons + '</details>'
      : reasons)
  );
}
function checkpointLabel(shot: DebugScreenshot) {
  return (
    [shot.assertionId, ...(shot.sharedCheckpoints ?? []).map((c) => c.assertionId)]
      .filter(Boolean)
      .join(' · ') || undefined
  );
}

function evidenceCard(screenshot: DebugScreenshot, web: boolean, images: { src: string; title: string }[]) {
  const label =
    checkpointLabel(screenshot) ?? (screenshot.checkpoint === 'failure' ? '失败现场' : '用例结束');
  const detail = [
    screenshot.generation && `代次 ${screenshot.generation}`,
    screenshot.step,
    screenshot.failureCode,
    new Date(screenshot.at).toLocaleTimeString('zh-CN'),
  ]
    .filter(Boolean)
    .join(' · ');
  const title = escaped(label);
  const caption = `<figcaption><strong>${title}</strong><small>${escaped(detail)}</small></figcaption>`;
  if (images.length) {
    const file = escaped(images[0].src);
    const badge = images.length > 1 ? '<span class="photo-count">共 ' + images.length + ' 张</span>' : '';
    return `<figure><button type="button" class="photo" data-gallery="${escaped(JSON.stringify(images))}" data-image="${file}" aria-haspopup="dialog" aria-label="查看原图 · ${title}"><img alt="${title} · ${web ? '页面截图' : 'Flutter 截图'}" src="${file}" loading="lazy" />${badge}<span>查看原图</span></button>${caption}</figure>`;
  }
  return `<figure class="unavailable">${caption}<p>${screenshot.reason === 'UI_UNAVAILABLE' ? '界面不可用，未能截图' : '截图未保存'} · ${escaped(screenshot.reason ?? 'CAPTURE_FAILED')}</p></figure>`;
}

const previewScript = `
  const dialog = document.querySelector('#image-preview');
  const image = dialog.querySelector('img');
  const pager=dialog.querySelector('.pager');
  let photos=[], index=0;
  function show(i){
    index=(i+photos.length)%photos.length;
    image.src=photos[index].src;
    image.alt=photos[index].title;
    pager.hidden=photos.length<2;
    pager.querySelector('output').textContent=(index+1)+' / '+photos.length+' · '+image.alt;
  }
  pager.firstElementChild.onclick=()=>show(index-1);
  pager.lastElementChild.onclick=()=>show(index+1);
  dialog.addEventListener('keydown',e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();show(index+(e.key==='ArrowLeft'?-1:1));}
  });
  for (const button of document.querySelectorAll('button[data-image]')) {
    button.addEventListener('click', () => {
      photos=JSON.parse(button.dataset.gallery);
      show(0);
      dialog.showModal();
    });
  }
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => image.removeAttribute('src'));
`;
export const galleryDialog = `<dialog id="image-preview" aria-label="截图预览"><form method="dialog"><button type="submit" autofocus aria-label="关闭预览" title="关闭预览">×</button><img alt="" /><div class="pager"><button type="button" aria-label="上一张">←</button><output aria-live="polite"></output><button type="button" aria-label="下一张">→</button></div></form></dialog><script>${previewScript}</script>`;
export const galleryStyles = `
  .gallery {
    display: grid;
    grid-template-columns: repeat(auto-fit,minmax(min(100%,195px),230px));
    gap: 12px;
  }
  figure {
    margin: 0;
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
  }
  figure p {
    padding: 0 12px;
    color: var(--muted);
  }
  .photo {position:relative;box-sizing:border-box;
    display: grid;
    gap: 6px;
    justify-items: center;
    width: 100%;
    padding: 12px;
    border: 0;
    color: var(--accent);
    background: #efedf7;
    cursor: zoom-in;
    font: inherit;
    font-size: 12px;
    font-weight: 650;
  }
  .photo:focus-visible, #image-preview button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -3px;
  }
  .photo img {
    display: block;
    max-width: 100%;
    height: 260px;
    object-fit: contain;
    border-radius: 8px;
  }
  #image-preview {
    max-width: min(96vw, 1200px);
    max-height: 94dvh;
    margin: auto;
    padding: 0;
    border: 0;
    border-radius: 8px;
    color: var(--ink);
    background: var(--surface);
  }
  #image-preview::backdrop { background: #171523bf; }
  #image-preview form {
    display: grid;
    justify-items: center;
    gap: 8px;
    padding: 10px;
  }
  #image-preview button {
    justify-self: end;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    cursor: pointer;
    min-width: 36px;
    min-height: 36px;
  }
  #image-preview img { display: block; max-width: 100%; max-height: calc(94dvh - 128px); object-fit: contain; }
  html:has(#image-preview[open]) { overflow: hidden; }
  figcaption {
    display: grid;
    gap: 4px;
    padding: 10px 12px;
    overflow-wrap: anywhere;
  }
  .unavailable {
    background: #faf9f6;
  }

.photo-count{position:absolute;right:8px;top:8px;border-radius:20px;padding:4px 10px;color:white;background:#332962;font:600 12px/1.5 system-ui}
.pager:not([hidden]){display:flex;align-items:center;gap:10px;max-width:88vw}
.pager output{font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:55vw}
`;
export const debugReportScriptHash = [previewScript, reportScript]
  .map((script) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`)
  .join(' ');

function timing(rows: Array<[string, number | undefined]>, label: string) {
  const available = rows.filter(
    (row): row is [string, number] => row[1] !== undefined && Number.isFinite(row[1]),
  );
  if (!available.length) return '';
  const max = Math.max(1, ...available.map(([, ms]) => ms));
  return `<details class="timing"><summary>${escaped(label)}</summary>${available.map(([name, ms]) => `<div class="metric"><span>${name}</span><span class="track"><i style="width:${(100 * ms) / max}%"></i></span><b>${formatDuration(ms)}</b></div>`).join('')}<small>横条按最长分项缩放，重叠耗时不相加。</small></details>`;
}
function caseTiming(item: DebugCaseReport) {
  const p = item.performance;
  return p
    ? timing(
        [
          ['热重启', p.restartMs],
          ['初始化', p.initializeMs],
          ['首个 UI 请求', p.firstUiMs],
          ['首次输入', p.firstInputMs],
          ['UI 预热（并行）', p.probeMs],
          ['截图（累计）', p.screenshotsMs],
          ['恢复', p.restoreMs],
          ['起点验证', p.verifyMs],
        ],
        '耗时明细',
      )
    : '';
}
const clock = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  fractionalSecondDigits: 3,
});
function diagnostics(item: DebugCaseReport) {
  const run = item.run;
  const problem = ['failed', 'error', 'uncertain'].includes(item.status);
  const messages = new Set<string>();
  const events: { at?: number; status: string; title: string; detail?: string; ms?: number }[] = [];
  if (item.skippedReason) messages.add(item.skippedReason);
  if (run) {
    if (run.failure) messages.add(`${run.failure.code} · ${run.failure.message}`);
    for (const [index, step] of (run.steps ?? []).entries()) {
      if (step.status === 'pending' || step.status === 'skipped') continue;
      const title = `第 ${index + 1} 步 · ${step.tool} · ${step.path}${step.target ? ' · ' + step.target : ''}`;
      const detail = step.failure ? `${step.failure.code} · ${step.failure.message}` : undefined;
      if (step.failure || ['failed', 'uncertain'].includes(step.status)) {
        messages.add(title);
        if (detail) messages.add(detail);
        const d = step.failure?.diagnostics;
        if (d) {
          const key = d.selector.key ?? d.selector.testId;
          const last = d.lastObservation;
          messages.add(
            [
              key === undefined ? '' : `Key: ${key}`,
              `条件 ${d.condition}`,
              `超时 ${formatDuration(d.timeoutMs)}`,
              `检查 ${d.attempts} 次`,
            ]
              .filter(Boolean)
              .join(' · '),
          );
          messages.add(
            '最后观测：' +
              [
                last.code,
                last.message,
                ...Object.entries(last)
                  .filter(([, v]) => typeof v === 'boolean')
                  .map(([k, v]) => `${k}=${v}`),
              ]
                .filter(Boolean)
                .join(' · '),
          );
        }
      }
      events.push({ at: step.startedAt, status: step.status, title, detail, ms: step.durationMs });
    }
    for (const check of run.assertions ?? []) {
      if (check.status === 'pending') continue;
      const title = `${check.kind.toUpperCase()} 断言 · ${check.id}`;
      if (check.status === 'failed') messages.add([title, check.message].filter(Boolean).join(' · '));
      events.push({ at: check.finishedAt, status: check.status, title, detail: check.message });
    }
    for (const event of run.events ?? []) {
      if (event.status === 'pending' || event.status === 'skipped') continue;
      events.push({ at: event.finishedAt, status: event.status, title: `WS 事件 · ${event.id}` });
    }
    if (run.cleanup?.status === 'failed') messages.add(`清理失败 · ${run.cleanup.message ?? '未记录原因'}`);
    if (problem && !messages.size) messages.add(run.message || '没有记录具体失败原因');
  }
  if (problem && !messages.size) messages.add('未取得用例运行记录，请查看批次错误及清理状态。');
  events.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  if (run?.startedAt !== undefined)
    events.unshift({ at: run.startedAt, title: '开始执行', status: 'running' });
  if (run?.finishedAt !== undefined)
    events.push({
      at: run.finishedAt,
      title: `执行结束${run.cleanup ? ' · 清理' + (statusText[run.cleanup.status] ?? run.cleanup.status) : ''}`,
      status: run.status,
    });
  return `${messages.size ? `<section class="diagnosis ${problem ? 'problem' : ''}"><div class="row"><strong>${item.status === 'skipped' ? '未执行原因' : item.status === 'uncertain' ? '结果待确认' : item.status === 'cancelled' ? '取消原因' : '失败原因'}</strong><button type="button" data-copy hidden>复制诊断</button></div><div class="reason">${[...messages].map(escaped).join('\n')}</div></section>` : ''}
    ${events.length ? `<h3>执行时间线 <small>脱敏日志</small></h3><ol class="timeline">${events.map((e) => `<li class="event-${escaped(e.status)}"><time>${e.at === undefined ? '时间未记录' : clock.format(e.at)}</time><div><strong>${escaped(e.title)}</strong> <span>${escaped(statusText[e.status] ?? e.status)}${e.ms === undefined ? '' : ' · ' + formatDuration(e.ms)}</span>${e.detail ? `<div>${escaped(e.detail)}</div>` : ''}</div></li>`).join('')}</ol>` : ''}`;
}

/** The same standalone report works on disk and from the project-specific local server. */
export function renderDebugReport(batch: DebugBatchReport, caseIndex?: number) {
  const cases: ReportEntry[] =
    caseIndex === undefined
      ? batch.cases.map((item, index) => ({ item, number: index + 1 }))
      : batch.cases[caseIndex]
        ? [{ item: batch.cases[caseIndex], number: caseIndex + 1 }]
        : [];
  const web = batch.cleanup === 'browser_confirmed' || batch.cases.some((item) => item.browserTarget);
  const cleanup = batch.cleanup === 'unconfirmed' ? '待确认' : batch.cleanup ? '已确认' : '—';
  const title = caseIndex === undefined ? '批次报告' : '用例报告';
  const focus = caseIndex === undefined ? undefined : cases[0]?.item;
  return renderReportPage({
    cases,
    title,
    web,
    focus,
    suiteId: batch.suiteId,
    coldStarts: batch.coldStarts,
    header: `<header><p class="brand">FLUTTER PILOT / ${web ? 'WEB / ' : ''}${title}</p><h1>${escaped(focus?.run?.name ?? focus?.testId ?? batch.suiteId ?? batch.cases[0]?.testId ?? '测试批次')}</h1><div class="row">${statusBadge(focus?.status ?? batch.status)}<p>${escaped(new Date(batch.startedAt).toLocaleString('zh-CN'))} · 批次清理${cleanup}${batch.finishedAt === undefined ? '' : ' · 批次总耗时 ' + formatDuration(batch.finishedAt - batch.startedAt)}</p></div>${batch.failure ? `<p>${escaped(batch.failure)}</p>` : ''}</header>
  ${(batch.cleanupFailures ?? []).map((message) => `<p class="problem">${escaped(message)}</p>`).join('')}
  ${startupTiming(batch.startup)}`,
    links: `<nav class="row links" aria-label="批次文件">${focus ? '<a href="report.html">批次报告</a>' : ''}<a href="batch.json">批次 JSON</a><a href="definition.json">脱敏定义快照</a></nav>
  ${batch.environment ? `<details><summary>设备、SDK 和构建标识</summary><pre>${escaped(JSON.stringify(batch.environment, null, 2))}</pre></details>` : ''}`,
  });
}

export function startupTiming(startup: DebugBatchReport['startup'], label?: string) {
  return startup
    ? timing(
        [
          ['批次校验', startup.validationMs],
          ['设备与环境', startup.deviceMs],
          ['Flutter 启动', startup.launchMs],
          ['VM 连接', startup.connectMs],
          ['接入后准备', startup.setupMs],
        ],
        label ? '批次启动耗时 · ' + label : '批次启动耗时',
      )
    : '';
}

// The navigation index spans the whole page; evidence numbering restarts in each batch.
export interface ReportEntry {
  item: DebugCaseReport;
  number: number;
  name?: string;
  durationMs?: number;
  fileNumber?: number;
  directory?: string;
  supplementalHtml?: string;
}
export function renderReportPage({
  cases,
  title,
  header,
  links,
  web = false,
  focus,
  suiteId,
  coldStarts,
  quick = false,
  dashboard = false,
  summaryMetrics,
}: {
  cases: ReportEntry[];
  title: string;
  header: string;
  links: string;
  web?: boolean;
  focus?: DebugCaseReport;
  suiteId?: string;
  coldStarts?: number;
  quick?: boolean;
  dashboard?: boolean;
  summaryMetrics?: { label: string; value: string }[];
}) {
  const failed = cases.filter(({ item }) => item.status === 'failed' || item.status === 'error').length;
  const uncertain = cases.filter(({ item }) => item.status === 'uncertain').length;
  const durations = cases
    .flatMap(({ item, durationMs = item.run?.durationMs }) => (durationMs === undefined ? [] : [durationMs]))
    .sort((a, b) => a - b);
  const average = durations.length
    ? durations.reduce((total, ms) => total + ms, 0) / durations.length
    : undefined;
  const p95 = durations[Math.ceil(durations.length * 0.95) - 1];
  const slowest = durations.at(-1);
  const passed = cases.filter(({ item }) => item.status === 'passed').length;
  const screenshots = cases.reduce(
    (total, { item }) =>
      total +
      (item.screenshotCount ?? item.screenshots?.filter(({ status }) => status === 'saved').length ?? 0),
    0,
  );
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${quick ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none';img-src file:;script-src ${debugReportScriptHash};style-src 'unsafe-inline'">` : ''}<title>Flutter Pilot · ${title}</title><style>
  :root {
    color-scheme: light;
    --ink: #191929;
    --muted: #56586b;
    --border: #dedee8;
    --accent: #4e37b9;
    --surface: #fff;
  }
  * {
    box-sizing: border-box;
  }
  body {
    margin: 0;
    background: #f5f5fa;
    color: var(--ink);
    font: 15px/1.55 Inter,system-ui,sans-serif;
  }
  main {
    max-width: 1120px;
    margin: auto;
    padding: clamp(16px,4vw,48px);
  }
  header {
    background: #211941;
    color: #fff;
    padding: clamp(20px,4vw,42px);
    border-radius: 20px;
  }
  header p {
    margin: 0;
    color: #dfd8fa;
  }
  h1 {
    font-size: clamp(24px,4vw,40px);
    line-height: 1.15;
    margin: 10px 0;
    overflow-wrap: anywhere;
  }
  h2 {
    margin: 0;
    font-size: 19px;
    overflow-wrap: anywhere;
  }
  h3 {
    font-size: 14px;
    margin: 20px 0 10px;
  }
  .brand,.label {
    font-size: 12px;
    font-weight: 650;
    letter-spacing: .05em;
  }
  .stats {
    display: grid;
    grid-template-columns: repeat(3,1fr);
    gap: 10px;
    margin: 20px 0;
  }
  .stat,article {
    padding: clamp(12px,3vw,24px);
    border: 1px solid var(--border);
    border-radius: 16px;
    background: var(--surface);
  }
  .stat strong {
    display: block;
    font-size: clamp(20px,3vw,32px);
  }
  .stat span,small {
    color: var(--muted);
    font-size: 12px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }
  .links {
    gap: 12px;
    margin: 12px 0 0;
  }
  .cases {
    display: grid;
    min-width: 0;
    grid-template-columns: minmax(0,1fr);
    gap: 14px;
    margin-top: 16px;
    align-items: start;
  }
  article {
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .badge {
    display: inline-flex;
    font-size: 12px;
    font-weight: 680;
    border-radius: 999px;
    padding: 3px 9px;
    color: #583510;
    background: #fff0cf;
    white-space: nowrap;
  }
  .passed {
    background: #def7ec;
    color: #0d6247;
  }
  .failed,.error {
    background: #fde7ea;
    color: #993140;
  }
  .skipped,.cancelled {
    background: #eeedf5;
    color: #4e4e66;
  }
  a {
    color: var(--accent);
    text-underline-offset: 3px;
  }
  a:focus-visible,summary:focus-visible {
    outline: 2px solid #7051df;
    outline-offset: 4px;
  }
  ${galleryStyles}
  summary {
    cursor: pointer;
    color: var(--muted);
    font-weight: 650;
  }
  details {
    margin-top: 14px;
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    padding: 12px;
    background: #f5f5fa;
    border-radius: 10px;
  }
  .muted {
    color: var(--muted);
  }
  .report-panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: clamp(14px, 3vw, 24px);
    margin: 16px 0;
  }
  .findings {list-style: none; padding: 0;}
  .findings li {padding: 10px 0; border-bottom: 1px solid var(--border);}
  .table-scroll {overflow-x: auto;}
  ${reportStyles}
  </style></head><body><main>${header}
  ${durations.length > 1 ? `<div class="row metrics"><span>单例平均 <b>${formatMetric(average)}</b></span><span>P95 <b>${formatMetric(p95)}</b></span><span>最慢 <b>${formatMetric(slowest)}</b></span></div>` : ''}
  ${
    summaryMetrics
      ? summaryMetrics.length
        ? `<div class="stats">${summaryMetrics.map(({ label, value }) => `<div class="stat"><strong>${escaped(value)}</strong><span>${escaped(label)}</span></div>`).join('')}</div>`
        : ''
      : `<div class="stats"><div class="stat"><strong>${passed}/${cases.length}</strong><span>用例通过</span></div><div class="stat">${web || dashboard ? `<strong>${failed} / ${uncertain}</strong><span>失败 / 待确认</span>` : `<strong>${coldStarts ?? '—'}</strong><span>批次 App 冷启动</span>`}</div><div class="stat"><strong>${screenshots}</strong><span>截图证据</span></div></div>`
  }
  ${links}
  ${!focus && cases.length ? reportControls : ''}
  <div class="workspace">${!focus && cases.length ? `<nav hidden class="case-nav" aria-label="用例导航">${cases.map(({ item, number, name = item.run?.name, durationMs = item.run?.durationMs }) => `<button type="button" data-index="${number}" data-status="${escaped(item.status)}" data-ms="${durationMs ?? ''}" aria-controls="case-${number}"><span class="row"><small>#${number} · ${escaped(item.suiteId ?? suiteId ?? item.testId)}</small>${statusBadge(item.status)}</span><strong>${escaped(name ?? item.testId)}</strong><small>${escaped(item.testId)}${durationMs === undefined ? '' : ' · ' + formatDuration(durationMs)}</small></button>`).join('')}</nav>` : ''}
  <div class="cases">${cases
    .map(
      ({
        item,
        number,
        name = item.run?.name,
        durationMs = item.run?.durationMs,
        fileNumber = number,
        directory = '',
        supplementalHtml = '',
      }) => {
        const gallery = screenshotGallery(item.screenshots, fileNumber, web, (file) => directory + file);
        const prefix = escaped(directory + fileNumber);
        return `<article id="case-${number}"><div class="row"><small>#${number} · ${escaped(item.suiteId ?? suiteId ?? '')} / ${escaped(item.testId)}</small>${statusBadge(item.status)}</div><h2>${escaped(name ?? item.testId)}</h2>
      <div class="row">${durationMs === undefined ? '' : '<span class="duration">用例耗时 <b>' + formatDuration(durationMs) + '</b></span>'}${item.isolationMode ? `<small>隔离 ${escaped(item.isolationMode)}</small>` : ''}</div>
      ${diagnostics(item)}${caseTiming(item)}${supplementalHtml}
    ${dashboard ? '' : `<h3>截图证据</h3>${gallery ? `<div class="gallery">${gallery}</div><p class="muted">截图在检查点之后采集，业务断言详情见逐例记录。</p>` : item.screenshotCount ? `<p class="muted">共 ${item.screenshotCount} 张，打开逐例 HTML 查看。</p>` : item.status === 'skipped' ? '<p class="muted">用例未执行，未采集截图。</p>' : '<p class="muted">本例没有保存截图。</p>'}`}
    ${item.skippedScreenshots ? `<p class="muted">超过单例截图上限，省略 ${item.skippedScreenshots} 个检查点。</p>` : ''}
    ${!dashboard && (quick ? directory : item.run || item.skippedReason) ? `<nav class="row links" aria-label="逐例文件">${focus ? '' : `<a href="${prefix}.html">逐例 HTML</a>`}<a href="${prefix}.json">逐例 JSON</a>${web && !item.failureTrace ? '' : `<a href="${prefix}.jsonl">日志</a>`}${item.http ? `<a href="${prefix}.evidence.json">网络证据</a>` : ''}</nav>` : ''}
    ${focus ? `<details><summary>逐例记录</summary><pre>${escaped(JSON.stringify(item, null, 2))}</pre></details>` : ''}</article>`;
      },
    )
    .join('')}</div></div>
  </main>${screenshots ? galleryDialog : ''}<script type="text/javascript">${reportScript}</script></body></html>`;
}

function formatMetric(ms?: number) {
  return ms === undefined ? '—' : formatDuration(ms);
}
