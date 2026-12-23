import { caseFilters, members, selectedMembers, batchSubset, type CaseFilters } from './business-selection';
import { createHash, randomUUID } from 'node:crypto';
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
  renderReportPage,
  startupTiming,
  statusBadge,
  summarizeDebugCaseForHtml,
  type ReportEntry,
  readDebugReportFile,
} from './debug-report';
import { listTestDefinitions, readDebugProject, type DebugBatchReport } from './debug-runner';

import {
  formatDuration,
  modeNames,
  quickMode,
  type BusinessPickerData,
  type QuickMode,
  type QuickSuite,
  type QuickCase,
} from './quick-modes';
const suiteList = z.array(z.string().min(1)).min(1).max(100);
export function quickGroups(raw: string | undefined, available: string[], editing = false) {
  if (!editing && raw === undefined && available.length !== 1)
    throw Error('请在 .flutter-pilot/quick-test.json 的 suites 数组中指定业务套件。');
  const config =
    raw === undefined
      ? {
          suites: available.length === 1 ? available : [],
          caseFilters: undefined,
          functional: undefined,
          selfCheck: undefined,
        }
      : z
          .object({
            caseFilters: caseFilters.optional(),
            suites: suiteList,
            functional: suiteList.optional(),
            selfCheck: suiteList.optional(),
          })
          .strict()
          .parse(JSON.parse(raw));
  if (config.functional && config.selfCheck)
    throw Error('quick-test.json 中 functional 和 selfCheck 只能配置一个。');
  const business = config.suites;
  const selfCheck = config.functional ?? config.selfCheck ?? [];
  const all = [...selfCheck, ...business];
  if (
    new Set(all).size !== all.length ||
    (!editing && all.some((id) => !available.includes(id))) ||
    selfCheck.some((id) => !available.includes(id))
  )
    throw Error('一键测试包含重复或不存在的套件，请检查 quick-test.json。');
  const filters = config.caseFilters;
  if (
    filters &&
    (new Set(filters.map((f) => f.suite)).size !== filters.length ||
      filters.some((f) => !business.includes(f.suite) || new Set(f.keys).size !== f.keys.length))
  )
    throw Error('请检查 quick-test.json 中 caseFilters 的套件和重复用例。');
  return { business, selfCheck, all, ...(filters?.length ? { filters } : {}) };
}

type Library = Awaited<ReturnType<typeof listTestDefinitions>>;
export function businessPicker(library: Library, raw?: string): BusinessPickerData {
  const available = library.suites.map((s) => s.id);
  if (new Set(available).size !== available.length) throw Error('套件 ID 重复，请检查测试配置。');
  const { business, selfCheck, filters } = quickGroups(raw, available, true);
  const order = [...new Set([...business, ...available])].filter(
    (id) => !selfCheck.includes(id) && available.includes(id),
  );
  const names = new Map(library.tests.map((t) => [t.id, t.name]));
  const grouped = new Set(library.suites.flatMap((s) => members(s.cases).map((m) => m.testId)));
  const stale = business.filter((id) => !available.includes(id));
  const batches = order.map((id) => {
    const suite = library.suites.find((s) => s.id === id)!;
    const keys = filters?.find((f) => f.suite === id)?.keys;
    const cases = members(suite.cases).map(({ key, testId }) => ({
      key,
      testId,
      name: names.get(testId) ?? testId,
      selected: business.includes(id) && (!keys || keys.includes(key)),
    }));
    if (keys && keys.length !== cases.filter((c) => c.selected).length) stale.push(id);
    return { id, cases };
  });
  return {
    revision: createHash('sha256')
      .update(JSON.stringify([raw, library.suites, library.tests]))
      .digest('hex'),
    batches,
    warning: stale.length ? '以下批次或已选用例已移除，请核对后保存：' + stale.join('、') : undefined,
    ungrouped: library.tests.filter((t) => !grouped.has(t.id)).map((t) => ({ testId: t.id, name: t.name })),
  };
}
export function pickerSelection(data: BusinessPickerData, input: unknown) {
  const selections = caseFilters.parse(input);
  const filters: CaseFilters = [],
    suites: string[] = [];
  for (const batch of data.batches) {
    const pick = selections.find((s) => s.suite === batch.id);
    if (!pick) continue;
    const keys = batch.cases.filter((c) => pick.keys.includes(c.key)).map((c) => c.key);
    if (keys.length !== pick.keys.length) throw Error('用例已变更，请重新选择。');
    suites.push(batch.id);
    if (keys.length !== batch.cases.length) filters.push({ suite: batch.id, keys });
  }
  if (!suites.length || suites.length !== selections.length) throw Error('请选择有效的业务批次。');
  return { suites, filters };
}
export async function saveBusinessSuites(
  root: string,
  original: string | undefined,
  available: string[],
  suites: string[],
  filters?: CaseFilters,
) {
  if (!suites.length) throw Error('请至少选择一个业务套件。');
  const text =
    JSON.stringify(
      {
        ...(original === undefined ? {} : JSON.parse(original)),
        suites,
        caseFilters: filters?.length ? filters : undefined,
      },
      null,
      2,
    ) + '\n';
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
  return text;
}

export function quickRevision(raw: string | undefined, suites: Library['suites']) {
  return createHash('sha256')
    .update(JSON.stringify([raw, suites]))
    .digest('hex');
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
  project: {
    config: { suites: Awaited<ReturnType<typeof listTestDefinitions>>['suites'] };
    tests: { tests: { id: string; name: string }[] };
  },
  groups: ReturnType<typeof quickGroups>,
  mode: QuickMode,
): QuickSuite[] {
  const names = new Map(project.tests.tests.map((test) => [test.id, test.name]));
  return requireQuickSuites(groups, mode).map((suite) => {
    const definition = project.config.suites.find((item) => item.id === suite)!;
    return {
      suite,
      stage: groups.selfCheck.includes(suite) ? 'selfCheck' : 'business',
      cases: selectedMembers(definition, groups.filters).map(({ testId }) => {
        return { testId, name: names.get(testId), status: 'pending' };
      }),
    };
  });
}
export interface Row extends QuickSuite {
  details?: DebugBatchReport['cases'];
  startup?: DebugBatchReport['startup'];
  coldStarts?: number;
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
export function renderQuickReport(
  rows: Row[],
  excluded: string[],
  message: string,
  mode: QuickMode = 'business',
  durationMs?: number,
  startedAt?: number,
) {
  const cases = rows.flatMap((r) => r.cases);

  function summary(list: typeof cases) {
    return `<strong>${list.filter((c) => c.status === 'passed').length} / ${list.length} 次执行通过 · ${new Set(list.map((c) => c.testId)).size} 条不同用例</strong>`;
  }
  const entries: ReportEntry[] = [];
  const batches = rows.filter((row) => row.file && !row.offset);
  for (const row of rows) {
    const directory = row.file ? pathToFileURL(dirname(row.file) + '/').href : undefined;
    for (const [i, planned] of row.cases.entries()) {
      const detail = row.details?.[i];
      entries.push({
        number: entries.length + 1,
        fileNumber: (row.offset ?? 0) + i + 1,
        directory,
        name: planned.name,
        durationMs: planned.durationMs,
        item: detail ?? {
          occurrence: '',
          testId: planned.testId,
          suiteId: row.suite,
          status: planned.status === 'pending' ? 'skipped' : planned.status,
          skippedReason: planned.reason,
        },
      });
    }
  }
  const stages =
    mode === 'all'
      ? (['selfCheck', 'business'] as const)
          .map(
            (stage) =>
              `<h2>${modeNames[stage]}</h2>${summary(rows.filter((row) => row.stage === stage).flatMap((row) => row.cases))}`,
          )
          .join('')
      : '';
  const suites = rows
    .map(
      (row) =>
        `<div class="row"><b>${escaped(row.suite)}</b>${statusBadge(row.status)}${row.reason ? `<span class="problem">${escaped(row.reason)}</span>` : ''}${row.id ? `<small>${['machine_confirmed', 'simulator_confirmed'].includes(row.cleanup ?? '') ? '清理已确认' : '清理未确认'}</small>` : ''}</div>`,
    )
    .join('');
  const links = batches
    .map((row) => {
      const dir = escaped(pathToFileURL(dirname(row.file!) + '/').href);
      return `<nav class="row links" aria-label="批次文件">${batches.length > 1 ? `<b>${escaped(row.suite)}</b>` : ''}<a href="${dir}report.html">批次详情与截图 →</a><a href="${dir}batch.json">批次 JSON</a><a href="${dir}definition.json">脱敏定义快照</a></nav>`;
    })
    .join('');
  const status =
    ['uncertain', 'cancelled', 'error', 'failed'].find((state) =>
      rows.some((row) => row.status === state || row.cases.some((item) => item.status === state)),
    ) ?? (rows.length && rows.every((row) => row.status === 'passed') ? 'passed' : 'error');
  const title = modeNames[mode] + '报告';
  return renderReportPage({
    quick: true,
    title,
    cases: entries,
    coldStarts: batches.length ? batches.reduce((sum, row) => sum + (row.coldStarts ?? 0), 0) : undefined,
    header: `<header><p class="brand">FLUTTER PILOT / ${title}</p><h1>${modeNames[mode]} · ${rows.length} 个套件</h1><div class="row">${statusBadge(status)}<p>${startedAt === undefined ? '' : escaped(new Date(startedAt).toLocaleString('zh-CN')) + ' · '}${escaped(message)}${durationMs === undefined ? '' : ' · 总耗时 ' + formatDuration(durationMs)}</p></div></header>${batches.map((row) => startupTiming(row.startup, batches.length > 1 ? row.suite : undefined)).join('')}`,
    links: `<details><summary>测试范围 · ${summary(cases)}</summary>${stages}${suites}<p>本次范围外的用例 · ${escaped(excluded.join('、') || '无')}</p></details>${links}`,
  });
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
export async function runQuickTest(
  workspace: string,
  entry: string,
  id: string,
  requestedMode?: unknown,
  expectedRevision?: string,
) {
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
    const raw = await readText(project, 'quick-test.json', 65536);
    if (expectedRevision !== undefined && quickRevision(raw, config.suites) !== expectedRevision)
      throw Error('保存后批次或选择已更改，未启动测试，请重新核对。');
    const groups = quickGroups(
      raw,
      config.suites.map((s) => s.id),
    );
    for (const suite of quickTimeline(definition, groups, mode)) rows.push({ ...suite, status: 'skipped' });
    const selected = new Set(rows.flatMap((r) => r.cases.map((c) => c.testId)));
    excluded = tests.tests.filter((t) => !selected.has(t.id)).map((t) => t.id);
    if (tests.tests.some((test) => selected.has(test.id) && (test.mode === 'real_api' || test.requiresLogin)))
      throw Error('真实请求或手动登录需要在插件中连接已启动的 Flutter App。');
    await progress('正在准备 Flutter Pilot Test');
    const deviceId = await prepareTestSimulator(config.device);
    const business = rows.filter((row) => row.stage === 'business');
    const batches = rows.filter((row) => row.stage === 'selfCheck').map((row) => [row]);
    if (business.length) batches.push(business);
    for (const group of batches) {
      const suiteIds = group.map((row) => row.suite);
      const subset = batchSubset(
        suiteIds.map((id) => config.suites.find((s) => s.id === id)!),
        groups.filters,
      );
      const selection = subset
        ? { suiteIds, subset }
        : group.length === 1
          ? { suiteId: suiteIds[0] }
          : { suiteIds };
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
        row.status = 'uncertain';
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
            if (row === group[0]) {
              row.startup = report.startup;
              row.coldStarts = report.coldStarts;
            }
            row.file = state.reportPath;
            row.details = [];
            for (const [i, item] of row.cases.entries()) {
              const pos = row.offset! + i;
              const actual = report.cases[pos];
              let detail = actual;
              // Large batches keep only counts in the index. Match the exact execution before attaching files.
              if (!actual.screenshots && actual.screenshotCount !== undefined && row.file) {
                const saved = await readDebugReportFile<DebugBatchReport['cases'][number]>(
                  join(dirname(row.file), String(pos + 1) + '.json'),
                ).catch(() => undefined);
                if (
                  saved?.occurrence &&
                  saved.occurrence === actual.occurrence &&
                  saved.testId === item.testId &&
                  saved.status === actual.status
                )
                  detail = saved;
              }
              row.details.push({ ...summarizeDebugCaseForHtml(detail), suiteId: row.suite });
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
  await writeFile(file, renderQuickReport(rows, excluded, message, mode, durationMs, startedAt), {
    mode: 0o600,
    flag: 'wx',
  });
  await progress(message, true, passed);
  return { file, passed, message };
}
