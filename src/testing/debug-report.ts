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
  return { ...summarizeDebugCase(item), screenshots: item.screenshots };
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
  running: '运行中',
  passed: '通过',
  failed: '未通过',
  error: '运行错误',
  uncertain: '结果待确认',
  cancelled: '已取消',
  skipped: '未执行',
};
const statusBadge = (status: string) =>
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
export const debugReportScriptHash = `'sha256-${createHash('sha256').update(previewScript).digest('base64')}'`;

/** The same standalone report works on disk and from the project-specific local server. */
export function renderDebugReport(batch: DebugBatchReport, caseIndex?: number) {
  const cases =
    caseIndex === undefined
      ? batch.cases.map((item, index) => ({ item, number: index + 1 }))
      : batch.cases[caseIndex]
        ? [{ item: batch.cases[caseIndex], number: caseIndex + 1 }]
        : [];
  const web = batch.cleanup === 'browser_confirmed' || batch.cases.some((item) => item.browserTarget);
  const failed = cases.filter(({ item }) => item.status === 'failed' || item.status === 'error').length;
  const uncertain = cases.filter(({ item }) => item.status === 'uncertain').length;
  const durations = cases
    .flatMap(({ item }) => (item.run?.durationMs === undefined ? [] : [item.run.durationMs]))
    .sort((a, b) => a - b);
  const average = durations.length
    ? durations.reduce((total, ms) => total + ms, 0) / durations.length
    : undefined;
  const p95 = durations[Math.ceil(durations.length * 0.95) - 1];
  const slowest = durations.at(-1);
  const cleanup = batch.cleanup === 'unconfirmed' ? '待确认' : batch.cleanup ? '已确认' : '—';
  const passed = cases.filter(({ item }) => item.status === 'passed').length;
  const screenshots = cases.reduce(
    (total, { item }) =>
      total +
      (item.screenshotCount ?? item.screenshots?.filter(({ status }) => status === 'saved').length ?? 0),
    0,
  );
  const title = caseIndex === undefined ? '批次报告' : '用例报告';
  const focus = caseIndex === undefined ? undefined : cases[0]?.item;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Flutter Pilot · ${title}</title><style>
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
    grid-template-columns: repeat(auto-fit,minmax(min(100%,290px),1fr));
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
  </style></head><body><main><header><p class="brand">FLUTTER PILOT / ${web ? 'WEB / ' : ''}${title}</p><h1>${escaped(focus?.run?.name ?? focus?.testId ?? batch.suiteId ?? batch.cases[0]?.testId ?? '测试批次')}</h1><div class="row">${statusBadge(focus?.status ?? batch.status)}<p>${escaped(new Date(batch.startedAt).toLocaleString('zh-CN'))} · 批次清理${cleanup}${batch.finishedAt === undefined ? '' : ' · 批次总耗时 ' + formatDuration(batch.finishedAt - batch.startedAt)}</p></div>${batch.failure ? `<p>${escaped(batch.failure)}</p>` : ''}</header>
  ${batch.startup ? `<p>批次校验 ${formatDuration(batch.startup.validationMs)} · 设备与环境 ${formatMetric(batch.startup.deviceMs)} · Flutter 启动 ${formatMetric(batch.startup.launchMs)} · VM 连接 ${formatMetric(batch.startup.connectMs)} · 接入后准备 ${formatMetric(batch.startup.setupMs)}</p>` : ''}
  ${durations.length > 1 ? `<p>单例平均 ${formatMetric(average)} · P95 ${formatMetric(p95)} · 最慢 ${formatMetric(slowest)}</p>` : ''}
  <div class="stats"><div class="stat"><strong>${passed}/${cases.length}</strong><span>用例通过</span></div><div class="stat">${web ? `<strong>${failed} / ${uncertain}</strong><span>失败 / 待确认</span>` : `<strong>${batch.coldStarts}</strong><span>批次 App 冷启动</span>`}</div><div class="stat"><strong>${screenshots}</strong><span>截图证据</span></div></div>
  <nav class="row links" aria-label="批次文件">${focus ? '<a href="report.html">批次报告</a>' : ''}<a href="batch.json">批次 JSON</a><a href="definition.json">脱敏定义快照</a></nav>
  ${batch.environment ? `<details><summary>设备、SDK 和构建标识</summary><pre>${escaped(JSON.stringify(batch.environment, null, 2))}</pre></details>` : ''}
  <div class="cases">${cases
    .map(({ item, number }) => {
      const gallery = screenshotGallery(item.screenshots, number, web);
      return `<article><div class="row"><h2>${escaped(item.run?.name ?? item.testId)}</h2>${statusBadge(item.status)}${item.run?.durationMs === undefined ? '' : '<span>用例耗时 ' + formatDuration(item.run.durationMs) + '</span>'}</div>
    ${web ? `<small>${escaped(item.testId)}</small>` : ''}
    ${item.performance ? `<p>热重启 ${formatMetric(item.performance.restartMs)} · 初始化 ${formatMetric(item.performance.initializeMs)} · 首个 UI 操作 ${formatMetric(item.performance.firstUiMs)} · 首次输入 ${formatMetric(item.performance.firstInputMs)} · UI 预热（并行）${formatMetric(item.performance.probeMs)} · 截图（累计）${formatMetric(item.performance.screenshotsMs)}</p>` : ''}
    ${item.isolationMode ? `<p>隔离 ${item.isolationMode} · 恢复 ${formatMetric(item.performance?.restoreMs)} · 起点验证 ${formatMetric(item.performance?.verifyMs)}</p>` : ''}
    ${item.run?.steps?.length ? `<details><summary>步骤耗时</summary><ol>${item.run.steps.map((step) => `<li>${escaped(step.path)} · ${escaped(step.tool)} · ${step.durationMs === undefined ? '—' : formatDuration(step.durationMs)}</li>`).join('')}</ol></details>` : ''}
    ${item.run?.failure ? `<p>${escaped(item.run.failure.code)} · ${escaped(item.run.failure.message)}</p>` : ''}
    <h3>截图证据</h3>${gallery ? `<div class="gallery">${gallery}</div><p class="muted">截图在检查点之后采集，业务断言详情见逐例记录。</p>` : item.screenshotCount ? `<p class="muted">共 ${item.screenshotCount} 张，打开逐例 HTML 查看。</p>` : item.status === 'skipped' ? '<p class="muted">用例未执行，未采集截图。</p>' : '<p class="muted">本例没有保存截图。</p>'}
    ${item.skippedScreenshots ? `<p class="muted">超过单例截图上限，省略 ${item.skippedScreenshots} 个检查点。</p>` : ''}
    ${item.run || item.skippedReason ? `<nav class="row links" aria-label="逐例文件">${focus ? '' : `<a href="${number}.html">逐例 HTML</a>`}<a href="${number}.json">逐例 JSON</a>${web && !item.failureTrace ? '' : `<a href="${number}.jsonl">日志</a>`}${item.http ? `<a href="${number}.evidence.json">网络证据</a>` : ''}</nav>` : ''}
    ${focus ? `<details><summary>逐例记录</summary><pre>${escaped(JSON.stringify(item, null, 2))}</pre></details>` : ''}</article>`;
    })
    .join('')}</div>
  </main>${screenshots ? galleryDialog : ''}</body></html>`;
}

function formatMetric(ms?: number) {
  return ms === undefined ? '—' : formatDuration(ms);
}
