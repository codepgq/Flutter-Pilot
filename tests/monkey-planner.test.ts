import { expect, it, vi } from 'vitest';
import { setTimeout as delay } from 'node:timers/promises';
import { explorationBudget } from '../src/testing/monkey/budget';
import {
  candidates,
  explore,
  Graph,
  pageIdentity,
  pageState,
  type Adapter,
} from '../src/testing/monkey/engine';
import { LoopDetector } from '../src/testing/monkey/loop-detector';
import { confirmForeground } from '../src/testing/monkey/app-boundary';
import { ExplorationPlanner } from '../src/testing/monkey/planner';
import {
  monkeyProfile,
  resolveMonkeyProfile,
  type ExplorationPlan,
  type MonkeyConfig,
  type Observation,
  type Trace,
} from '../src/testing/monkey/model';

const profile = monkeyProfile.parse({ id: 'planner', name: 'Fixture', runtime: 'web', start: 'observe' });
const control = (id: string, navigation = false, actions = ['tap']) => ({
  type: navigation ? 'link' : 'button',
  testId: id,
  navigation,
  actions,
  actionable: true,
  enabled: true,
  selector: { source: 'web' as const, ref: 'ref-' + id },
});
function harness(adapter: Partial<Adapter>, capabilities = ['tap']) {
  const rows: Trace[] = [];
  let plan: ExplorationPlan | undefined;
  return {
    rows,
    get plan() {
      return plan!;
    },
    async run(conf: Partial<MonkeyConfig>, seed = 7) {
      try {
        await explore(
          {
            observe: async () => ({ route: '/', elements: [control('a')] }),
            perform: async () => ({ ok: true }),
            diagnostics: () => [],
            capabilities: new Set(capabilities),
            ...adapter,
          },
          { ...profile, limits: { maxSteps: 100 }, ...conf },
          seed,
          {
            trace: async (row) => {
              if (row.status !== 'dispatched') rows.push(structuredClone(row));
            },
            checkpoint: async (_graph, _issues, _steps, _recoveries, _paused, _omitted, progress) => {
              plan = structuredClone(progress.explorationPlan);
            },
            control: async () => 'run',
          },
          AbortSignal.timeout(10000),
        );
      } catch (error) {
        if (
          !['NO_REACHABLE_FRONTIER', 'LOOP_ESCAPE_EXHAUSTED', 'APP_FOREGROUND_LOST'].includes(
            (error as { code?: string }).code ?? '',
          )
        )
          throw error;
      }
    },
  };
}

it('resolves planned by default and preserves explicit modes with merged planning and deferral', () => {
  expect(profile.mode).toBe('planned');
  expect(
    resolveMonkeyProfile('web', { start: 'observe' }, undefined, {
      mode: 'random',
      planning: { scanPercent: 5, stressPercent: 20 },
      deferTargets: { testIds: ['x'] },
    }).mode,
  ).toBe('random');
  const resolved = resolveMonkeyProfile(
    'web',
    { planning: { scanPercent: 0 }, deferTargets: { testIds: ['y'] } },
    profile,
    { planning: { stressPercent: 20 }, deferTargets: { testIds: ['x'] } },
  );
  expect(resolved.planning).toEqual({ scanPercent: 0, stressPercent: 20 });
  expect(resolved.deferTargets?.testIds).toEqual(['x', 'y']);
  expect(explorationBudget({ ...profile, limits: { durationSeconds: 1800, maxSteps: 100 } })).toMatchObject({
    time: { scan: 180000, explore: 1440000, stress: 180000, external: 0 },
    steps: { scan: 10, explore: 80, stress: 10, external: 0 },
  });
  expect(explorationBudget({ ...profile, limits: { maxSteps: 100 } }, 3).steps).toEqual({
    scan: 10,
    explore: 80,
    stress: 8,
    external: 2,
  });
  expect(explorationBudget({ ...profile, mode: 'stress', limits: { maxSteps: 80 } }, 1).steps).toEqual({
    scan: 0,
    explore: 79,
    stress: 0,
    external: 1,
  });
  expect(() =>
    resolveMonkeyProfile('web', {
      start: 'observe',
      maxSteps: 10,
      planning: { focus: [{ name: 'Detail', entry: { route: '/detail' }, targetSeconds: 4 }] },
    }),
  ).toThrow(/仅步数/);
});

it.each([1, 2, 3, 7, 14])('detects repeated cycles of length %i while accepting new coverage', (period) => {
  const detector = new LoopDetector();
  for (let i = 0; i < 20; i++)
    detector.record({ from: 'home', to: 'home', action: 'control-' + i, gain: true });
  expect(detector.detect()).toBeUndefined();
  for (let i = 0; i < period * 3; i++)
    detector.record({
      from: String(i % period),
      to: String((i + 1) % period),
      action: String(i % period),
      gain: false,
    });
  expect(detector.detect()).toBe(
    period === 1 ? 'single-control' : period > 12 ? 'long-flow' : 'navigation-cycle',
  );
});

it.each([2, 3, 7])('leaves a known %i-page cycle for its remaining branch', (period) => {
  const graph = new Graph();
  const planner = new ExplorationPlanner({ ...profile, mode: 'random' }, graph.nodes, graph.edges, () => 0);
  const cycle = Array.from({ length: period }, (_, index) => {
    const state = String(index);
    const elements = [control('next-' + index, true), ...(index === 0 ? [control('exit')] : [])];
    const observed = { route: '/' + state, elements };
    const items = candidates(observed, new Set(['tap']));
    graph.visit(state, items, state);
    planner.see(state, observed, items);
    return items;
  });
  for (let step = 0; step < period * 4; step++) {
    const from = String(step % period);
    const to = String((step + 1) % period);
    const candidate = cycle[step % period].find(({ action }) => action.stable?.testId === 'next-' + from)!;
    graph.record(from, to, candidate.action);
    planner.record(from, to, { candidate }, candidate.action, 5, {
      ok: true,
      repeated: step >= period,
      gain: step < period,
    });
  }
  const step = period * 4;
  const selected = planner.select('0', cycle[0], {
    elapsedMs: step * 5,
    step,
    recover: false,
    focus: false,
    recovering: false,
  });
  expect(selected).toMatchObject({ candidate: { action: { stable: { testId: 'exit' } } } });
  const candidate = cycle[0].find(({ action }) => action.stable?.testId === 'exit')!;
  graph.record('0', '0', candidate.action);
  planner.record('0', '0', { candidate }, candidate.action, 5, { ok: true, repeated: false, gain: true });
  expect(planner.snapshot('0', []).escape).toEqual({ attempts: 1, successes: 1 });
});

it('stabilizes changing labels and distinguishes selected or checked controls', () => {
  const view = (price: string, checked: boolean) => ({
    route: '/market',
    elements: [{ ...control('ticker'), label: price, checked }],
  });
  expect(pageIdentity(view('USD 100', false))).toBe(pageIdentity(view('USD 109', false)));
  expect(pageState(view('USD 100', false))).toBe(pageState(view('USD 109', false)));
  expect(pageState(view('USD 100', true))).not.toBe(pageState(view('USD 100', false)));
});

it('exhausts one confirmed action promptly in random and preserves deliberate pressure repetition', async () => {
  const random = harness({});
  await random.run({ mode: 'random' });
  expect(random.rows.length).toBeLessThanOrEqual(5);
  expect(random.plan.end).toBe('COVERAGE_EXHAUSTED');
  const stress = harness({});
  await stress.run({ mode: 'stress' });
  expect(stress.rows).toHaveLength(100);
  expect(stress.plan.repetitions.pressure).toBe(99);
  expect(stress.plan.escape.attempts).toBe(0);
});

it('uses valid current references and verified return navigation to visit all modules across 20 seeds', async () => {
  for (const runtime of ['web', 'flutter'] as const) {
    for (let seed = 1; seed <= 20; seed++) {
      let page = 'home';
      let observation = 0;
      const views: Record<string, ReturnType<typeof control>[]> = {
        home: [control('to-market', true), control('to-assets', true), control('stay'), control('external')],
        market: [control('to-home', true), control('to-depth', true), control('stay')],
        depth: [control('to-market', true), control('chart')],
        assets: [control('to-home', true), control('balance'), control('stay')],
      };
      const suite = harness({
        observe: async () => ({
          route: '/' + page,
          elements: views[page].map((item) => {
            const id = item.testId;
            return {
              ...item,
              ...(runtime === 'flutter' ? { key: id, testId: undefined } : {}),
              selector: { source: runtime, ref: ++observation + ':' + id },
            };
          }),
        }),
        perform: async (action, selector) => {
          const target = String(action.stable?.key ?? action.stable?.testId);
          expect(selector.ref?.endsWith(':' + target)).toBe(true);
          if (target.startsWith('to-')) page = target.slice(3);
          return { ok: true };
        },
      });
      await suite.run(
        {
          runtime,
          deferTargets: runtime === 'flutter' ? { widgetKeys: ['external'] } : { testIds: ['external'] },
        },
        seed,
      );
      expect(suite.plan.covered / suite.plan.discovered).toBeGreaterThanOrEqual(0.9);
      expect(suite.plan.repetitions.lowYield / suite.rows.length).toBeLessThanOrEqual(0.1);
      expect(suite.plan.pages).toBe(4);
      expect(suite.plan.modules.filter(({ pages }) => pages > 0)).toHaveLength(3);
      expect(suite.rows.at(-1)?.action.stable?.key ?? suite.rows.at(-1)?.action.stable?.testId).toBe(
        'external',
      );
      expect(suite.plan.external.executed).toBe(1);
    }
  }
});

it.each(['random', 'hybrid', 'stress', 'planned'] as const)(
  'defers background for %s and honors an overlapping ignore',
  async (mode) => {
    const suite = harness(
      {
        observe: async () => ({ route: '/', elements: [control('a'), control('skip'), control('external')] }),
      },
      ['tap', 'cycle_page_visibility'],
    );
    await suite.run({
      mode,
      ignoreTargets: { testIds: ['skip'] },
      deferTargets: { testIds: ['skip', 'external'] },
    });
    const rows = suite.rows;
    const first = rows.findIndex(
      ({ action }) => action.tool === 'cycle_page_visibility' || action.stable?.testId === 'external',
    );
    expect(first).toBeGreaterThan(0);
    expect(
      rows
        .slice(first)
        .every(
          ({ action }) => action.tool === 'cycle_page_visibility' || action.stable?.testId === 'external',
        ),
    ).toBe(true);
    expect(rows.some(({ action }) => action.stable?.testId === 'skip')).toBe(false);
    expect(rows.filter(({ action }) => action.tool === 'cycle_page_visibility')).toHaveLength(1);
  },
);

it('covers a bounded set of new input categories and never re-dispatches an unconfirmed action', async () => {
  const forms = harness({ observe: async () => ({ elements: [control('input', false, ['enter_text'])] }) }, [
    'enter_text',
  ]);
  await forms.run({});
  expect(new Set(forms.rows.map((row) => row.action.input)).size).toBeGreaterThanOrEqual(4);
  const perform = vi.fn(async () => ({ ok: false, uncertain: true }));
  const maybeWritten = harness({ perform });
  await expect(maybeWritten.run({ mode: 'random' })).rejects.toMatchObject({ uncertain: true });
  expect(perform).toHaveBeenCalledTimes(1);
});

it('stops on foreground loss and restores a confirmed original session only once', async () => {
  for (const native of [false, true]) {
    let active = true;
    const dispatch = vi.fn(async () => {
      active = false;
      return { ok: true };
    });
    const restore = vi.fn(async () => {
      active = true;
      return true;
    });
    const suite = harness({
      foreground: async () => (active ? 'active' : 'background'),
      perform: dispatch,
      ...(native ? { restoreForeground: restore } : {}),
    });
    await suite.run({});
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenCalledTimes(native ? 1 : 0);
    expect(suite.plan.external.confirmed).toBe(1);
    expect(suite.plan.external.recovered).toBe(native ? 1 : 0);
    expect(suite.rows[0].reproducible).toBe(false);
    if (!native) expect(suite.plan.end).toBe('APP_FOREGROUND_LOST');
  }
});

it('starts random exploration uniformly across eligible controls before any stall', async () => {
  const counts = new Map<string, number>();
  for (let seed = 1; seed <= 160; seed++) {
    const suite = harness({
      observe: async () => ({ route: '/', elements: ['a', 'b', 'c', 'd'].map((id) => control(id)) }),
    });
    await suite.run({ mode: 'random', limits: { maxSteps: 1 } }, seed);
    const target = suite.rows[0].action.stable!.testId!;
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  expect(counts.size).toBe(4);
  expect([...counts.values()].every((count) => count >= 25 && count <= 55)).toBe(true);
});

it('uses an available reset to reach a frontier and terminates when the reset leaves it unreachable', async () => {
  for (const resetWorks of [true, false]) {
    let route = '/entry';
    const recovery = vi.fn(async () => {
      if (resetWorks) route = '/entry';
    });
    const suite = harness({
      observe: async () => ({
        route,
        elements: route === '/entry' ? [control('branch', true), control('other')] : [],
      }),
      perform: async (action) => {
        if (action.stable?.testId === 'branch') route = '/dead-end';
        return { ok: true };
      },
      recover: recovery,
    });
    await suite.run({});
    expect(recovery).toHaveBeenCalledTimes(1);
    expect(suite.rows.some(({ action }) => action.stable?.testId === 'other')).toBe(resetWorks);
    expect(suite.plan.end).toBe(resetWorks ? 'COVERAGE_EXHAUSTED' : 'NO_REACHABLE_FRONTIER');
    expect(suite.rows.length).toBeLessThanOrEqual(5);
  }
});

it('bounds repeated verified resets that do not escape a live loop', async () => {
  let route = '/entry';
  const recover = vi.fn(async () => {});
  const suite = harness({
    observe: async () => ({
      route,
      elements: route === '/entry' ? [control('branch', true), control('other')] : [control('stuck')],
    }),
    perform: async (action) => {
      if (action.stable?.testId === 'branch') route = '/dead-end';
      return { ok: true };
    },
    recover,
  });
  await suite.run({ mode: 'random', limits: { maxSteps: 1000, durationSeconds: 600 } });
  expect(recover).toHaveBeenCalledTimes(3);
  expect(suite.rows.filter(({ action }) => action.tool === 'scene_reset')).toHaveLength(3);
  expect(suite.plan.events.some(({ kind }) => kind.startsWith('loop:'))).toBe(true);
  expect(['NO_REACHABLE_FRONTIER', 'LOOP_ESCAPE_EXHAUSTED']).toContain(suite.plan.end);
  expect(suite.rows.length).toBeLessThan(20);
});

it('waits through a system overlay and never restores a lost or replacement process', async () => {
  const restoreForeground = vi.fn(async () => true);
  const delayed = vi.fn().mockResolvedValueOnce('transient').mockResolvedValue('active');
  const signal = AbortSignal.timeout(5000);
  expect(await confirmForeground({ foreground: delayed, restoreForeground }, signal, true)).toEqual({
    ready: true,
    external: false,
  });
  const lost = vi.fn().mockResolvedValueOnce('background').mockResolvedValue('lost');
  expect(await confirmForeground({ foreground: lost, restoreForeground }, signal, true)).toEqual({
    ready: false,
    external: true,
  });
  expect(restoreForeground).not.toHaveBeenCalled();
});

it('reports an unsuccessful foreground recovery without retrying the native command', async () => {
  const foreground = vi.fn().mockResolvedValue('background');
  const restoreForeground = vi.fn().mockRejectedValue(new Error('Native device disconnected'));
  const signal = AbortSignal.timeout(5000);
  expect(await confirmForeground({ foreground, restoreForeground }, signal, true)).toEqual({
    ready: false,
    external: true,
  });
  expect(restoreForeground).toHaveBeenCalledTimes(1);
});

it('reserves focus time, distributes the remainder by weight and returns unused budget', () => {
  const graph = new Graph();
  const configured: MonkeyConfig = {
    ...profile,
    limits: { durationSeconds: 100 },
    planning: {
      focus: [
        { name: 'Fixed', entry: { route: '/fixed' }, targetSeconds: 40 },
        { name: 'High', entry: { route: '/high' }, weight: 5 },
        { name: 'Low', entry: { route: '/low' }, weight: 1 },
      ],
    },
  };
  const planner = new ExplorationPlanner(configured, graph.nodes, graph.edges, () => 0);
  const screen = (route: string) => {
    const observation = { route, elements: [control('fixture-action')] };
    const items = candidates(observation, new Set(['tap']));
    graph.visit(route, items, route);
    planner.see(route, observation, items);
    return items[0];
  };
  const fixed = screen('/fixed');
  screen('/low');
  const initial = planner.snapshot('/fixed', []).modules;
  const budget = (rows: typeof initial, name: string) => rows.find((row) => row.name === name)!.budgetMs!;
  expect(budget(initial, 'Fixed')).toBeGreaterThanOrEqual(40000);
  expect(budget(initial, 'High')).toBeGreaterThan(budget(initial, 'Low'));
  screen('/high');
  graph.record('/fixed', '/fixed', fixed.action);
  planner.record('/fixed', '/fixed', { candidate: fixed }, fixed.action, 1500, {
    ok: true,
    repeated: false,
    gain: true,
  });
  const updated = planner.snapshot('/high', []).modules;
  expect(updated.find((item) => item.name === 'Fixed')).toMatchObject({ state: 'exhausted', usedMs: 1500 });
  expect(updated.find((item) => item.name === 'High')).toMatchObject({ pages: 1 });
  expect(budget(updated, 'High')).toBeGreaterThan(budget(initial, 'High'));
  expect(budget(updated, 'Low')).toBeGreaterThan(0);
});

it('rotates to a reachable module after a long slice while the current module still has work', () => {
  const graph = new Graph();
  const config: MonkeyConfig = {
    ...profile,
    limits: { durationSeconds: 1000 },
    planning: {
      scanPercent: 0,
      focus: [
        { name: 'Preferred', entry: { route: '/preferred' }, targetSeconds: 400 },
        { name: 'Other', entry: { route: '/other' } },
      ],
    },
  };
  const planner = new ExplorationPlanner(config, graph.nodes, graph.edges, () => 0);
  const [preferred, other] = ['/preferred', '/other'].map((route) => {
    const observed = { route, elements: [control('switch', true), control('one'), control('two')] };
    const items = candidates(observed, new Set(['tap']));
    graph.visit(route, items, route);
    planner.see(route, observed, items);
    return items;
  });
  function record(from: string, to: string, candidate: (typeof preferred)[number], ms: number) {
    graph.record(from, to, candidate.action);
    planner.record(from, to, { candidate }, candidate.action, ms, { ok: true, gain: true, repeated: false });
  }
  record(
    '/other',
    '/preferred',
    other.find(({ action }) => action.stable?.testId === 'switch')!,
    10,
  );
  record(
    '/preferred',
    '/other',
    preferred.find(({ action }) => action.stable?.testId === 'switch')!,
    10,
  );
  const clock = { elapsedMs: 20, step: 2, recover: false, focus: false, recovering: false };
  const local = planner.select('/preferred', preferred, clock);
  expect(local).toHaveProperty('candidate');
  if (!('candidate' in local)) throw new Error('Expected a local exploration action');
  expect(['one', 'two']).toContain(local.candidate.action.stable?.testId);
  record('/preferred', '/preferred', local.candidate, 181000);
  expect(planner.select('/preferred', preferred, { ...clock, elapsedMs: 181020, step: 3 })).toMatchObject({
    candidate: { action: { stable: { testId: 'switch' } } },
    navigation: true,
  });
  expect(planner.snapshot('/preferred', []).events.some(({ kind }) => kind === 'replan:periodic')).toBe(true);
  expect(planner.snapshot('/preferred', []).events).toContainEqual({
    step: 3,
    kind: 'replan:module-rotation',
    module: 'focus-2',
  });
});

it.each([{ durationSeconds: 1 }, { maxSteps: 3 }, { durationSeconds: 1, maxSteps: 3 }])(
  'stops dispatching at the first active limit (%j)',
  async (limits) => {
    const dispatchedAt: number[] = [];
    const suite = harness({
      observe: async () => {
        await delay(25);
        return { route: '/', elements: [control('a')] };
      },
      perform: async () => {
        dispatchedAt.push(performance.now());
        return { ok: true };
      },
    });
    const start = performance.now();
    await suite.run({ mode: 'stress', limits });
    expect(suite.plan.end).toBe('BUDGET_EXHAUSTED');
    expect(dispatchedAt.length).toBeGreaterThan(1);
    if ('maxSteps' in limits) expect(dispatchedAt).toHaveLength(limits.maxSteps!);
    if ('durationSeconds' in limits) expect(dispatchedAt.at(-1)! - start).toBeLessThan(1025);
  },
);
