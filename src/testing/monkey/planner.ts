import { explorationBudget } from './budget';
import {
  actionId,
  boundaryId,
  ExplorationMap,
  focusForEntry,
  focusId,
  identityHash,
  isBoundary,
  isStressAction,
  matchesTarget,
  type Candidate,
} from './exploration-map';
import { LoopDetector } from './loop-detector';
import type {
  Action,
  ExplorationEnd,
  ExplorationPhase,
  ExplorationPlan,
  GraphEdge,
  GraphNode,
  MonkeyConfig,
  Observation,
} from './model';

type Pick = { candidate: Candidate; input?: number; navigation?: boolean; pressure?: boolean };
export type Decision =
  Pick | { finish: ExplorationEnd } | { reset: true } | { focus: number } | { wait: true };
type Usage = { elapsedMs: number; steps: number };
const emptyUsage = () => ({ steps: 0, elapsedMs: 0 });

export class ExplorationPlanner {
  private readonly map: ExplorationMap;
  private readonly loop = new LoopDetector();
  private readonly externalIds = new Set<string>();
  private readonly dispatchedExternal = new Set<string>();
  private readonly unexpectedExternal = new Set<string>();
  private readonly stressNavigation = new Set<string>();
  private readonly externalNavigation = new Set<string>();
  private readonly cooldown = new Map<string, { failures: number; until: number }>();
  private readonly inputs = new Map<string, Set<number>>();
  private readonly pressureRuns = new Map<string, number>();
  private readonly focusAttempts = new Set<number>();
  private readonly reachedTargets = new Set<string>();
  private readonly blockedFocus = new Set<string>();
  private readonly testedFocusStates = new Map<number, Set<string>>();
  private readonly moduleUse = new Map<string, Usage>();
  private readonly depthUse = new Map<string, Usage>();
  private readonly phases: ExplorationPlan['phases'] = {};
  private readonly events: ExplorationPlan['events'] = [];
  private readonly paths = new Map<string, number>();
  private readonly repetitions = { navigation: 0, pressure: 0, lowYield: 0 };
  private readonly escape = { attempts: 0, successes: 0 };
  private readonly external = { confirmed: 0, recovered: 0 };
  private phase: ExplorationPhase;
  private elapsed = 0;
  private end?: ExplorationEnd;
  private target?: string;
  private lastAction?: string;
  private lastModule?: string;
  private moduleSlice = emptyUsage();
  private lastPlan = emptyUsage();
  private moduleCount = 0;
  private step = 0;
  private pendingEnd?: ExplorationEnd;
  private region?: Set<string>;
  private regionAction?: string;
  private lastActionKey?: string;
  private lastExpansion?: string;
  private readonly completedModules = new Set<string>();

  constructor(
    private readonly config: MonkeyConfig,
    private readonly nodes: Map<string, GraphNode>,
    private readonly edges: Map<string, GraphEdge>,
    private readonly choose: (max: number) => number,
  ) {
    this.map = new ExplorationMap(config, nodes);
    this.phase = config.mode === 'planned' && (config.planning?.scanPercent ?? 10) > 0 ? 'scan' : 'explore';
  }

  candidates(list: Candidate[]) {
    return list.filter((item) => !matchesTarget(item, this.config.ignoreTargets));
  }

  see(state: string, observed: Observation, list: Candidate[], from?: string, via?: Candidate) {
    this.map.see(state, observed, list, from, via);
    for (const item of list)
      if (this.externalIds.size < 1000 && isBoundary(item, this.config.deferTargets))
        this.externalIds.add(boundaryId(item));
  }

  private event(kind: string, module?: string) {
    this.events.push({ step: this.step, kind, ...(module ? { module } : {}) });
    if (this.events.length > 150) this.events.splice(1, 1);
  }

  tick(elapsedMs: number) {
    const phase = (this.phases[this.phase] ??= emptyUsage());
    phase.elapsedMs += Math.max(0, elapsedMs - this.elapsed);
    this.elapsed = elapsedMs;
  }

  private stage(phase: ExplorationPhase) {
    if (this.phase === phase) return;
    this.phase = phase;
    this.moduleSlice = emptyUsage();
    this.event('phase:' + phase);
  }

  finish(reason: ExplorationEnd) {
    this.end = reason;
    this.target = undefined;
  }

  foregroundLost(candidate: Candidate | undefined, recovered: boolean) {
    this.external.confirmed++;
    if (candidate) this.unexpectedExternal.add(boundaryId(candidate));
    if (recovered) this.external.recovered++;
    this.event(recovered ? 'foreground-recovered' : 'foreground-lost');
    if (!recovered) this.finish('APP_FOREGROUND_LOST');
  }

  focusResult(
    index: number,
    result: 'unavailable' | 'entered' | 'blocked',
    state: string,
    duration: number,
    steps: number,
  ) {
    if (result === 'unavailable') {
      this.blockedFocus.add(focusId(index));
      const tested = this.testedFocusStates.get(index) ?? new Set<string>();
      if (tested.size < 32) tested.add(state);
      this.testedFocusStates.set(index, tested);
      return;
    }
    this.blockedFocus.delete(focusId(index));
    this.focusAttempts.add(index);
    this.charge(focusId(index), duration, steps);
    if (result === 'blocked') this.blockedFocus.add(focusId(index));
    else {
      this.map.assignFocus(state, index);
      this.loop.record({ from: state, to: state, action: focusId(index), gain: true });
    }
    this.event('focus:' + result, focusId(index));
  }

  resetResult(from: string, to: string, ms: number) {
    this.charge(this.nodes.get(from)?.module, ms);
    const gain = this.nodes.get(to)?.visits === 1;
    if (this.loop.record({ from, to, action: 'scene_reset', gain })) this.escape.successes++;
    this.event('scene-reset', this.nodes.get(to)?.module);
  }

  private charge(module: string | undefined, elapsedMs: number, steps = 1) {
    this.step += steps;
    const phase = (this.phases[this.phase] ??= emptyUsage());
    phase.steps += steps;
    if (!module) return;
    const usage = this.moduleUse.get(module) ?? emptyUsage();
    usage.steps += steps;
    usage.elapsedMs += elapsedMs;
    this.moduleUse.set(module, usage);
    if (this.phase === 'explore') {
      const depth = this.depthUse.get(module) ?? emptyUsage();
      depth.steps += steps;
      depth.elapsedMs += elapsedMs;
      this.depthUse.set(module, depth);
      const target = this.map.modules.get(module)?.focus?.targetSeconds;
      if (target !== undefined && depth.elapsedMs >= target * 1000 && !this.reachedTargets.has(module)) {
        this.reachedTargets.add(module);
        this.event('replan:target-reached', module);
      }
    }
    if (this.lastModule !== module) {
      this.lastModule = module;
      this.moduleSlice = emptyUsage();
    }
    this.moduleSlice.steps += steps;
    this.moduleSlice.elapsedMs += elapsedMs;
  }

  dispatch(candidate: Candidate) {
    if (isBoundary(candidate, this.config.deferTargets)) {
      this.dispatchedExternal.add(boundaryId(candidate));
      this.event('external-dispatched');
    }
  }

  inExternalStage() {
    return this.phase === 'external';
  }

  record(
    from: string,
    to: string,
    picked: Pick,
    action: Action,
    elapsedMs: number,
    { ok, repeated, gain }: { ok: boolean; repeated: boolean; gain: boolean },
  ) {
    const id = actionId(action);
    const key = from + id;
    this.lastAction = id;
    this.lastActionKey = key;
    const assigned = this.nodes.get(from)?.module;
    this.charge(assigned, elapsedMs);
    if (this.phase === 'stress') this.pressureRuns.set(key, (this.pressureRuns.get(key) ?? 0) + 1);
    if (ok && action.input !== undefined && (this.inputs.has(key) || this.inputs.size < 60000)) {
      const entries = this.inputs.get(key) ?? new Set();
      gain ||= !entries.has(action.input);
      entries.add(action.input);
      const node = this.nodes.get(from);
      if (node) (node.inputCategories ??= {})[id] = entries.size;
      this.inputs.set(key, entries);
    }
    if (ok) {
      if (!isBoundary(picked.candidate, this.config.deferTargets))
        this.map.navigation(from, to, picked.candidate);
      this.map.update(from);
      this.cooldown.delete(key);
    } else {
      if (picked.navigation) this.map.invalidate(from, action);
      const previous = this.cooldown.get(key)?.failures ?? 0;
      this.cooldown.set(key, { failures: previous + 1, until: this.step + (previous >= 1 ? 12 : 0) });
      if (this.cooldown.size > 512) this.cooldown.delete(this.cooldown.keys().next().value!);
    }
    if (picked.navigation && repeated) this.repetitions.navigation++;
    else if (picked.pressure && repeated) this.repetitions.pressure++;
    else if (repeated && !gain) this.repetitions.lowYield++;
    if (ok && ['cycle_background', 'cycle_page_visibility'].includes(action.tool)) {
      this.external.confirmed++;
      this.external.recovered++;
      this.event('background-cycle-confirmed');
    }
    if (this.phase !== 'external') {
      const pressure = !!picked.pressure && (from === to || isStressAction(picked.candidate)) && !!ok;
      if (this.loop.record({ from, to, action: id, gain, failed: !ok, pressure })) {
        this.escape.successes++;
        this.region = undefined;
        this.event('escape-success', assigned);
      }
      if (gain) {
        this.region = undefined;
        this.regionAction = undefined;
      }
    }
    const path = identityHash([this.lastExpansion, from, id, to]);
    this.lastExpansion = identityHash([from, id, to]);
    if (this.paths.has(path) || this.paths.size < 1000) this.paths.set(path, (this.paths.get(path) ?? 0) + 1);
  }

  private available(state: string, item: Candidate) {
    const failure = this.cooldown.get(state + actionId(item.action));
    return (!failure || failure.until <= this.step) && !this.unexpectedExternal.has(boundaryId(item));
  }

  private currentFrontier(state: string, choices: Candidate[]) {
    const node = this.nodes.get(state);
    return choices.filter((item) => !node?.executed[actionId(item.action)]);
  }

  private moduleRows(current?: string) {
    const counts = new Map<
      string,
      {
        pages: Set<string>;
        discovered: number;
        covered: number;
        partial: number;
        deferred: number;
        complexity: number;
      }
    >();
    for (const [state, node] of this.nodes) {
      const id = node.module ?? 'auto';
      const count = counts.get(id) ?? {
        pages: new Set(),
        discovered: 0,
        covered: 0,
        partial: 0,
        deferred: 0,
        complexity: 0,
      };
      count.pages.add(node.page ?? state);
      count.discovered += Object.keys(node.discovered).length;
      count.covered += Object.keys(node.executed).length;
      count.partial += this.map.frontier(state);
      count.deferred += Number(node.exploration === 'deferred');
      count.complexity++;
      counts.set(id, count);
    }
    const modules = [...this.map.modules.values()].map((module) => {
      const count = counts.get(module.id);
      const used = this.moduleUse.get(module.id) ?? emptyUsage();
      const weight =
        (module.focus?.weight ?? 1) * (1 + (count?.partial ?? 0) + Math.sqrt(count?.complexity ?? 0));
      const status =
        this.blockedFocus.has(module.id) && !count
          ? 'blocked'
          : !count
            ? 'unvisited'
            : count.partial
              ? current === module.id
                ? 'exploring'
                : 'partial'
              : count.deferred
                ? 'deferred'
                : 'exhausted';
      return {
        ...module,
        count,
        used,
        depth: this.depthUse.get(module.id) ?? emptyUsage(),
        weight,
        status,
      } as const;
    });
    const budget = explorationBudget(this.config, this.externalIds.size);
    const eligible = modules.filter(({ status }) => ['partial', 'exploring', 'unvisited'].includes(status));
    const totalWeight = eligible.reduce((sum, item) => sum + item.weight, 0);
    const fixed = eligible.reduce(
      (sum, item) => sum + Math.max(0, (item.focus?.targetSeconds ?? 0) * 1000 - item.depth.elapsedMs),
      0,
    );
    const time = budget.time?.explore;
    const steps = budget.steps?.explore;
    return modules.map(({ id, name, count, focus, used, depth, weight, status }, index) => {
      const active = eligible.some((item) => item.id === id);
      const share = !active || !totalWeight ? 0 : (0.9 * weight) / totalWeight + 0.1 / eligible.length;
      return {
        id,
        name,
        state: status,
        pages: count?.pages.size ?? 0,
        ...(focus && ('widgetKey' in focus.entry || 'testId' in focus.entry)
          ? { entryObserved: this.map.observedFocus.has(index - 1) }
          : {}),
        discovered: count?.discovered ?? 0,
        covered: count?.covered ?? 0,
        usedMs: used.elapsedMs,
        usedSteps: used.steps,
        issues: 0,
        budgetMs:
          time === undefined
            ? undefined
            : used.elapsedMs +
              Math.round(
                share * Math.max(0, time - fixed - this.totalModuleUse('elapsedMs')) +
                  (active ? Math.max(0, (focus?.targetSeconds ?? 0) * 1000 - depth.elapsedMs) : 0),
              ),
        budgetSteps:
          steps === undefined
            ? undefined
            : used.steps + Math.round(share * Math.max(0, steps - this.totalModuleUse('steps'))),
      };
    });
  }

  private totalModuleUse(dimension: keyof Usage) {
    return [...this.depthUse.values()].reduce((sum, item) => sum + item[dimension], 0);
  }

  private switchPlan(state: string, elapsedMs: number, step: number) {
    const module = this.nodes.get(state)?.module;
    const moduleComplete =
      module &&
      this.config.mode === 'planned' &&
      this.nodes.get(state)?.exploration === 'exhausted' &&
      ![...this.nodes].some(([id, node]) => node.module === module && this.map.frontier(id));
    const justCompleted = module && moduleComplete && !this.completedModules.has(module);
    if (justCompleted) this.completedModules.add(module);
    else if (module && !moduleComplete) this.completedModules.delete(module);
    const reason =
      this.moduleCount !== this.map.modules.size
        ? 'module-discovered'
        : justCompleted
          ? 'module-complete'
          : elapsedMs - this.lastPlan.elapsedMs >= 30000 || step - this.lastPlan.steps >= 50
            ? 'periodic'
            : undefined;
    if (!reason) return;
    this.moduleCount = this.map.modules.size;
    this.lastPlan = { elapsedMs, steps: step };
    this.event('replan:' + reason, module);
  }

  select(
    state: string,
    list: Candidate[],
    clock: { elapsedMs: number; step: number; recover: boolean; focus: boolean; recovering: boolean },
  ): Decision {
    const available = list.filter((item) => this.available(state, item));
    const ordinary = available.filter((item) => !isBoundary(item, this.config.deferTargets));
    const baseline = ordinary.filter((item) => !isStressAction(item));
    const standard = baseline.length ? baseline : ordinary;
    const planned = this.config.mode === 'planned';
    const budget = explorationBudget(this.config, this.externalIds.size);
    const total = (dimension: 'time' | 'steps') =>
      Object.values(budget[dimension] ?? {}).reduce((a, b) => a + b, 0);
    const reached = (time?: number, steps?: number) =>
      (time !== undefined && clock.elapsedMs >= time) || (steps !== undefined && clock.step >= steps);
    const pending = available.filter(
      (item) =>
        isBoundary(item, this.config.deferTargets) &&
        !this.dispatchedExternal.has(boundaryId(item)) &&
        (item.action.stable || item.element?.leavesApp || !item.element) &&
        list.filter((other) => actionId(other.action) === actionId(item.action)).length === 1,
    );
    this.tick(clock.elapsedMs);
    this.switchPlan(state, clock.elapsedMs, clock.step);
    if (this.phase === 'scan' && (reached(budget.time?.scan, budget.steps?.scan) || !standard.length))
      this.stage('explore');
    if (
      planned &&
      this.phase === 'explore' &&
      clock.step > 0 &&
      reached(
        budget.time && budget.time.scan + budget.time.explore,
        budget.steps && budget.steps.scan + budget.steps.explore,
      )
    )
      this.stage('stress');
    if (
      this.phase !== 'external' &&
      clock.step > 0 &&
      this.externalIds.size &&
      reached(
        budget.time && total('time') - budget.time.external,
        budget.steps && total('steps') - budget.steps.external,
      )
    )
      this.stage('external');

    const reachable = () => this.map.reachable(state, ordinary);
    const finish = (reason: ExplorationEnd): Decision => {
      this.pendingEnd ??= reason;
      if (
        planned &&
        ['scan', 'explore'].includes(this.phase) &&
        (budget.time?.stress || budget.steps?.stress)
      )
        this.stage('stress');
      else this.stage('external');
      return selectPhase();
    };

    const selectPhase = (): Decision => {
      if (this.phase === 'external') {
        if (pending.length) {
          this.target = '延后执行';
          return { candidate: pending[0] };
        }
        for (const [target, path] of reachable()) {
          const deferred = this.map.screens.get(target)?.deferred ?? [];
          const candidate = ordinary.find(({ action }) => actionId(action) === path.first);
          if (
            candidate &&
            deferred.some(
              ({ target }) => !this.dispatchedExternal.has(target) && !this.unexpectedExternal.has(target),
            )
          ) {
            const key = state + actionId(candidate.action);
            if (this.externalNavigation.has(key)) continue;
            this.externalNavigation.add(key);
            return { candidate, navigation: true };
          }
        }
        const remaining =
          [...this.nodes.keys()].some((id) => this.map.frontier(id)) ||
          this.moduleRows().some(
            ({ id, state }) => id.startsWith('focus-') && ['blocked', 'unvisited'].includes(state),
          );
        return {
          finish:
            this.pendingEnd && !remaining ? 'COVERAGE_EXHAUSTED' : (this.pendingEnd ?? 'BUDGET_EXHAUSTED'),
        };
      }
      if (this.phase === 'stress') {
        const used = this.phases.stress;
        if (
          (budget.time?.stress ?? Infinity) <= (used?.elapsedMs ?? 0) ||
          (budget.steps?.stress ?? Infinity) <= (used?.steps ?? 0)
        ) {
          this.stage('external');
          return selectPhase();
        }
        const candidates = ordinary.filter(
          ({ action }) => (this.pressureRuns.get(state + actionId(action)) ?? 0) < 2,
        );
        const preferred = candidates.filter((item) => !item.navigation && item.action.tool !== 'back');
        const fresh = this.currentFrontier(state, preferred);
        if (fresh.length) {
          this.target = '未覆盖的压力与边界动作';
          return { candidate: fresh[this.choose(fresh.length)], pressure: true };
        }
        for (const [target, path] of reachable()) {
          const node = this.nodes.get(target);
          const candidate = ordinary.find(({ action }) => actionId(action) === path.first);
          if (!node || !candidate || !this.map.screens.get(target)?.pressure.some((id) => !node.executed[id]))
            continue;
          const key = state + actionId(candidate.action);
          if (this.stressNavigation.has(key)) continue;
          this.stressNavigation.add(key);
          return { candidate, navigation: true };
        }
        if (preferred.length) {
          this.target = '压力与边界';
          return { candidate: preferred[this.choose(preferred.length)], pressure: true };
        }
        this.stage('external');
        return selectPhase();
      }
      const normal = (choices: Candidate[], mode: MonkeyConfig['mode']): Decision => {
        const weight = ({ action }: Candidate) => {
          const id = actionId(action);
          if (mode === 'random') return 1;
          if (mode === 'stress')
            return id === this.lastAction
              ? 12
              : action.tool === 'tap' || action.tool === 'enter_text'
                ? 4
                : 1;
          const visits = this.nodes.get(state)?.executed[id] ?? 0;
          return visits ? Math.max(1, Math.floor(20 / visits)) : 100;
        };
        let roll = this.choose(choices.reduce((sum, item) => sum + weight(item), 0));
        return {
          candidate: choices.find((item) => (roll -= weight(item)) < 0)!,
          pressure: mode === 'stress',
        };
      };

      const frontier = this.currentFrontier(state, standard);
      const inputVariants = (item: Candidate) =>
        item.inputOptions?.filter(
          (variant) => !this.inputs.get(state + actionId(item.action))?.has(variant),
        ) ?? [];
      if (planned && this.phase === 'explore' && !frontier.length)
        frontier.push(...standard.filter((item) => inputVariants(item).length));
      const openFrontier = [...this.nodes.keys()].some((id) => this.map.frontier(id));
      const loop = this.loop.detect((id) => this.map.frontier(id) === 0);
      if (loop && loop !== 'escape-limit') {
        this.region = this.loop.region();
        this.regionAction = this.lastActionKey;
        this.loop.escape();
        this.escape.attempts++;
        this.event('loop:' + loop, this.nodes.get(state)?.module);
      }
      let mode = this.config.mode;
      if (mode === 'hybrid') {
        const { smart, random, stress } = this.config.strategy;
        const roll = this.choose(smart + random + stress);
        mode = roll < smart ? 'smart' : roll < smart + random ? 'random' : 'stress';
      }
      if (!planned && !loop && !this.region && standard.length)
        return normal(mode === 'stress' ? ordinary : standard, mode);

      const paths = reachable();
      const module = this.nodes.get(state)?.module;
      const allotted = this.moduleRows(module);
      const rotating =
        planned &&
        (this.moduleSlice.elapsedMs >= (budget.time?.explore ?? Infinity) * 0.2 ||
          this.moduleSlice.steps >= Math.max(1, (budget.steps?.explore ?? Infinity) * 0.2));
      for (const [index, focus] of (this.config.planning?.focus ?? []).entries()) {
        if (
          planned &&
          this.phase === 'explore' &&
          clock.focus &&
          'action' in focus.entry &&
          !this.focusAttempts.has(index)
        ) {
          const tested = this.testedFocusStates.get(index);
          if (!tested?.has(state) && (tested?.size ?? 0) < 32) return { focus: index };
        }
      }
      const local = frontier.filter(({ action }) => state + actionId(action) !== this.regionAction);
      const options = [...paths.entries()]
        .flatMap(([id, path]) => {
          const node = this.nodes.get(id);
          if (!node || (id === state ? !local.length : !this.map.frontier(id))) return [];
          const row = allotted.find(({ id }) => id === node.module);
          const focus = node.module && this.map.modules.get(node.module);
          const opportunity =
            row?.budgetMs === undefined
              ? (row?.budgetSteps ?? 0) - (row?.usedSteps ?? 0)
              : row.budgetMs - row.usedMs;
          const score =
            this.phase === 'scan'
              ? -(this.map.screens.get(id)?.depth ?? 0) * 1000 - path.distance
              : (rotating && module === node.module ? -1000 : 0) +
                (this.region && this.region.has(id) ? -100 : 0) +
                (focus && focus.focus?.targetSeconds && !this.reachedTargets.has(focus.id) && opportunity > 0
                  ? 20
                  : 0) +
                Math.log1p(Math.max(0, opportunity)) / 2 -
                path.distance;
          return [{ id, path, score }];
        })
        .sort((a, b) => b.score - a.score);
      const goal = options[0];
      if (goal?.id === state) {
        const focus = this.config.planning?.focus ?? [];
        const ordered = planned
          ? [...local].sort((a, b) => {
              const priority = (item: Candidate) => {
                const entry = focusForEntry(item, focus);
                if (entry < 0) return Number(!!item.navigation);
                const row = allotted.find(({ id }) => id === focusId(entry));
                if (row?.pages) return 2;
                const remaining = row?.budgetMs ?? row?.budgetSteps ?? 0;
                return 3 + Math.log1p(remaining);
              };
              return priority(b) - priority(a);
            })
          : local;
        this.target = '未覆盖动作';
        const candidate = ordered[0];
        const variants = inputVariants(candidate);
        return { candidate, ...(variants.length ? { input: variants[this.choose(variants.length)] } : {}) };
      }
      if (goal?.path.first) {
        this.target = '前往未覆盖分支';
        const nextModule = this.nodes.get(goal.id)?.module;
        if (rotating && nextModule && nextModule !== module) this.event('replan:module-rotation', nextModule);
        return {
          candidate: ordinary.find(({ action }) => actionId(action) === goal.path.first)!,
          navigation: true,
        };
      }

      if (this.phase === 'scan') {
        this.stage('explore');
        return selectPhase();
      }

      if (this.region && openFrontier && loop !== 'escape-limit') {
        const exit = [...paths.entries()].find(([id, path]) => path.first && !this.region?.has(id));
        if (exit?.[1].first)
          return {
            candidate: ordinary.find(({ action }) => actionId(action) === exit[1].first)!,
            navigation: true,
          };
      }
      const returning = standard.find(
        (item) =>
          (item.navigation || item.action.tool === 'back') &&
          (!this.nodes.get(state)?.executed[actionId(item.action)] ||
            (this.region &&
              loop !== 'escape-limit' &&
              state + actionId(item.action) !== this.regionAction &&
              !this.edgesHasTransition(state, actionId(item.action)))),
      );
      if (returning) return { candidate: returning, navigation: true };
      if (
        clock.recover &&
        loop !== 'escape-limit' &&
        (this.region || !clock.recovering) &&
        (!ordinary.length || openFrontier)
      )
        return { reset: true };
      if (list.length && !available.length && !this.region && loop !== 'escape-limit') return { wait: true };

      const open =
        openFrontier ||
        allotted.some(
          (item) => ['unvisited', 'blocked'].includes(item.state) && item.id.startsWith('focus-'),
        );
      if (!open && this.nodes.get(state)) return finish('COVERAGE_EXHAUSTED');
      return finish(loop === 'escape-limit' ? 'LOOP_ESCAPE_EXHAUSTED' : 'NO_REACHABLE_FRONTIER');
    };
    return selectPhase();
  }

  private edgesHasTransition(from: string, id: string) {
    return [...this.edges.values()].some(
      (edge) => edge.from === from && edge.action === id && edge.to !== from,
    );
  }

  context(state: string) {
    const event = this.events
      .slice(-12)
      .reverse()
      .find(
        ({ step, kind }) =>
          this.step - step <= 12 && /^(?:loop:|escape-|foreground-|background-cycle|external-)/.test(kind),
      );
    return { phase: this.phase, module: this.nodes.get(state)?.module, event: event?.kind };
  }

  snapshot(current: string, issues: readonly { state: string; count: number }[]): ExplorationPlan {
    const pages = new Set<string>();
    let discovered = 0,
      covered = 0,
      frontier = 0;
    for (const [id, node] of this.nodes) {
      pages.add(node.page ?? id);
      discovered += Object.keys(node.discovered).length;
      covered += Object.keys(node.executed).length;
      frontier += this.map.frontier(id);
      if (this.end && this.end !== 'BUDGET_EXHAUSTED' && this.map.frontier(id)) node.exploration = 'blocked';
    }
    const moduleIssues = new Map<string, number>();
    for (const issue of issues) {
      const module = this.nodes.get(issue.state)?.module ?? 'auto';
      moduleIssues.set(module, (moduleIssues.get(module) ?? 0) + issue.count);
    }
    const modules = this.moduleRows(this.end ? undefined : this.nodes.get(current)?.module).map((item) => ({
      ...item,
      state:
        this.end && this.end !== 'BUDGET_EXHAUSTED' && ['partial', 'unvisited'].includes(item.state)
          ? ('blocked' as const)
          : item.state,
      issues: moduleIssues.get(item.id) ?? 0,
    }));
    return {
      phase: this.phase,
      module: this.nodes.get(current)?.module,
      target: this.target,
      end: this.end,
      pages: pages.size,
      states: this.nodes.size,
      discovered,
      covered,
      frontier,
      repetitions: { ...this.repetitions },
      escape: { ...this.escape },
      external: { ...this.external, deferred: this.externalIds.size, executed: this.dispatchedExternal.size },
      phases: structuredClone(this.phases),
      modules,
      events: this.events.slice(),
      paths: [...this.paths]
        .filter(([, count]) => count > 1)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 15)
        .map(([signature, count]) => ({ signature, count })),
    };
  }
}
