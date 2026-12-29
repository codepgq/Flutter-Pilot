import { defaultPlanning, type MonkeyConfig } from './model';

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
