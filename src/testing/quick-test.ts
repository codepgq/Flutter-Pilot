import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { prepareTestSimulator } from '../../scripts/test-simulator.cjs';
import { DeviceLease } from '../automation/lease';
import { readText, safePath, SceneFiles } from '../scene-files';
import { debugBatch, startDebugBatch } from './debug-client';
import {
  debugBatchId,
  escaped,
  screenshotGallery,
  galleryDialog,
  galleryStyles,
  debugReportScriptHash,
  readDebugReportFile,
  type DebugScreenshot,
} from './debug-report';
import { readDebugProject, type DebugBatchReport } from './debug-runner';

import {
  formatDuration,
  modeNames,
  quickMode,
  type QuickMode,
  type QuickSuite,
  type QuickCase,
} from './quick-modes';
const suiteList = z.array(z.string().min(1)).min(1).max(100);
export function quickGroups(raw: string | undefined, available: string[]) {
  if (raw === undefined && available.length !== 1)
    throw Error('请在 .flutter-pilot/quick-test.json 的 suites 数组中指定业务套件。');
  const config =
    raw === undefined
      ? { suites: available }
      : z
          .object({ suites: suiteList, functional: suiteList.optional(), selfCheck: suiteList.optional() })
          .strict()
          .parse(JSON.parse(raw));
  if (config.functional && config.selfCheck)
    throw Error('quick-test.json 中 functional 和 selfCheck 只能配置一个。');
  const business = config.suites;
  const selfCheck = config.functional ?? config.selfCheck ?? [];
  const all = [...selfCheck, ...business];
  if (new Set(all).size !== all.length || all.some((id) => !available.includes(id)))
    throw Error('一键测试包含重复或不存在的套件，请检查 quick-test.json。');
  return { business, selfCheck, all };
}
export async function saveBusinessSuites(
  root: string,
  original: string | undefined,
  available: string[],
  suites: string[],
) {
  if (!suites.length) throw Error('请至少选择一个业务套件。');
  const text =
    JSON.stringify({ ...(original === undefined ? {} : JSON.parse(original)), suites }, null, 2) + '\n';
  quickGroups(text, available);
  if (Buffer.byteLength(text) > 65536) throw Error('quick-test.json 超过 64 KiB。');
  await new SceneFiles(root).locked(async () => {
    const file = await safePath(root, 'quick-test.json');
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, text, { flag: 'wx', mode: 0o600 });
      if ((await readText(root, 'quick-test.json', 65536)) !== original)
        throw Error('批量测试配置已更改，请重新选择。');
      await rename(temp, file);
    } finally {
      await rm(temp, { force: true });
    }
  });
}

export function quickPlan(raw: string | undefined, available: string[], mode: QuickMode = 'business') {
  return requireQuickSuites(quickGroups(raw, available), quickMode(mode));
}
function requireQuickSuites(groups: ReturnType<typeof quickGroups>, mode: QuickMode) {
  if (mode !== 'business' && !groups.selfCheck.length)
    throw Error('请先在 quick-test.json 中配置 functional 功能验证套件。');
  return groups[mode];
}
export function quickTimeline(
  project: Awaited<ReturnType<typeof readDebugProject>>,
  groups: ReturnType<typeof quickGroups>,
  mode: QuickMode,
): QuickSuite[] {
  const names = new Map(project.tests.tests.map((test) => [test.id, test.name]));
  return requireQuickSuites(groups, mode).map((suite) => {
    const definition = project.config.suites.find((item) => item.id === suite)!;
    return {
      suite,
      stage: groups.selfCheck.includes(suite) ? 'selfCheck' : 'business',
      cases: definition.cases.map((item) => {
        const testId = typeof item === 'string' ? item : item.testId;
        return { testId, name: names.get(testId), status: 'pending' };
      }),
    };
  });
}
interface Row extends QuickSuite {
  evidence?: (DebugScreenshot[] | undefined)[];
  timing?: string;
  offset?: number;
  id?: string;
  status: string;
  file?: string;
  cleanup?: string;
}
export function caseProgress(planned: QuickCase[], report: DebugBatchReport, done: boolean): QuickCase[] {
  return planned.map((item, index) => {
    const actual = report.cases[index];
    if (!actual || actual.testId !== item.testId) return item;
    const failure = actual.run?.failure;
    const status =
      !done && actual.status === 'skipped'
        ? index === report.activeIndex
          ? 'running'
          : 'pending'
        : actual.status;
    const reason = failure
      ? failure.code + ' · ' + failure.message
      : (actual.skippedReason ??
        (['failed', 'error', 'uncertain', 'cancelled'].includes(status)
          ? (report.failure ?? '运行器未返回具体原因')
          : undefined));
    return {
      testId: item.testId,
      name: actual.run?.name ?? item.name,
      status,
      reason,
      startedAt: actual.run?.startedAt,
      durationMs: actual.run?.durationMs,
    };
  });
}
const statusLabel = (status: string) =>
  (
    ({
      passed: '通过',
      failed: '未通过',
      error: '运行错误',
      skipped: '未执行',
      uncertain: '待确认',
      cancelled: '已取消',
    }) as Record<string, string>
  )[status] ?? status;
function batchTiming(report: DebugBatchReport) {
  const startup = report.startup;
  if (!startup) return;
  const total = (field: 'restartMs' | 'initializeMs' | 'firstUiMs' | 'screenshotsMs') =>
    formatDuration(report.cases.reduce((sum, item) => sum + (item.performance?.[field] ?? 0), 0));
  const phases = [
    ['校验', startup.validationMs],
    ['设备与环境', startup.deviceMs],
    ['Flutter 启动', startup.launchMs],
    ['VM 连接', startup.connectMs],
    ['接入后准备', startup.setupMs],
  ] as const;
  const launch = phases.flatMap(([name, ms]) => (ms === undefined ? [] : [name + ' ' + formatDuration(ms)]));
  return `批次启动 · ${launch.join(' · ')}。用例累计 · 热重启 ${total('restartMs')} · 初始化 ${total('initializeMs')} · 首个 UI 请求 ${total('firstUiMs')} · 截图 ${total('screenshotsMs')}`;
}

function quickScreenshots(row: Row, index: number) {
  if (!row.file) return '';
  const number = (row.offset ?? 0) + index + 1;
  const folder = dirname(row.file);
  const cards = screenshotGallery(
    row.evidence?.[index],
    number,
    false,
    (file) => pathToFileURL(join(folder, file)).href,
  );
  return cards ? '<div class="gallery">' + cards + '</div>' : '';
}

export function renderQuickReport(
  rows: Row[],
  excluded: string[],
  message: string,
  mode: QuickMode = 'business',
  durationMs?: number,
) {
  const cases = rows.flatMap((r) => r.cases);

  function summary(list: typeof cases) {
    return `<strong>${list.filter((c) => c.status === 'passed').length} / ${list.length} 次执行通过 · ${new Set(list.map((c) => c.testId)).size} 条不同用例</strong>`;
  }
  const blocks = rows
    .map((row, i) => {
      const heading =
        mode === 'all' && row.stage && row.stage !== rows[i - 1]?.stage
          ? `<h2>${modeNames[row.stage]}</h2>${summary(rows.filter((r) => r.stage === row.stage).flatMap((r) => r.cases))}`
          : '';
      const timing = row.timing ? `<p>${escaped(row.timing)}</p>` : '';
      const items = row.cases
        .map((item, index) => {
          const label = escaped(item.name || item.testId);
          const link = row.file
            ? `<a href="${escaped(pathToFileURL(join(dirname(row.file), `${(row.offset ?? 0) + index + 1}.html`)).href)}">${label}</a>`
            : label;
          return `<li><b class="${escaped(item.status)}">${escaped(statusLabel(item.status))}</b>${link}${item.durationMs === undefined ? '' : ' · ' + formatDuration(item.durationMs)}${item.reason ? '<p>' + escaped(item.reason) + '</p>' : ''}${quickScreenshots(row, index)}</li>`;
        })
        .join('');
      const detail = row.file
        ? `<a href="${escaped(pathToFileURL(row.file).href)}">批次详情与截图 →</a>`
        : '';
      const cleanup = ['machine_confirmed', 'simulator_confirmed'].includes(row.cleanup ?? '')
        ? '清理已确认'
        : '清理未确认';
      return `${heading}${timing}<section><h2>${escaped(row.suite)} · ${escaped(statusLabel(row.status))}</h2>${row.reason ? '<p>' + escaped(row.reason) + '</p>' : ''}<ol>${items}</ol>${detail} <small>${row.id ? cleanup : ''}</small></section>`;
    })
    .join('');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';img-src file:;script-src ${debugReportScriptHash};style-src 'unsafe-inline'"><title>Flutter Pilot · 回归报告</title><style>
  :root{--surface:white;--ink:#192b40;--accent:#5236c2;--border:#dedbea;--muted:#566379}${galleryStyles}
  body{margin:42px auto;padding:0 20px;max-width:840px;background:#f4f6fa;color:#192b40;font:16px/1.6 system-ui}
  section{background:white;padding:18px 24px;margin:16px 0;border-radius:12px}h2{font-size:18px;margin:0}p{overflow-wrap:anywhere}a{color:#1457ad;text-underline-offset:4px}small{color:#566379}li{padding:5px 0}b{color:#9d3b17;margin-right:14px}b.passed{color:#107452}
  </style><small>FLUTTER PILOT · ${escaped(new Date().toLocaleString('zh-CN'))}</small><h1>${modeNames[mode]}报告</h1><p>${escaped(message)}</p>${durationMs === undefined ? '' : '<strong>总耗时 ' + formatDuration(durationMs) + '</strong>'}
  ${mode === 'all' ? '' : summary(cases)}${blocks}
  <p>本次范围外的用例 · ${escaped(excluded.join('、') || '无')}</p>${rows.some((row) => row.evidence?.some((shots) => shots?.some((shot) => shot.status === 'saved'))) ? galleryDialog : ''}</html>`;
}
export function canContinue(report: DebugBatchReport) {
  return (
    ['passed', 'failed', 'error'].includes(report.status) &&
    ['machine_confirmed', 'simulator_confirmed'].includes(report.cleanup ?? '') &&
    !report.cleanupFailures?.length &&
    report.cases.length > 0 &&
    report.cases.every(
      (item) =>
        item.status === 'passed' ||
        (['failed', 'error'].includes(item.status) && item.run?.cleanup.status === 'completed'),
    )
  );
}
export function confirmed(report: DebugBatchReport) {
  return (
    report.status === 'passed' && canContinue(report) && report.cases.every((c) => c.status === 'passed')
  );
}
export async function runQuickTest(workspace: string, entry: string, id: string, requestedMode?: unknown) {
  const startedAt = Date.now();
  let durationMs: number | undefined;
  const mode = quickMode(requestedMode);
  if (!debugBatchId.test(id)) throw Error('无效的一键测试 ID');
  const project = join(workspace, '.flutter-pilot');
  const dir = await safePath(project, `reports/quick-${id}`, true);
  await mkdir(dir, { mode: 0o700 });
  const lease = new DeviceLease(join(project, 'reports', '.quick-locks'));
  const progress = async (message: string, done = false, passed = false) => {
    await writeFile(
      join(dir, 'progress.tmp'),
      JSON.stringify({
        message,
        done,
        passed,
        startedAt,
        durationMs,
        timeline: rows.map(({ suite, stage, cases, reason }) => ({ suite, stage, cases, reason })),
      }),
      { mode: 0o600 },
    );
    await rename(join(dir, 'progress.tmp'), join(dir, 'progress.json'));
  };
  const rows: Row[] = [];
  let excluded: string[] = [];
  let message = '正在检查测试配置';
  let passed = false;
  try {
    await progress(message);
    await lease.acquire('quick');
    const definition = await readDebugProject(workspace);
    const { config, tests } = definition;
    const groups = quickGroups(
      await readText(project, 'quick-test.json', 65536),
      config.suites.map((s) => s.id),
    );
    for (const suite of quickTimeline(definition, groups, mode)) rows.push({ ...suite, status: 'skipped' });
    const selected = new Set(rows.flatMap((r) => r.cases.map((c) => c.testId)));
    excluded = tests.tests.filter((t) => !selected.has(t.id)).map((t) => t.id);
    await progress('正在准备 Flutter Pilot Test');
    const deviceId = await prepareTestSimulator(config.device);
    const business = rows.filter((row) => row.stage === 'business');
    const batches = rows.filter((row) => row.stage === 'selfCheck').map((row) => [row]);
    if (business.length) batches.push(business);
    for (const group of batches) {
      const suiteIds = group.map((row) => row.suite);
      const selection = group.length === 1 ? { suiteId: suiteIds[0] } : { suiteIds };
      const label = modeNames[group[0].stage!] + ' · ' + group[0].suite;
      const planned = group.flatMap((row) => row.cases);
      await progress(label + ' · 启动中');
      const batch = await startDebugBatch(
        { workspace, entry, node: process.execPath },
        { ...selection, deviceId, continueOnError: true },
      );
      let offset = 0;
      for (const row of group) {
        row.id = batch.batchId;
        row.status = '结果未确认';
        row.offset = offset;
        offset += row.cases.length;
      }
      let offline = 0;
      for (;;) {
        const state = await debugBatch(workspace, batch.batchId).catch(() => undefined);
        if (state?.reportPath || (state?.live && state.report.status !== 'queued')) {
          const report: DebugBatchReport = state.report;
          const done = !!state.reportPath;
          if (
            report.device.toLowerCase() !== deviceId.toLowerCase() ||
            report.cases.length !== planned.length ||
            group.some((row) =>
              row.cases.some((item, i) => {
                const actual = report.cases[row.offset! + i];
                return actual?.testId !== item.testId || (actual.suiteId ?? report.suiteId) !== row.suite;
              }),
            )
          )
            throw Error('实际批次与计划不一致，已停止。');
          const cases = caseProgress(planned, report, done);
          for (const row of group) {
            row.cases = cases.slice(row.offset!, row.offset! + row.cases.length);
            if (!done) continue;
            if (row === group[0]) row.timing = batchTiming(report);
            row.file = state.reportPath;
            row.evidence = [];
            for (const [i, item] of row.cases.entries()) {
              const pos = row.offset! + i;
              const actual = report.cases[pos];
              let shots = actual.screenshots;
              // Large batches keep only counts in the index. Match the exact execution before attaching files.
              if (!shots && actual.screenshotCount !== undefined && row.file) {
                const saved = await readDebugReportFile<DebugBatchReport['cases'][number]>(
                  join(dirname(row.file), String(pos + 1) + '.json'),
                ).catch(() => undefined);
                if (
                  saved?.occurrence &&
                  saved.occurrence === actual.occurrence &&
                  saved.testId === item.testId
                )
                  shots = saved.screenshots;
              }
              row.evidence.push(shots);
            }
            row.cleanup = report.cleanup;
            row.status =
              canContinue(report) && !report.failure && row.cases.every((item) => item.status === 'passed')
                ? 'passed'
                : report.status;
            row.reason = [report.failure, ...(report.cleanupFailures ?? [])].filter(Boolean).join(' · ');
          }
          if (done) {
            if (!canContinue(report))
              throw Error(label + ' · ' + (group[0].reason || '批次中断或清理未确认，后续套件未执行。'));
            break;
          }
        }
        if (!state?.live && ++offline >= 15)
          throw Error(`${label} 运行状态未确认。请核对批次 ${batch.batchId}，不要重复运行。`);
        if (state?.live) offline = 0;
        const index = state?.report.activeIndex;
        const current = group.find((row) => index !== undefined && index < row.offset! + row.cases.length);
        await progress(
          index === undefined || !current
            ? label + (state?.report.status === 'queued' ? ' · 排队中' : ' · 准备中')
            : `${modeNames[current.stage!]} · ${rows.indexOf(current) + 1}/${rows.length} · ${current.suite} · ${index - current.offset! + 1}/${current.cases.length} ${planned[index].testId}`,
        );
        await delay(1000);
      }
    }
    const failed = rows.flatMap((row) => row.cases).filter((item) => item.status !== 'passed').length;
    passed = rows.every((row) => row.status === 'passed') && failed === 0;
    message = passed
      ? rows.length + ' 个套件全部通过，清理已确认'
      : '测试结束 · ' + failed + ' 次执行未通过，清理已确认';
  } catch (error) {
    message = error instanceof Error ? error.message : '测试环境异常';
    for (const row of rows) {
      for (const item of row.cases) {
        if (item.status !== 'pending' && item.status !== 'running') continue;
        item.status = item.status === 'running' ? 'uncertain' : 'skipped';
        item.reason = message;
      }
    }
  } finally {
    await lease.release();
  }
  const file = join(dir, 'report.html');
  durationMs = Date.now() - startedAt;
  await writeFile(file, renderQuickReport(rows, excluded, message, mode, durationMs), {
    mode: 0o600,
    flag: 'wx',
  });
  await progress(message, true, passed);
  return { file, passed, message };
}
