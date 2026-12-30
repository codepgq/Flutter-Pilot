import { defaultPlanning, defaultRunnerTimeoutSeconds, type MonkeyConfig } from './model';

export function explorationBudget(config: Pick<MonkeyConfig, 'limits' | 'planning' | 'mode'>, deferred = 0) {
  const planning = config.mode === 'planned';
  const scan = planning ? (config.planning?.scanPercent ?? defaultPlanning.scanPercent) : 0;
  const stress = planning ? (config.planning?.stressPercent ?? defaultPlanning.stressPercent) : 0;
  const external = deferred ? Math.min(2, deferred, 99 - scan) : 0;
  const percentages = {
    scan,
    explore: 100 - scan - Math.max(stress, external),
    stress: Math.max(0, stress - external),
    external,
  };
  const dimensions = (total: number, discrete = false) => {
    const fraction = (p: number) => (discrete ? Math.floor((total * p) / 100) : (total * p) / 100);
    const external =
      discrete && percentages.external && total >= 50
        ? Math.max(1, fraction(percentages.external))
        : fraction(percentages.external);
    const stress = fraction(percentages.stress);
    const scan = fraction(percentages.scan);
    return { scan, explore: total - scan - stress - external, stress, external };
  };
  const duration = config.limits.durationSeconds ?? (config.limits.maxSteps === undefined ? 1800 : undefined);
  return {
    percentages,
    time: duration === undefined ? undefined : dimensions(duration * 1000),
    steps: config.limits.maxSteps === undefined ? undefined : dimensions(config.limits.maxSteps, true),
  };
}

export const explorationPhaseLabels = {
  scan: '预探索',
  explore: '深度探索',
  stress: '压力与边界',
  external: '最终外跳',
} as const;

export function focusEntryLabel(
  entry: NonNullable<NonNullable<MonkeyConfig['planning']>['focus']>[number]['entry'],
) {
  if ('widgetKey' in entry) return 'ValueKey ' + JSON.stringify(entry.widgetKey);
  if ('testId' in entry) return 'test ID ' + entry.testId;
  if ('route' in entry) return '路由 ' + entry.route;
  return 'Scene ' + entry.action.sceneId + '/' + entry.action.actionId;
}

export function explorationReview(
  profile: Pick<MonkeyConfig, 'mode' | 'limits' | 'planning' | 'runnerTimeoutSeconds'> & {
    strategy?: MonkeyConfig['strategy'];
  },
  budget: ReturnType<typeof explorationBudget>,
  segments = 1,
) {
  const lines = [];
  const { time, steps, percentages } = budget;
  const limits = [
    time && Object.values(time).reduce((sum, ms) => sum + ms, 0) / 1000 + ' 秒',
    steps && Object.values(steps).reduce((sum, count) => sum + count, 0) + ' 步',
  ].filter(Boolean);
  lines.push(
    '模式 ' +
      profile.mode +
      ' · ' +
      (segments > 1 ? segments + ' 段，每段 ' : '') +
      limits.join(' 或 ') +
      (limits.length > 1 ? '，先到为止' : '') +
      ' · 整个运行器上限 ' +
      (profile.runnerTimeoutSeconds ?? defaultRunnerTimeoutSeconds) +
      ' 秒',
  );
  if (profile.mode !== 'planned') {
    if (profile.mode === 'hybrid' && profile.strategy)
      lines.push(
        '策略权重 · 智能 ' +
          profile.strategy.smart +
          ' / 随机 ' +
          profile.strategy.random +
          ' / 压力 ' +
          profile.strategy.stress,
      );
    return lines;
  }
  for (const phase of Object.keys(explorationPhaseLabels) as (keyof typeof explorationPhaseLabels)[]) {
    if (!percentages[phase]) continue;
    lines.push(
      explorationPhaseLabels[phase] +
        ' ' +
        percentages[phase] +
        '% · ' +
        [time && time[phase] / 1000 + ' 秒', steps && steps[phase] + ' 步'].filter(Boolean).join(' / '),
    );
  }
  const focus = profile.planning?.focus ?? [];
  for (const item of focus)
    lines.push(
      item.name +
        ' · ' +
        focusEntryLabel(item.entry) +
        ' · ' +
        (item.targetSeconds === undefined
          ? '权重 ' + (item.weight ?? 1)
          : '目标 ' + item.targetSeconds + ' 秒'),
    );
  lines.push(
    focus.length
      ? '重点入口和覆盖在运行时验证。权重影响预算分配，实际用时取决于可达分支。'
      : '本轮未指定重点，由运行器根据实际页面自动分配探索。',
  );
  return lines;
}
