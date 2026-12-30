import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { escaped } from '../debug-report';
import { formatDuration } from '../quick-modes';
import { focusEntryLabel, explorationPhaseLabels } from './budget';
import type { GraphNode, Issue, MonkeyState, Trace } from './model';

export const runStatus: Record<string, string> = {
  completed: '探索已结束',
  failed: '运行失败',
  cancelled: '已取消',
  blocked: '探索受阻',
  uncertain: '结果待确认',
};
export const endReason: Record<string, string> = {
  BUDGET_EXHAUSTED: '达到探索预算',
  COVERAGE_EXHAUSTED: '已走完当前可达分支',
  NO_REACHABLE_FRONTIER: '剩余分支没有可验证路径',
  LOOP_ESCAPE_EXHAUSTED: '重复循环，未能找到其他分支',
  APP_FOREGROUND_LOST: '无法确认 App 仍在前台',
  MONKEY_RUNNER_TIMEOUT: '达到运行器时限',
  RUNNER_HEARTBEAT_LOST: '运行器失联',
  MONKEY_START_RUNTIME_ERROR: '探索前发生运行时异常',
};

const severity: Record<string, string> = {
  critical: '严重',
  error: '错误',
  warning: '警告',
  blocked: '受阻',
  environment: '环境问题',
  uncertain: '待确认',
};
const severityOrder = ['critical', 'error', 'uncertain', 'blocked', 'environment', 'warning'];
const safeWait = { STALE_REFERENCE: '控件引用已失效', NOT_HIT_TESTABLE: '控件无法接收指针' } as Record<
  string,
  string
>;
const stepStatus = { dispatched: '已派发', executed: '已执行', skipped: '跳过', uncertain: '待确认' };
const value = (item: string | number) => escaped(String(item));
const text = (labels: Record<string, string>, id: string) => labels[id] ?? id;

export function evidenceTable(title: string, columns: string[], rows: (string | number)[][]) {
  if (!rows.length) return '';
  return `<h3>${escaped(title)}</h3><div class="table-scroll"><table><thead><tr>${columns
    .map((column) => `<th scope="col">${escaped(column)}</th>`)
    .join('')}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((item) => `<td>${value(item)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
}

export async function stepEvidence(paths: string[]) {
  const counts = { executed: 0, skipped: 0, uncertain: 0 };
  const skips = new Map<string, number>();
  let files = 0;
  for (const path of paths) {
    if (!(await lstat(path).catch(() => undefined))?.isFile()) continue;
    try {
      for await (const line of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
        const row: Trace = JSON.parse(line);
        if (row.status !== 'executed' && row.status !== 'skipped' && row.status !== 'uncertain') continue;
        counts[row.status]++;
        if (row.status === 'skipped' && row.code) skips.set(row.code, (skips.get(row.code) ?? 0) + 1);
      }
      files++;
    } catch {
      // A partial or unreadable journal can still substantiate the receipts read so far.
    }
  }
  return {
    counts,
    skips: [...skips].sort((a, b) => b[1] - a[1]),
    complete: paths.length > 0 && files === paths.length,
  };
}

export function issueTitle(issue: Issue) {
  return issue.summary ?? issue.kind;
}

export function monkeyOverview(
  state: MonkeyState,
  findings: readonly Issue[],
  receipt: Awaited<ReturnType<typeof stepEvidence>>,
) {
  const issues = [...findings].sort(
    (a, b) =>
      severityOrder.indexOf(a.severity) - severityOrder.indexOf(b.severity) || a.firstStep - b.firstStep,
  );
  const { executed, skipped, uncertain } = receipt.counts;
  const observed = executed + skipped + uncertain;
  const receiptText =
    observed || receipt.complete
      ? `${executed} 步已执行 · ${skipped} 步跳过 · ${uncertain} 步结果待确认`
      : '没有可用的步骤回执';
  const unavailable =
    receipt.complete && observed === state.steps
      ? ''
      : state.steps
        ? '<p class="muted">步骤回执不完整，统计仅基于已保存记录。</p>'
        : '';
  const skipReasons = receipt.skips
    .slice(0, 4)
    .map(([code, count]) => `${text(safeWait, code)} ${count} 次`)
    .join(' · ');
  const scopes = (
    state.segments?.length ? state.segments : [{ explorationPlan: state.explorationPlan }]
  ).flatMap((segment) => (segment.explorationPlan ? [segment.explorationPlan] : []));
  const missed = [
    ...new Set(
      scopes.flatMap((plan) =>
        plan.modules.filter((row) => row.id.startsWith('focus-') && !row.pages).map((row) => row.name),
      ),
    ),
  ];
  const available = state.plan?.effective?.planning?.focus ?? [];
  const heading = findings.length
    ? `发现 ${findings.length} 组异常`
    : !state.steps
      ? '未执行探索'
      : state.status === 'completed'
        ? '本轮未观察到异常'
        : '已记录的步骤未观察到异常';
  const details = issues
    .map((issue) => {
      const segment = issue.segment
        ? state.segments?.find(({ number }) => number === issue.segment)
        : undefined;
      const occurrence = issue.pathSamples?.[0] ?? issue.lastOccurrence;
      const plan = issue.segment ? segment?.explorationPlan : state.explorationPlan;
      const context = occurrence?.exploration;
      const module = plan?.modules.find(({ id }) => id === context?.module);
      return `<li><div class="row"><a href="issue-${value(issue.id)}.html"><strong>${value(issue.kind)}</strong></a>
      <span>${value(text(severity, issue.severity))} · ${issue.count} 次</span></div>
      <div class="muted">${value(
        [
          issue.summary !== issue.kind && issue.summary,
          issue.segment ? '第 ' + issue.segment + ' 段' : '',
          '首次第 ' + issue.firstStep + ' 步',
          context?.phase && explorationPhaseLabels[context.phase],
          module?.name,
          occurrence?.action,
          issue.screenshot && '有现场截图',
        ]
          .filter(Boolean)
          .join(' · '),
      )}</div></li>`;
    })
    .join('');
  return `<section class="report-panel" aria-label="测试结论"><h2>${heading}</h2>
    <p>${value(
      [
        text(runStatus, state.status),
        state.reason && text(endReason, state.reason),
        state.cleanup === 'confirmed' ? '清理已确认' : '清理待确认',
      ]
        .filter(Boolean)
        .join(' · '),
    )}</p>
    ${state.reason === 'RUNNER_HEARTBEAT_LOST' ? '<p>运行已中断，只显示最后持久化的状态和证据。</p>' : ''}
    ${details ? '<ul class="findings">' + details + '</ul>' : ''}
    ${
      missed.length
        ? '<p class="problem"><strong>没有验证到重点入口</strong> · ' +
          value(missed.join('、')) +
          (scopes.length > 1 ? '（至少一个运行段）' : '') +
          '。页面可能通过其他动作到达，详见计划对照。</p>'
        : ''
    }
    ${!scopes.length && state.steps && available.length ? '<p>没有保存重点模块的运行时记录。</p>' : ''}
    <p>${value(receiptText)}${skipReasons ? ' · ' + value(skipReasons) : ''}</p>
    ${unavailable}
    <p class="muted">覆盖以本轮观察到的状态和动作为范围。真实业务是否成功需结合宿主断言和网络证据核对。</p>
  </section>`;
}

export function focusRows(plan: NonNullable<MonkeyState['explorationPlan']>, state: MonkeyState) {
  const focus = state.plan?.effective?.planning?.focus ?? [];
  return plan.modules.map((row) => {
    const item = focus[Number(row.id.split('-')[1]) - 1];
    const budget = [
      row.budgetMs === undefined ? '' : formatDuration(row.budgetMs),
      row.budgetSteps === undefined ? '' : row.budgetSteps + ' 步',
    ]
      .filter(Boolean)
      .join(' / ');
    return [
      row.name,
      item ? focusEntryLabel(item.entry) : '自动发现',
      item
        ? item.targetSeconds === undefined
          ? '权重 ' + (item.weight ?? 1)
          : item.targetSeconds + ' 秒'
        : '自动分配',
      budget || '—',
      formatDuration(row.usedMs) + ' / ' + row.usedSteps + ' 步',
      row.pages + ' 页 · ' + row.covered + ' / ' + row.discovered + ' 个动作',
      row.issues,
      row.pages
        ? {
            unvisited: '未到达',
            exploring: '探索中',
            partial: '部分覆盖',
            exhausted: '已探索当前分支',
            blocked: '受阻',
            deferred: '有延后操作',
          }[row.state]
        : row.entryObserved === false
          ? '没观察到可唯一点击的入口'
          : row.entryObserved === true
            ? '观察到入口，未确认界面状态切换'
            : row.state === 'blocked'
              ? '入口不可用或未通过验证'
              : '未记录入口验证',
    ];
  });
}

export function issueEvidence(issue: Issue, nodes?: ReadonlyMap<string, GraphNode>) {
  const first = issue.pathSamples?.[0];
  const page = nodes?.get(issue.segment ? issue.segment + ':' + issue.state : issue.state)?.module;
  const timeline = (issue.timeline ?? []).map((row) => {
    const target = row.action.stable;
    return [
      row.step,
      row.action.tool,
      target?.key !== undefined
        ? 'ValueKey ' + JSON.stringify(target.key)
        : target?.testId
          ? 'test ID ' + target.testId
          : '—',
      stepStatus[row.status],
      row.code ? text(safeWait, row.code) : '—',
      row.durationMs === undefined ? '—' : formatDuration(row.durationMs),
    ];
  });
  const snapshot =
    issue.screenshot && /^attempts\/[\da-f-]+\/[\da-f]+\.png$/.test(issue.screenshot)
      ? `<h3>异常现场</h3><figure><a href="${value(issue.screenshot)}"><img loading="lazy" alt="异常现场截图" style="max-width:100%;max-height:540px;object-fit:contain" src="${value(issue.screenshot)}"></a></figure>`
      : issue.screenshotUnavailable
        ? `<p>截图未保存 · ${value(issue.screenshotUnavailable)}</p>`
        : '';
  return `<section class="report-panel"><h2>${value(issueTitle(issue))}</h2><p>${value(
    [
      text(severity, issue.severity),
      issue.kind,
      issue.source,
      '第 ' + issue.firstStep + ' 步首次出现',
      issue.lastStep !== issue.firstStep && '最后出现于第 ' + issue.lastStep + ' 步',
      issue.count + ' 次',
      page === 'auto' && '自动探索',
      first?.action && '当时操作 ' + first.action,
    ]
      .filter(Boolean)
      .join(' · '),
  )}</p>
  ${snapshot}
  ${evidenceTable('异常前的操作时间线', ['步骤', '操作', '已记录目标', '结果', '说明', '耗时'], timeline)}
  ${issue.frames?.length ? '<h3>调用栈摘要</h3><pre>' + value(issue.frames.join('\n')) + '</pre>' : ''}
  ${evidenceTable(
    '相邻网络记录',
    ['请求或连接', '方法或方向', '响应或结果', '耗时'],
    (issue.network ?? []).map((row) =>
      row.domain === 'http'
        ? [
            row.request,
            row.method,
            row.status ?? '—',
            row.durationMs === undefined ? '—' : formatDuration(row.durationMs),
          ]
        : [row.connection, row.direction, row.outcome, '—'],
    ),
  )}
  <details><summary>完整脱敏记录</summary><pre>${value(JSON.stringify(issue, null, 2))}</pre></details></section>`;
}
