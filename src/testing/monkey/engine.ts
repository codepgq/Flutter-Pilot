import { setTimeout as delay } from 'node:timers/promises';
import { TestError } from '../model';
import { actionId, identityHash as hash, type Candidate } from './exploration-map';
import { ExplorationPlanner } from './planner';
import { confirmForeground, type BoundaryAdapter } from './app-boundary';
import type {
  Action,
  Diagnostic,
  Element,
  ExplorationEnd,
  ExplorationPlan,
  GraphEdge,
  GraphNode,
  Issue,
  IssueOccurrence,
  MonkeyConfig,
  MonkeyTrend,
  NetworkReceipt,
  Observation,
  Selector,
  StartReceipt,
  Trace,
} from './model';

export interface Adapter extends BoundaryAdapter {
  observe(signal: AbortSignal): Promise<Observation>;
  healthCheck?(signal: AbortSignal): Promise<void>;
  perform(
    action: Action,
    selector: Selector,
    text: string | undefined,
    signal: AbortSignal,
    deferExternal?: boolean,
  ): Promise<{ ok: boolean; code?: string; uncertain?: boolean }>;
  focus?(
    index: number,
    signal: AbortSignal,
    maxSteps: number,
    journal: {
      dispatch(tool: string): Promise<void>;
      confirm(result: { ok: boolean; code?: string; uncertain?: boolean }): Promise<void>;
    },
  ): Promise<{ result: 'unavailable' | 'entered' | 'blocked'; steps: number }>;
  recover?(signal: AbortSignal): Promise<void>;
  diagnostics(): Diagnostic[];
  flushDiagnostics?(signal: AbortSignal): Promise<void>;
  network?(): NetworkReceipt[];
  networkOmitted?(): number;
  heap?(signal: AbortSignal): Promise<number | undefined>;
  capture?(issueId: string, signal: AbortSignal): Promise<string>;
  capabilities: ReadonlySet<string>;
}
export interface Recorder {
  start?: { expected?: string; verified(receipt: StartReceipt): Promise<void> };
  trace(entry: Trace): Promise<void>;
  network?(step: number, receipts: NetworkReceipt[], omitted: number): Promise<void>;
  checkpoint(
    graph: Graph,
    issues: Issue[],
    steps: number,
    recoveries: number,
    paused: boolean,
    omitted: number,
    progress: {
      elapsedMs: number;
      remainingMs: number;
      remainingSteps?: number;
      currentState: string;
      repeated: number;
      timeline: Trace[];
      recoveryAttempts: number;
      blockedCount: number;
      trends: MonkeyTrend[];
      explorationPlan?: ExplorationPlan;
    },
  ): Promise<void>;
  control(): Promise<'run' | 'pause' | 'cancel'>;
}
export function seeded(seed: number) {
  let state = seed >>> 0;
  return (max: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return Math.floor((((value ^ (value >>> 14)) >>> 0) / 4294967296) * max);
  };
}
const dynamicToken = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|[0-9a-f]{28,}/gi;
const timestamp = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/gi;
const volatile = (value: string) => value.replace(dynamicToken, '#').replace(timestamp, '#');
const normalized = (value = '') =>
  volatile(value)
    .trim()
    .replace(/[0-9]+(?:[.,][0-9]+)*/g, '#')
    .slice(0, 160);
function structural(element: Element) {
  return [element.type, element.context, normalized(element.label), [...element.actions].sort()];
}
const routeFamily = (route?: string) => route && normalized(route.split(/[?#]/)[0]);

/** Coarse page grouping for coverage; not a selector or a replay prerequisite. */
export function pageIdentity(observation: Observation) {
  const route = routeFamily(observation.route);
  if (route) return hash(['route', route]);
  return hash([
    'structure',
    [
      ...new Set(
        observation.elements
          .filter(({ context }) => !context || !/(?:dialog|bottomsheet)/i.test(context))
          .map(({ key, testId, type }) => JSON.stringify([type, normalized(String(key ?? testId ?? ''))])),
      ),
    ].sort(),
  ]);
}
export function pageState(observation: Observation) {
  const controls = new Set(
    observation.elements.map((element) =>
      JSON.stringify([
        element.type,
        element.context,
        element.checked !== undefined || element.selected !== undefined
          ? String(element.key ?? element.testId ?? element.label ?? '')
              .replace(dynamicToken, '#')
              .replace(timestamp, '#')
              .replace(/\d{6,}/g, '#')
              .slice(0, 160)
          : normalized(String(element.key ?? element.testId ?? element.label ?? '')),
        element.checked,
        element.selected,
      ]),
    ),
  );
  return hash([
    observation.route ? routeFamily(observation.route) : undefined,
    [...controls].sort(),
    ...(observation.viewport ? [[observation.viewport.width, observation.viewport.height]] : []),
    ...(observation.orientation ? [observation.orientation] : []),
  ]);
}
export function candidates(observation: Observation, supported: ReadonlySet<string>) {
  const keys = new Map<string, number>();
  const locator = (element: Element): Selector | undefined =>
    element.key !== undefined && typeof element.key !== 'object'
      ? { source: 'flutter', key: element.key }
      : element.testId
        ? { source: 'web', testId: element.testId, ...(element.frame ? { frame: element.frame } : {}) }
        : element.stableRole;
  for (const item of observation.elements) {
    const id = JSON.stringify(locator(item));
    keys.set(id, (keys.get(id) ?? 0) + 1);
  }
  const actions: Candidate[] = observation.elements
    .filter((item) => item.actionable && item.enabled && !!item.selector)
    .flatMap((item) => {
      const candidate = locator(item);
      const value = candidate?.key ?? candidate?.testId;
      const stable =
        candidate?.role ||
        typeof value === 'number' ||
        (typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,100}$/.test(value) && volatile(value) === value)
          ? candidate
          : undefined;
      const unique =
        stable && !observation.truncated && keys.get(JSON.stringify(stable)) === 1 ? stable : undefined;
      const identity = hash(unique ?? structural(item));
      return item.actions
        .filter((tool) => supported.has(tool))
        .flatMap((tool) => {
          const directions =
            tool === 'scroll'
              ? (['up', 'down'] as const)
              : tool === 'drag'
                ? (['left', 'right'] as const)
                : [undefined];
          const keys = tool === 'press_key' ? (['Enter', 'Tab', 'Escape'] as const) : [undefined];
          return directions.flatMap((direction) =>
            keys.map((keyName) => ({
              action: { tool, identity, stable: unique, direction, keyName } satisfies Action,
              selector: item.selector,
              inputKind: item.inputKind,
              element: item,
              navigation: item.navigation || ['link', 'tab', 'BackButton', 'CloseButton'].includes(item.type),
            })),
          );
        });
    });
  if (observation.canGoBack && supported.has('back')) {
    actions.push({
      action: {
        tool: 'back',
        identity: observation.orientation ? 'device-back' : 'web-history',
        stable: undefined,
        direction: undefined,
        keyName: undefined,
      },
      selector: { source: observation.orientation ? 'flutter' : 'web' },
      inputKind: undefined,
      navigation: true,
    });
  }
  const viewport = observation.viewport;
  if (viewport && viewport.width !== viewport.height && supported.has('rotate_viewport')) {
    actions.push({
      action: {
        tool: 'rotate_viewport',
        identity: 'viewport:' + viewport.width + 'x' + viewport.height,
        viewport,
        stable: undefined,
        direction: undefined,
        keyName: undefined,
      },
      selector: { source: 'web' },
      inputKind: undefined,
    });
  }
  if (observation.orientation && supported.has('rotate_device')) {
    actions.push({
      action: {
        tool: 'rotate_device',
        identity: 'from:' + observation.orientation,
        orientation: observation.orientation === 'PORTRAIT' ? 'LANDSCAPE' : 'PORTRAIT',
      },
      selector: { source: 'flutter' },
    });
  }
  if (supported.has('cycle_background'))
    actions.push({
      action: { tool: 'cycle_background', identity: 'reversible-app-switch' },
      selector: { source: 'flutter' },
    });
  if (supported.has('cycle_page_visibility'))
    actions.push({
      action: { tool: 'cycle_page_visibility', identity: 'reversible-tab-switch' },
      selector: { source: 'web' },
    });
  return actions.sort((a, b) => actionId(a.action).localeCompare(actionId(b.action)));
}
const corpus = [
  '',
  ' ',
  'Flutter 测试',
  '🙂🚀',
  'a+b@sample.invalid',
  '-1',
  '0',
  '999999999999999999',
  '12.3456789012345',
  'line\nline',
  '<>&"\'',
  'A'.repeat(16384),
  'qa@sample.invalid',
  '+15550101010',
  '100 Fixture Avenue',
];
export const inputValue = (index: number, config: MonkeyConfig) =>
  (index < corpus.length ? corpus[index] : config.syntheticInputs[index - corpus.length])?.slice(
    0,
    config.maxInputLength,
  );
function nextInput(kind: string | undefined, config: MonkeyConfig, choose: ReturnType<typeof seeded>) {
  const all = [...corpus.keys(), ...config.syntheticInputs.map((_, index) => index + corpus.length)];
  const typical = /number|decimal|digit/.test(kind ?? '')
    ? [0, 5, 6, 7, 8]
    : /email/.test(kind ?? '')
      ? [0, 4, 12]
      : /phone|tel/.test(kind ?? '')
        ? [0, 6, 13]
        : all;
  const pool = choose(4) ? typical : all;
  return pool[choose(pool.length)];
}
export class Graph {
  readonly nodes = new Map<string, GraphNode>();
  readonly edges = new Map<string, GraphEdge>();
  readonly elements = new Set<string>();
  truncated = false;
  private actionCount = 0;
  private targets = new Map<string, Set<string>>();
  visit(state: string, actions: ReturnType<typeof candidates>, page?: string) {
    if (!this.nodes.has(state) && this.nodes.size >= 3000) {
      this.truncated = true;
      return;
    }
    const node = this.nodes.get(state) ?? {
      id: state,
      page,
      visits: 0,
      firstSeenAt: Date.now(),
      discovered: {},
      executed: {},
    };
    node.visits++;
    for (const { action } of actions) {
      if (
        !['back', 'rotate_viewport', 'rotate_device', 'cycle_background', 'cycle_page_visibility'].includes(
          action.tool,
        )
      ) {
        if (this.elements.size < 60000) this.elements.add(action.identity);
        else this.truncated = true;
      }
      const key = actionId(action);
      if (!Object.hasOwn(node.discovered, key)) {
        if (this.actionCount >= 60000 || Object.keys(node.discovered).length >= 500) {
          this.truncated = true;
          continue;
        }
        this.actionCount++;
      }
      node.discovered[key] = (node.discovered[key] ?? 0) + 1;
    }
    this.nodes.set(state, node);
    return node;
  }
  record(from: string, to: string, action: Action) {
    const key = actionId(action);
    const node = this.nodes.get(from);
    if (node?.discovered[key]) node.executed[key] = (node.executed[key] ?? 0) + 1;
    const id = hash([from, to, key]);
    const edge = this.edges.get(id);
    if (edge) edge.count++;
    else if (this.edges.size < 10000) {
      this.edges.set(id, { from, to, action: key, tool: action.tool, count: 1 });
      if (from !== to) {
        const route = from + key;
        const destinations = this.targets.get(route) ?? new Set<string>();
        if (destinations.size < 32) destinations.add(to);
        this.targets.set(route, destinations);
      }
    } else this.truncated = true;
  }
  novelty(from: string, action: Action) {
    const targets = this.targets.get(from + actionId(action));
    if (!targets?.size) return 0;
    let visits = Infinity;
    for (const target of targets) visits = Math.min(visits, this.nodes.get(target)?.visits ?? 1);
    return Math.max(0, Math.floor(24 / Math.max(1, visits)));
  }
}
export function outcome(error: unknown, fallback: string) {
  const value = error as { code?: unknown; uncertain?: unknown } | undefined;
  return {
    code: typeof value?.code === 'string' && /^[a-zA-Z0-9_]{1,100}$/.test(value.code) ? value.code : fallback,
    uncertain: value?.uncertain === true,
  };
}

const safeSkip = new Set([
  'MONKEY_TARGET_IGNORED',
  'MONKEY_TARGET_DEFERRED',
  'STALE_REFERENCE',
  'NOT_ACTIONABLE',
  'NOT_ENABLED',
  'NOT_VISIBLE',
  'NOT_HIT_TESTABLE',
  'SCROLL_BOUNDARY',
  'NOT_EDITABLE',
  'NOT_FOUND',
  'NOT_SCROLLABLE',
  'AMBIGUOUS',
  'AMBIGUOUS_SELECTOR',
  'AMBIGUOUS_TARGET',
  'FOCUS_CHANGED',
  'HISTORY_BOUNDARY',
]);

export const safelySkippedInput = (code: string) => safeSkip.has(code);

export async function explore(
  adapter: Adapter,
  config: MonkeyConfig,
  seed: number,
  log: Recorder,
  signal: AbortSignal,
  replay?: { steps: Trace[]; issue: string; strict: boolean; kind?: string },
) {
  const graph = new Graph(),
    issues = new Map<string, Issue>();
  const choose = seeded(seed);
  const planner = replay ? undefined : new ExplorationPlanner(config, graph.nodes, graph.edges, choose);
  const timeline: Trace[] = [];
  const network: NetworkReceipt[] = [];
  const heaps: number[] = [];
  const trends: MonkeyTrend[] = [];
  let requests = 0;
  let sampledAt = -Infinity;
  const attempts = new Map<string, number>();
  const recentActionTimes = new Map<string, number[]>();
  let steps = 0,
    repeated = 0,
    recoveries = 0,
    recoveryAttempts = 0,
    blockedCount = 0,
    omitted = 0,
    state = '',
    blankSince = 0,
    loadingSince = 0;
  let expires =
    performance.now() + (config.limits.durationSeconds ?? (config.limits.maxSteps ? 14400 : 1800)) * 1000;
  let started = performance.now();
  let absoluteExpiry = started + 14400 * 1000;
  let verifiedStart: string | undefined;
  let pausedDuration = 0;
  let pausedAt: number | undefined;
  const save = (paused = false, final = false) => {
    if (!log.start || verifiedStart)
      planner?.tick(Math.round((pausedAt ?? performance.now()) - started - pausedDuration));
    const elapsedMs = Math.round((pausedAt ?? performance.now()) - started - pausedDuration);
    const plan = planner?.snapshot(state, [...issues.values()]);
    if (final && plan && graph.nodes.size && trends.at(-1)?.steps !== steps) {
      if (trends.length >= 180) trends.splice(1, 1);
      trends.push({
        elapsedMs,
        states: graph.nodes.size,
        covered: plan.covered,
        lowYield: plan.repetitions.lowYield,
        steps,
      });
    }
    return log.checkpoint(graph, [...issues.values()], steps, recoveries, paused, omitted, {
      elapsedMs,
      remainingMs: Math.max(0, Math.round(expires - (pausedAt ?? performance.now()))),
      remainingSteps: config.limits.maxSteps === undefined ? undefined : config.limits.maxSteps - steps,
      currentState: state,
      repeated,
      timeline: timeline.slice(-12),
      recoveryAttempts,
      blockedCount,
      trends: trends.slice(),
      explorationPlan: plan,
    });
  };
  const trace = async (entry: Trace) => {
    if (timeline.at(-1)?.step === entry.step) timeline.pop();
    timeline.push({ ...entry });
    if (timeline.length > 100) timeline.shift();
    await log.trace(entry);
  };
  await save();

  async function diagnose(extra: Diagnostic[] = []) {
    // Evidence collection must not discard a concurrent environment or crash event just because a UI read failed.
    let terminal: Diagnostic | undefined;

    if (config.evidence.network && adapter.network) {
      const receipts = adapter.network();
      const skipped = adapter.networkOmitted?.() ?? 0;
      if (receipts.length) {
        requests += receipts.filter((row) => row.domain === 'http').length;
        network.push(...receipts);
        if (network.length > 25) network.splice(0, network.length - 25);
      }
      if (receipts.length || skipped) await log.network?.(steps, receipts, skipped);
    }
    for (const diagnostic of [...adapter.diagnostics(), ...extra]) {
      const id = hash([diagnostic.kind, diagnostic.fingerprint]);
      const occurrence: IssueOccurrence = {
        step: steps,
        state,
        action: timeline.at(-1)?.action.tool,
        path: hash(timeline.slice(-8).map((row) => [row.before, actionId(row.action)])),
        ...(planner ? { exploration: planner.context(state) } : {}),
      };
      const prior = issues.get(id);
      if (prior) {
        prior.count++;
        prior.lastStep = steps;
        prior.lastOccurrence = occurrence;
        if (
          prior.pathSamples &&
          prior.pathSamples.length < 6 &&
          !prior.pathSamples.some((sample) => sample.path === occurrence.path)
        )
          prior.pathSamples.push(occurrence);
      } else if (issues.size < 200) {
        const finding: Issue = {
          ...diagnostic,
          id,
          firstStep: steps,
          lastStep: steps,
          count: 1,
          state,
          timeline: timeline.slice(),
          lastOccurrence: occurrence,
          pathSamples: [occurrence],
          ...(network.length ? { network: network.slice() } : {}),
        };
        issues.set(id, finding);
        if (
          config.evidence.screenshots === 'failure' &&
          adapter.capture &&
          issues.size <= 20 &&
          !signal.aborted
        ) {
          try {
            finding.screenshot = await adapter.capture(
              id,
              AbortSignal.any([signal, AbortSignal.timeout(3000)]),
            );
          } catch {
            finding.screenshotUnavailable = 'CAPTURE_UNAVAILABLE';
          }
        } else if (config.evidence.screenshots === 'failure') {
          finding.screenshotUnavailable = !adapter.capture
            ? 'ATTACHMENT_POLICY_OR_UNAVAILABLE'
            : signal.aborted
              ? 'RUN_STOPPING'
              : 'BUDGET_EXCEEDED';
        }
      } else omitted++;
      if (diagnostic.severity === 'uncertain') terminal = diagnostic;
      if (diagnostic.severity === 'environment' || diagnostic.severity === 'critical') {
        if (replay?.issue === id && diagnostic.severity === 'critical') continue;
        if (!terminal || (diagnostic.severity === 'environment' && terminal.severity === 'critical'))
          terminal = diagnostic;
      }
    }
    if (terminal) throw new TestError(terminal.kind, terminal.kind, terminal.severity === 'uncertain');
  }
  async function flush() {
    if (!signal.aborted && adapter.flushDiagnostics)
      await adapter.flushDiagnostics(AbortSignal.any([signal, AbortSignal.timeout(1000)])).catch(() => {});
  }
  async function inspectVisual(observed: Observation) {
    const now = performance.now();
    blankSince = observed.blank ? blankSince || now : 0;
    loadingSince = observed.loading ? loadingSince || now : 0;
    const window = ([kind, since, threshold]: [string, number, number]) =>
      since && now - since >= threshold && !issues.has(hash([kind, state]));
    const visual: [string, number, number][] = [
      ['SUSPECTED_BLANK', blankSince, config.detectors.blankMs],
      ['SUSPECTED_LOADING', loadingSince, config.detectors.loadingMs],
    ];
    const findings = visual.filter(window).map(([kind]): Diagnostic => ({
      kind,
      severity: 'warning',
      fingerprint: state,
    }));
    if (findings.length) await diagnose(findings);
  }
  let lastCheckpoint = performance.now();
  let snapshot: { observation: Observation; actions: ReturnType<typeof candidates> } | undefined;
  async function recover(snapshot: string) {
    if (!adapter.recover) throw new TestError('RECOVERY_UNAVAILABLE', '当前任务没有恢复动作。');
    const recoveryStarted = performance.now();
    const entry: Trace = {
      step: ++steps,
      at: Date.now(),
      before: snapshot,
      action: { tool: 'scene_reset', identity: 'verified-reset' },
      status: 'dispatched',
    };
    await trace(entry);
    recoveryAttempts++;
    const until = AbortSignal.any([
      signal,
      AbortSignal.timeout(Math.max(1, Math.floor(Math.min(60000, expires - performance.now())))),
    ]);
    try {
      until.throwIfAborted();
      await adapter.recover(until);
      until.throwIfAborted();
      entry.status = 'executed';
      await boundary();
      const current = log.start ? await verifyStart(verifiedStart) : await observe();
      recoveries++;
      entry.after = pageState(current);
      const actions = available(current);
      graph.visit(entry.after, actions, pageIdentity(current));
      planner?.see(entry.after, current, actions);
      planner?.resetResult(snapshot, entry.after, Math.round(performance.now() - recoveryStarted));
      graph.record(snapshot, entry.after, entry.action);
    } catch (error) {
      if (entry.status !== 'executed') {
        const failure = outcome(error, 'RECOVERY_FAILED');
        entry.status = failure.uncertain || until.aborted ? 'uncertain' : 'skipped';
        entry.code = failure.code;
        if (entry.status === 'uncertain') throw new TestError(failure.code, '恢复动作结果未确认。', true);
      }
      throw error;
    } finally {
      entry.durationMs = Date.now() - entry.at;
      await trace(entry);
    }
  }
  const available = (observed: Observation) => {
    const raw = candidates(observed, adapter.capabilities);
    if (!planner) return raw;
    return planner.candidates(raw).map((candidate) => {
      if (candidate.action.tool !== 'enter_text' || config.mode !== 'planned') return candidate;
      const kind = candidate.inputKind ?? '';
      const variants = /number|decimal|digit/i.test(kind)
        ? [0, 5, 7, 8]
        : /email/i.test(kind)
          ? [0, 4, 10, 12]
          : /phone|tel/i.test(kind)
            ? [0, 5, 7, 13]
            : [0, 2, 9, 11];
      return { ...candidate, inputOptions: variants };
    });
  };

  async function boundary(picked?: Candidate, allowRestore = true) {
    if (!adapter.foreground) return false;
    const result = await confirmForeground(adapter, signal, !!planner && allowRestore);
    if (result.external) planner?.foregroundLost(picked, result.ready);
    if (!result.ready) {
      planner?.finish('APP_FOREGROUND_LOST');
      await diagnose([
        {
          kind: result.external ? 'APP_FOREGROUND_LOST' : 'APP_FOREGROUND_UNAVAILABLE',
          severity: 'blocked',
          fingerprint: state,
        },
      ]);
      throw new TestError('APP_FOREGROUND_LOST', '无法确认原 App 在前台。');
    }
    return result.external;
  }

  async function focus(index: number) {
    if (!adapter.focus || !planner) return;
    const until = AbortSignal.any([
      signal,
      AbortSignal.timeout(Math.max(1, Math.floor(Math.min(60000, expires - performance.now())))),
    ]);
    const start = performance.now();
    let pending: Trace | undefined;
    let last: Trace | undefined;
    const result = await adapter.focus(index, until, (config.limits.maxSteps ?? Infinity) - steps, {
      dispatch: async (tool) => {
        until.throwIfAborted();
        pending = {
          step: ++steps,
          at: Date.now(),
          before: state,
          action: { tool: 'scene_focus', identity: 'focus-' + (index + 1) + ':' + tool, reproducible: false },
          status: 'dispatched',
        };
        await trace(pending);
      },
      confirm: async (result) => {
        if (!pending) throw new TestError('MONKEY_TRACE_UNCONFIRMED', '重点动作没有对应的派发记录。', true);
        last = {
          ...pending,
          code: result.code,
          status: result.uncertain ? 'uncertain' : result.ok ? 'executed' : 'skipped',
          durationMs: Math.max(0, Date.now() - pending.at),
        };
        await trace(last);
        pending = undefined;
      },
    });
    if (!last) {
      planner.focusResult(index, result.result, state, 0, 0);
      return;
    }
    await boundary();
    const observation = await observe();
    const actions = available(observation);
    const after = pageState(observation);
    graph.visit(after, actions, pageIdentity(observation));
    planner.see(after, observation, actions);
    planner.focusResult(index, result.result, after, Math.round(performance.now() - start), result.steps);
    snapshot = { observation, actions };
  }

  async function observe() {
    let failures = 0;
    while (true) {
      try {
        return await adapter.observe(
          AbortSignal.any([signal, AbortSignal.timeout(config.detectors.healthMs)]),
        );
      } catch (error) {
        await flush();
        await diagnose();
        signal.throwIfAborted();
        if (++failures >= config.detectors.healthFailures) {
          await diagnose([{ kind: 'UI_UNRESPONSIVE', severity: 'warning' }]);
          throw new TestError('UI_UNRESPONSIVE', '连续 UI 健康探测失败。');
        }
        await delay(200, undefined, { signal });
      }
    }
  }

  async function verifyStart(expected?: string) {
    const deadline = performance.now() + 12000;
    let previous: string | undefined;
    let samples = 0;
    do {
      signal.throwIfAborted();
      if ((await log.control()) === 'cancel') throw new TestError('CANCELLED', '用户停止 Monkey 探索。');
      await boundary();
      const screen = await observe();
      if (adapter.healthCheck) {
        try {
          await adapter.healthCheck(
            AbortSignal.any([signal, AbortSignal.timeout(config.detectors.healthMs)]),
          );
        } catch (error) {
          await flush();
          await diagnose();
          throw error;
        }
      }
      const controls = candidates(screen, adapter.capabilities).filter(({ selector }) => selector.ref);
      const fingerprint =
        !screen.blank && !screen.loading && controls.length
          ? hash([
              pageIdentity(screen),
              pageState(screen),
              [...new Set(controls.map(({ action }) => action.identity))].sort(),
            ])
          : undefined;
      const kind = screen.blank ? 'SUSPECTED_BLANK' : screen.loading ? 'SUSPECTED_LOADING' : undefined;
      state = pageState(screen);
      await flush();
      await diagnose();
      if (!verifiedStart && [...issues.values()].some(({ severity }) => severity === 'error'))
        throw new TestError('MONKEY_START_RUNTIME_ERROR', '起点出现运行时异常。');
      samples = fingerprint && fingerprint === previous ? samples + 1 : fingerprint ? 1 : 0;
      previous = fingerprint;
      if (fingerprint && samples >= 3 && (!expected || fingerprint === expected)) {
        if (!verifiedStart)
          await log.start?.verified({
            fingerprint,
            samples,
            controls: new Set(controls.map(({ action }) => action.identity)).size,
          });
        verifiedStart = fingerprint;
        return screen;
      }
      await inspectVisual(screen);
      if (kind && [...issues.values()].some((issue) => issue.kind === kind))
        throw new TestError('MONKEY_START_UNVERIFIED', '起点持续白屏或加载，未派发探索操作。');
      await delay(375, undefined, { signal });
    } while (performance.now() < deadline);
    const code = expected ? 'MONKEY_START_CHANGED' : 'MONKEY_START_UNVERIFIED';
    await diagnose([{ kind: code, severity: 'blocked', fingerprint: state }]);
    throw new TestError(code, '未观察到稳定可操作的起点。');
  }

  async function probeWhileBusy(until: AbortSignal, failed: () => void) {
    if (!adapter.healthCheck) return;
    const interval = config.detectors.healthMs;
    let failures = 0;
    while (!until.aborted) {
      await delay(interval, undefined, { signal: until }).catch(() => {});
      if (until.aborted) return;
      try {
        await adapter.healthCheck(AbortSignal.any([until, AbortSignal.timeout(interval)]));
        failures = 0;
      } catch {
        if (!until.aborted && ++failures >= config.detectors.healthFailures) {
          failed();
          return;
        }
      }
    }
  }

  async function waitAtBoundary() {
    signal.throwIfAborted();
    let command = await log.control();
    if (command === 'cancel') throw new TestError('CANCELLED', '用户停止 Monkey 探索。');
    if (command !== 'pause') return;
    pausedAt = performance.now();
    await save(true);
    while (command === 'pause') {
      await delay(250, undefined, { signal });
      command = await log.control();
      if (command === 'cancel') throw new TestError('CANCELLED', '用户停止 Monkey 探索。');
      await flush();
      await diagnose();
      if (performance.now() >= absoluteExpiry || performance.now() - pausedAt > 1800000)
        throw new TestError('PAUSE_EXPIRED', '暂停时间超过上限。');
      if (performance.now() - lastCheckpoint > 2000) {
        await save(true);
        lastCheckpoint = performance.now();
      }
    }
    const pausedFor = performance.now() - pausedAt;
    pausedAt = undefined;
    expires = Math.min(absoluteExpiry, expires + pausedFor);
    pausedDuration += pausedFor;
    // We cannot infer continuous blank/loading time or reuse refs across a pause.
    blankSince = loadingSince = 0;
    snapshot = undefined;
    await save();
  }

  try {
    let end: ExplorationEnd = 'BUDGET_EXHAUSTED';
    let waiting = 0;
    if (log.start) {
      const observed = await verifyStart(log.start.expected);
      const actions = available(observed);
      graph.visit(pageState(observed), actions, pageIdentity(observed));
      planner?.see(pageState(observed), observed, actions);
      snapshot = { observation: observed, actions };
      const elapsed = performance.now() - started;
      started += elapsed;
      expires += elapsed;
      absoluteExpiry += elapsed;
      await save();
    }
    while (performance.now() < expires && steps < (config.limits.maxSteps ?? Infinity)) {
      await waitAtBoundary();
      await diagnose();
      if (replay && (issues.has(replay.issue) || steps >= replay.steps.length)) break;
      if (await boundary()) snapshot = undefined;
      const cached = snapshot;
      const observed =
        cached?.observation ??
        (steps === 0 && verifiedStart ? await verifyStart(verifiedStart) : await observe());
      snapshot = undefined;
      state = pageState(observed);
      if (observed.truncated) graph.truncated = true;
      const now = performance.now();
      await inspectVisual(observed);
      if (replay && issues.has(replay.issue)) break;
      if (now - sampledAt >= 10000) {
        sampledAt = now;
        const plan = planner?.snapshot(state, []);
        const bytes = await adapter
          .heap?.(AbortSignal.any([signal, AbortSignal.timeout(1000)]))
          .catch(() => undefined);
        trends.push({
          elapsedMs: Math.round(now - started - pausedDuration),
          states: graph.nodes.size,
          ...(plan ? { covered: plan.covered, lowYield: plan.repetitions.lowYield, steps } : {}),
          ...(config.evidence.network && adapter.network ? { requests } : {}),
          ...(typeof bytes === 'number' && Number.isFinite(bytes) ? { heapBytes: bytes } : {}),
        });
        if (trends.length > 180) trends.splice(1, 1);
        if (typeof bytes === 'number' && Number.isFinite(bytes)) {
          heaps.push(bytes);
          if (heaps.length > 6) heaps.shift();
          if (
            heaps.length === 6 &&
            bytes - heaps[0] > 32 * 1024 * 1024 &&
            bytes / heaps[0] > 1.25 &&
            heaps.every((sample, index) => !index || sample > heaps[index - 1]) &&
            ![...issues.values()].some((issue) => issue.kind === 'SUSPECTED_HEAP_GROWTH')
          )
            await diagnose([{ kind: 'SUSPECTED_HEAP_GROWTH', severity: 'warning' }]);
        }
      }
      const actions = cached?.actions ?? available(observed);
      if (!cached) {
        graph.visit(state, actions, pageIdentity(observed));
        planner?.see(state, observed, actions);
      }
      let picked = actions[0];
      let action: Action | undefined;
      let decision: ReturnType<ExplorationPlanner['select']> | undefined;
      if (replay) {
        const expected = replay.steps[steps];
        if (
          expected.status !== 'executed' ||
          expected.action.reproducible === false ||
          expected.reproducible === false
        )
          throw new TestError('MONKEY_TRACE_UNCONFIRMED', '拒绝回放未确认操作。');
        let matches = actions.filter(({ action }) => actionId(action) === actionId(expected.action));
        const reset = expected.action.tool === 'scene_reset';
        // A state/element can be briefly absent while an already confirmed
        // action settles. Poll read-only observations, never re-dispatch it.
        const deadline = Math.min(expires, performance.now() + Math.min(2500, config.detectors.actionMs));
        while ((replay.strict && expected.before !== state) || (!reset && !matches.length)) {
          if (matches.length > 1 || performance.now() >= deadline) return 'path_invalid';
          const command = await log.control();
          if (command === 'cancel') throw new TestError('CANCELLED', '用户停止 Monkey 探索。');
          if (command === 'pause') break;
          await delay(100, undefined, { signal });
          const current = await observe();
          state = pageState(current);
          await diagnose();
          await inspectVisual(current);
          if (issues.has(replay.issue)) return 'reproduced';
          const discovered = candidates(current, adapter.capabilities);
          graph.visit(state, discovered, pageIdentity(current));
          matches = discovered.filter(({ action }) => actionId(action) === actionId(expected.action));
        }
        const boundary = await log.control();
        if (boundary === 'cancel') throw new TestError('CANCELLED', '用户停止 Monkey 探索。');
        if (boundary === 'pause') continue;
        signal.throwIfAborted();
        if (replay.strict && expected.before !== state) return 'path_invalid';
        if (reset) {
          if (!adapter.recover) return 'path_invalid';
          await recover(state);
          await save();
          continue;
        }
        if (matches.length !== 1) return 'path_invalid';
        picked = matches[0];
        // Only the generated input index comes from disk; dispatch the newly
        // resolved action and selector, never stale locator or lifecycle data.
        if (
          picked.action.tool === 'enter_text' &&
          (!Number.isInteger(expected.action.input) ||
            inputValue(expected.action.input!, config) === undefined)
        )
          return 'path_invalid';
        action = { ...picked.action, input: expected.action.input };
      } else {
        decision = planner!.select(state, actions, {
          elapsedMs: Math.round(performance.now() - started - pausedDuration),
          step: steps,
          recover: !!adapter.recover && recoveryAttempts < 3,
          recovering: recoveryAttempts > 0,
          focus: !!adapter.focus,
        });
        if ('candidate' in decision) {
          picked = decision.candidate;
          action = {
            ...picked.action,
            ...(picked.action.tool === 'enter_text'
              ? { input: decision.input ?? nextInput(picked.inputKind, config, choose) }
              : {}),
          };
        }
      }
      if (performance.now() >= expires) break;
      const beforeDispatch = await log.control();
      signal.throwIfAborted();
      if (beforeDispatch === 'cancel') throw new TestError('CANCELLED', '用户停止 Monkey 探索。');
      if (beforeDispatch === 'pause') continue;
      if (!action) {
        if (replay) return 'path_invalid';
        if (
          (blankSince && now - blankSince <= config.detectors.blankMs + 1000) ||
          (loadingSince && now - loadingSince <= config.detectors.loadingMs + 1000) ||
          (decision && 'wait' in decision && waiting++ < 5)
        ) {
          await delay(250, undefined, { signal });
          continue;
        }
        if (decision && 'reset' in decision) {
          await recover(state);
          await save();
          continue;
        }
        if (decision && 'focus' in decision) {
          await focus(decision.focus);
          await save();
          continue;
        }
        end = decision && 'finish' in decision ? decision.finish : 'NO_REACHABLE_FRONTIER';
        if (end === 'NO_REACHABLE_FRONTIER' || end === 'LOOP_ESCAPE_EXHAUSTED') {
          planner?.finish(end);
          blockedCount++;
          await diagnose([{ kind: end, severity: 'blocked', fingerprint: state }]);
          throw new TestError(end, '当前没有可验证的探索路径。');
        }
        break;
      }
      waiting = 0;
      if (await boundary()) continue;
      if (performance.now() >= expires) break;
      if (!replay && config.limits.durationSeconds !== undefined && steps > 0) {
        const recent = recentActionTimes.get(action.tool) ?? [];
        const settleMs = Math.max(40, ...recent) * 1.5 + 40;
        const remaining = expires - performance.now();
        if (remaining < settleMs) {
          if (remaining > 0) await delay(Math.ceil(remaining), undefined, { signal });
          break;
        }
      }
      planner?.dispatch(picked);

      const { selector } = picked;
      const start = performance.now();
      const row: Trace = { step: ++steps, at: Date.now(), before: state, action, status: 'dispatched' };
      await trace(row);
      const finished = new AbortController();
      const actionDeadline = AbortSignal.timeout(
        Math.max(1, Math.floor(Math.min(config.detectors.actionMs, expires - performance.now()))),
      );
      let unresponsive = false;
      // Flutter can intentionally stop scheduling frames while in the background.
      // This transition has its own PID/foreground checks and the same action deadline.
      const busyProbe =
        action.tool === 'cycle_background'
          ? undefined
          : probeWhileBusy(AbortSignal.any([signal, actionDeadline, finished.signal]), () => {
              unresponsive = true;
            });
      let result;
      try {
        signal.throwIfAborted();
        result = await adapter.perform(
          action,
          selector,
          action.input === undefined ? undefined : inputValue(action.input, config),
          AbortSignal.any([signal, actionDeadline]),
          !!planner && config.runtime === 'web' && !planner.inExternalStage(),
        );
        if (actionDeadline.aborted) result = { ok: false, code: 'TIMEOUT', uncertain: true };
        else if (signal.aborted && !result.ok) result = { ...result, uncertain: true };
      } catch (error) {
        const failure = outcome(error, 'ACTION_UNCONFIRMED');
        result = {
          ok: false,
          code: failure.code,
          uncertain:
            signal.aborted || actionDeadline.aborted || failure.uncertain || !safeSkip.has(failure.code),
        };
      } finally {
        finished.abort();
        await busyProbe;
      }
      row.durationMs = Math.round(performance.now() - start);
      row.code = result.code;
      row.status = result.uncertain ? 'uncertain' : result.ok ? 'executed' : 'skipped';
      let gain = false;
      if (!result.uncertain && result.ok) {
        try {
          const external = await boundary(picked);
          let current = await observe();
          if (
            planner &&
            !external &&
            ((current.loading && !observed.loading) || (current.blank && !observed.blank))
          ) {
            const settle = Math.min(expires, performance.now() + 500);
            while ((current.loading || current.blank) && performance.now() + 100 < settle) {
              await delay(100, undefined, { signal });
              await boundary(picked);
              current = await observe();
            }
          }
          snapshot = { observation: current, actions: available(current) };
          row.after = pageState(current);
          if (current.truncated) graph.truncated = true;
          const before = graph.nodes.get(state);
          const destination = graph.nodes.get(row.after);
          const edgeId = hash([state, row.after, actionId(action)]);
          gain =
            !destination ||
            snapshot.actions.some(({ action }) => !destination.discovered[actionId(action)]) ||
            (!external && (!before?.executed[actionId(action)] || !graph.edges.has(edgeId)));
          graph.visit(row.after, snapshot.actions, pageIdentity(current));
          planner?.see(
            row.after,
            current,
            snapshot.actions,
            external ? undefined : state,
            external ? undefined : picked,
          );
          if (external) {
            row.reproducible = false;
            row.code = 'APP_FOREGROUND_RECOVERED';
          } else graph.record(state, row.after, action);
        } catch (error) {
          if (outcome(error, '').code === 'APP_FOREGROUND_LOST') {
            row.reproducible = false;
            row.code = 'APP_FOREGROUND_LOST';
          }
          throw error;
        } finally {
          await trace(row);
        }
      } else await trace(row);
      if (result.uncertain) await flush();
      const findings: Diagnostic[] = [];
      if (unresponsive) findings.push({ kind: 'UI_UNRESPONSIVE', severity: 'warning' });
      if (result.uncertain) findings.push({ kind: 'ACTION_UNCONFIRMED', severity: 'uncertain' });
      await diagnose(findings);

      if (!result.ok && !safeSkip.has(result.code ?? ''))
        throw new TestError(result.code ?? 'ACTION_FAILED', '探索操作失败。');
      if (replay && !result.ok) return 'path_invalid';
      const key = state + actionId(action);
      const previous = attempts.get(key) ?? 0;
      if (previous) repeated++;
      attempts.set(key, previous + 1);
      if (attempts.size >= 100000) attempts.clear();
      if (decision && 'candidate' in decision)
        planner?.record(state, row.after ?? state, decision, action, Math.round(performance.now() - start), {
          ok: result.ok && row.code !== 'APP_FOREGROUND_RECOVERED',
          repeated: !!previous,
          gain,
        });
      const recent = recentActionTimes.get(action.tool) ?? [];
      recent.push(Math.round(performance.now() - start));
      if (recent.length > 8) recent.shift();
      recentActionTimes.set(action.tool, recent);
      if (performance.now() - lastCheckpoint > 1000) {
        await save();
        lastCheckpoint = performance.now();
      }
    }
    if (replay && !issues.has(replay.issue)) {
      const observationWindow =
        replay.kind === 'SUSPECTED_BLANK'
          ? config.detectors.blankMs
          : replay.kind === 'SUSPECTED_LOADING'
            ? config.detectors.loadingMs
            : 0;
      const deadline = performance.now() - pausedDuration + observationWindow + 1000;
      while (
        performance.now() < expires &&
        performance.now() - pausedDuration < deadline &&
        !issues.has(replay.issue)
      ) {
        await waitAtBoundary();
        await diagnose();
        if (issues.has(replay.issue)) break;
        const observed = await observe();
        state = pageState(observed);
        await inspectVisual(observed);
        await delay(observationWindow ? 150 : 50, undefined, { signal });
      }
    }
    await flush();
    await diagnose();
    if ((await log.control()) === 'cancel') throw new TestError('CANCELLED', '用户停止 Monkey 探索。');
    planner?.finish(end);
    return replay ? (issues.has(replay.issue) ? 'reproduced' : 'not_reproduced') : undefined;
  } catch (error) {
    // Renderer/Worker loss can abort the controller while the explorer is
    // paused or awaiting an action. Drain locally buffered evidence before
    // checkpointing, without issuing new runtime commands on a lost target.
    if (signal.aborted && !outcome(error, '').uncertain) await diagnose();
    throw error;
  } finally {
    await save(false, true);
  }
}
