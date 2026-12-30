import { z } from 'zod';

export const defaultRunnerTimeoutSeconds = 14400;

const id = z.string().regex(/^[\w.-]{1,128}$/);
const count = (limit: number) => z.number().int().min(1).max(limit);
const actionRef = z.object({ sceneId: id, actionId: id }).strict();
const limits = z
  .object({ durationSeconds: count(14400).optional(), maxSteps: count(100000).optional() })
  .strict();
const weights = z
  .object({
    smart: z.number().int().min(0).max(100),
    random: z.number().int().min(0).max(100),
    stress: z.number().int().min(0).max(100),
  })
  .strict()
  .refine(({ smart, random, stress }) => smart + random + stress > 0);
const detectorDefaults = {
  actionMs: 10000,
  healthMs: 2000,
  healthFailures: 3,
  blankMs: 5000,
  loadingMs: 30000,
  requestWindowMs: 10000,
  requestLimit: 20,
};
const detectors = z
  .object({
    actionMs: count(30000).min(100),
    healthMs: count(30000).min(250),
    healthFailures: count(10),
    blankMs: count(120000),
    loadingMs: count(300000),
    requestWindowMs: count(120000),
    requestLimit: count(500).min(2),
  })
  .partial()
  .strict();
const evidence = z
  .object({ screenshots: z.enum(['failure', 'off']), network: z.boolean(), trace: z.literal(true) })
  .partial()
  .strict();
const flutterChannelMode = z.enum(['disabled', 'loopback_fixture']);
const flutterChannels = z
  .object({
    nativeSdk: flutterChannelMode,
    backgroundIsolate: flutterChannelMode,
    webView: flutterChannelMode,
  })
  .strict();
const sessionOptions = {
  manualLogin: z.boolean().optional(),
  holdAfterRun: z.boolean().optional(),
};
const marker = z.string().min(1).max(512);
export const monkeyIgnoreTargets = z
  .object({
    widgetKeys: z.array(z.union([marker, z.number().int().safe()])).optional(),
    testIds: z.array(marker).optional(),
  })
  .strict();
export type MonkeyIgnoreTargets = z.infer<typeof monkeyIgnoreTargets>;

export function combineMonkeyIgnoreTargets(
  ...lists: (MonkeyIgnoreTargets | undefined)[]
): MonkeyIgnoreTargets | undefined {
  const widgetKeys = [...new Set(lists.flatMap((list) => list?.widgetKeys ?? []))];
  const testIds = [...new Set(lists.flatMap((list) => list?.testIds ?? []))];
  return widgetKeys.length || testIds.length ? { widgetKeys, testIds } : undefined;
}

export const monkeyMode = z.enum(['random', 'smart', 'scenario', 'stress', 'hybrid', 'planned']);
const widgetKey = z.union([marker, z.number().int().safe()]);
const focusEntry = z.union([
  z.object({ widgetKey }).strict(),
  z.object({ testId: marker }).strict(),
  z.object({ route: marker.regex(/^\/(?!\/)[^?#]*$/) }).strict(),
  z.object({ action: actionRef, verify: actionRef, start: actionRef.optional() }).strict(),
]);
export const monkeyPlanning = z
  .object({
    scanPercent: z.number().int().min(0).max(99).optional(),
    stressPercent: z.number().int().min(0).max(99).optional(),
    focus: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(128),
            entry: focusEntry,
            weight: z.number().int().min(1).max(100).optional(),
            targetSeconds: count(14400).optional(),
          })
          .strict()
          .refine(
            ({ weight, targetSeconds }) => weight === undefined || targetSeconds === undefined,
            '重点模块只能选择权重或目标时长。',
          ),
      )
      .max(50)
      .refine(
        (focus) => new Set(focus.map(({ name }) => name)).size === focus.length,
        '重点模块名称不能重复。',
      )
      .optional(),
  })
  .strict()
  .refine(
    ({ scanPercent, stressPercent }) => (scanPercent ?? 0) + (stressPercent ?? 0) < 100,
    '扫描和压力比例之和必须小于 100。',
  );

export const defaultPlanning = { scanPercent: 10, stressPercent: 10 };

const profileShape = {
  ...sessionOptions,
  ignoreTargets: monkeyIgnoreTargets.optional(),
  /** Attach to an App the user already runs, optionally limited by the host's monkeyLive settings. */
  live: z.boolean().optional(),
  commonScenes: z.array(id).max(20).optional(),
  runtime: z.enum(['flutter', 'web']),
  mode: monkeyMode.default('planned'),
  planning: monkeyPlanning.optional(),
  deferTargets: monkeyIgnoreTargets.optional(),
  mockSceneId: id.optional(),
  mockDelayMsByScene: z
    .record(id, z.number().int().min(0).max(5000))
    .refine((entries) => Object.keys(entries).length <= 16)
    .default({}),
  setup: actionRef.optional(),
  verify: actionRef.optional(),
  start: z.literal('observe').optional(),
  reset: actionRef.optional(),
  limits: limits.default({}),
  strategy: weights.default({ smart: 60, random: 25, stress: 15 }),
  evidence: evidence
    .transform(({ screenshots, network }) => ({
      screenshots: screenshots ?? ('failure' as const),
      network: network ?? true,
    }))
    .default({ screenshots: 'failure', network: true }),
  flutterIsolation: z.literal('verified_test_host').optional(),
  flutterChannels: flutterChannels.optional(),
  flutterDeviceLifecycle: z.boolean().default(false),
  webAssets: z
    .array(
      z
        .string()
        .max(512)
        .regex(/^\/(?!\/)[A-Za-z0-9_./-]*$/),
    )
    .max(500)
    .default([]),
  webLocale: z
    .string()
    .min(2)
    .max(35)
    .refine((tag) => {
      try {
        return Intl.getCanonicalLocales(tag).length === 1;
      } catch {
        return false;
      }
    })
    .optional(),
  webRotateViewport: z.boolean().default(false),
  webCycleVisibility: z.boolean().optional(),
  expectedPolling: z.array(z.string().min(1).max(256)).max(50).default([]),
  detectors: detectors.transform((patch) => ({ ...detectorDefaults, ...patch })).default(detectorDefaults),
  syntheticInputs: z.array(z.string().max(16384)).max(32).default([]),
  maxInputLength: count(16384).default(2048),
  headless: z.boolean().default(true),
  crashRestarts: z.number().int().min(0).max(2).default(0),
  runnerTimeoutSeconds: count(defaultRunnerTimeoutSeconds).optional(),
};
const savedProfile = z
  .object({ id, name: z.string().min(1).max(128), ...profileShape, mode: monkeyMode.optional() })
  .strict();

const startRequired = ({ verify, start }: { verify?: unknown; start?: unknown }) => !!verify !== !!start;

export const monkeyProfile = savedProfile
  .extend({ mode: profileShape.mode })
  .refine(startRequired, '请指定起点验证动作或运行时起点观察。')
  .superRefine(({ mode, planning, limits }, ctx) => {
    if (mode !== 'planned') return;
    const scan = planning?.scanPercent ?? defaultPlanning.scanPercent;
    const stress = planning?.stressPercent ?? defaultPlanning.stressPercent;
    const target = planning?.focus?.reduce((total, focus) => total + (focus.targetSeconds ?? 0), 0) ?? 0;
    const duration = limits.durationSeconds ?? (limits.maxSteps === undefined ? 1800 : undefined);
    const issue = (message: string) => ctx.addIssue({ code: 'custom', path: ['planning'], message });
    if (scan + stress >= 100) issue('合并默认值后，扫描和压力比例之和必须小于 100。');
    if (target && duration === undefined) issue('仅步数任务请使用重点权重，不能指定目标时长。');
    if (duration !== undefined && target > (duration * (100 - scan - stress)) / 100)
      issue('重点模块目标时长合计超过深度探索预算。');
  });
export const monkeyProfiles = z
  .array(savedProfile.refine(startRequired, '请指定起点验证动作或运行时起点观察。'))
  .max(50)
  .default([])
  .superRefine((profiles, ctx) => {
    if (new Set(profiles.map((profile) => profile.id)).size !== profiles.length)
      ctx.addIssue({ code: 'custom', message: 'Monkey 配置 ID 重复。' });
  });
export const monkeyRequest = z
  .object({
    ...profileShape,
    mode: profileShape.mode.unwrap(),
    mockDelayMsByScene: profileShape.mockDelayMsByScene.unwrap(),
    limits: profileShape.limits.unwrap(),
    strategy: profileShape.strategy.unwrap(),
    evidence,
    webAssets: profileShape.webAssets.unwrap(),
    webRotateViewport: profileShape.webRotateViewport.unwrap(),
    flutterDeviceLifecycle: profileShape.flutterDeviceLifecycle.unwrap(),
    expectedPolling: profileShape.expectedPolling.unwrap(),
    maxInputLength: profileShape.maxInputLength.unwrap(),
    headless: profileShape.headless.unwrap(),
    crashRestarts: profileShape.crashRestarts.unwrap(),
    detectors,
    syntheticInputs: profileShape.syntheticInputs.unwrap(),
  })
  .partial()
  .extend({
    profileId: id.optional(),
    mockSceneIds: z
      .array(id)
      .min(2)
      .max(8)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
    deviceId: z.string().min(1).max(200).optional(),
    durationSeconds: count(14400).optional(),
    maxSteps: count(100000).optional(),
    seed: z.number().int().min(0).max(0xffffffff).optional(),
  })
  .strict();
export const monkeyDefaults = z
  .object({
    ...sessionOptions,
    mode: monkeyMode,
    planning: profileShape.planning,
    deferTargets: profileShape.deferTargets,
    commonScenes: profileShape.commonScenes,
    mockSceneId: id,
    setup: actionRef,
    verify: actionRef,
    reset: actionRef,
    flutterIsolation: profileShape.flutterIsolation,
    flutterChannels: profileShape.flutterChannels,
    webAssets: profileShape.webAssets.unwrap(),
  })
  .partial()
  .strict();

export const quickMonkeyRequest = monkeyRequest
  .pick({
    live: true,
    manualLogin: true,
    holdAfterRun: true,
    profileId: true,
    mockSceneId: true,
    mockSceneIds: true,
    setup: true,
    verify: true,
    deviceId: true,
    durationSeconds: true,
    maxSteps: true,
    seed: true,
    mode: true,
    planning: true,
    deferTargets: true,
    ignoreTargets: true,
    runnerTimeoutSeconds: true,
    webAssets: true,
  })
  .extend({ openReport: z.boolean().optional(), existingOnly: z.boolean().optional() })
  .strict();

export type QuickMonkeyRequest = z.input<typeof quickMonkeyRequest>;
export type StartReceipt = { fingerprint: string; samples: number; controls: number };

export function resolveMonkeyProfile(
  runtime: Source,
  input: MonkeyRequest,
  selected?: z.infer<typeof savedProfile>,
  defaults?: z.infer<typeof monkeyDefaults>,
): MonkeyConfig {
  const { profileId, durationSeconds, maxSteps, deviceId, seed, mockSceneIds, ...overrides } = input;
  // One-shot nested and top-level budgets both replace the saved profile's
  // budget. A step-only request must not inherit a saved duration (or vice versa).
  const budget = {
    durationSeconds: durationSeconds ?? overrides.limits?.durationSeconds,
    maxSteps: maxSteps ?? overrides.limits?.maxSteps,
  };
  const live = overrides.live ?? selected?.live;
  // A live session waits for the user by default. An explicit value or a login action turns that off.
  const manualLogin =
    overrides.manualLogin ?? selected?.manualLogin ?? (live && !(overrides.setup ?? selected?.setup));
  const planning = { ...defaults?.planning, ...selected?.planning, ...overrides.planning };
  const profile = monkeyProfile.parse({
    id: 'monkey',
    name: 'Monkey 探索',
    runtime,
    ...selected,
    ...overrides,
    mode: overrides.mode ?? selected?.mode ?? defaults?.mode,
    ...(manualLogin ? { setup: undefined, ...(live ? {} : { reset: undefined }) } : {}),
    // The user's App always stays open, so there is nothing to hold.
    ...(live ? { manualLogin, holdAfterRun: undefined } : {}),
    verify: overrides.start ? undefined : (overrides.verify ?? selected?.verify),
    start: overrides.verify ? undefined : (overrides.start ?? selected?.start),
    limits: budget.durationSeconds !== undefined || budget.maxSteps !== undefined ? budget : selected?.limits,
    mockDelayMsByScene: { ...selected?.mockDelayMsByScene, ...overrides.mockDelayMsByScene },
    ...(Object.keys(planning).length ? { planning } : {}),
    ...(defaults?.deferTargets || selected?.deferTargets || overrides.deferTargets
      ? {
          deferTargets: combineMonkeyIgnoreTargets(
            defaults?.deferTargets,
            selected?.deferTargets,
            overrides.deferTargets,
          ),
        }
      : {}),
    detectors: { ...selected?.detectors, ...overrides.detectors },
    evidence: { ...selected?.evidence, ...overrides.evidence },
  });
  const ignoreTargets = combineMonkeyIgnoreTargets(selected?.ignoreTargets, overrides.ignoreTargets);
  return ignoreTargets ? { ...profile, ignoreTargets } : profile;
}
export const runIdSchema = z.string().uuid();
export const issueIdSchema = z.string().regex(/^[a-f0-9]{24}$/);

export type MonkeyConfig = z.infer<typeof monkeyProfile>;
export type MonkeyRequest = z.infer<typeof monkeyRequest>;
export type Source = MonkeyConfig['runtime'];
export type Selector = {
  source: Source;
  key?: string | number;
  testId?: string;
  role?: string;
  name?: string;
  frame?: { testId: string };
  ref?: string;
};
export interface Element {
  type: string;
  key?: string | number;
  testId?: string;
  frame?: { testId: string };
  stableRole?: Extract<import('../../browser/ui-schema').WebSelector, { role: string }>;
  label?: string;
  obscured?: boolean;
  selector: Selector;
  actions: string[];
  enabled: boolean;
  actionable: boolean;
  checked?: boolean;
  selected?: boolean;
  context?: string;
  navigation?: boolean;
  leavesApp?: boolean;
  inputKind?: string;
}
export interface Observation {
  route?: string;
  blank?: boolean;
  loading?: boolean;
  truncated?: boolean;
  elements: Element[];
  canGoBack?: boolean;
  lifecycle?: string;
  viewport?: { width: number; height: number };
  orientation?: 'PORTRAIT' | 'LANDSCAPE';
}
export interface Diagnostic {
  kind: string;
  severity: 'critical' | 'error' | 'warning' | 'environment' | 'blocked' | 'uncertain';
  source?: 'framework' | 'unhandled';
  fingerprint?: string;
  ruleId?: string;
  summary?: string;
  frames?: string[];
}
export type NetworkReceipt =
  | {
      domain: 'http';
      id: string;
      at: number;
      method: string;
      request: string;
      status?: number;
      durationMs?: number;
      mocked: boolean;
      rule?: string;
    }
  | {
      domain: 'ws';
      id: string;
      at: number;
      connection: string;
      direction: 'inbound' | 'outbound';
      bytes: number;
      outcome: string;
      rule?: string;
    };
export interface Issue extends Diagnostic {
  network?: NetworkReceipt[];
  segment?: number;
  signature?: string;
  id: string;
  firstStep: number;
  lastStep: number;
  count: number;
  state: string;
  screenshot?: string;
  screenshotUnavailable?: string;
  timeline?: Trace[];
  lastOccurrence?: IssueOccurrence;
  pathSamples?: IssueOccurrence[];
}
export interface IssueOccurrence {
  step: number;
  state: string;
  action?: string;
  path: string;
  exploration?: { phase: ExplorationPhase; module?: string; event?: string };
}
export interface Action {
  tool: string;
  identity: string;
  stable?: Selector;
  input?: number;
  direction?: 'up' | 'down' | 'left' | 'right';
  keyName?: 'Enter' | 'Tab' | 'Escape';
  viewport?: NonNullable<Observation['viewport']>;
  orientation?: NonNullable<Observation['orientation']>;
  reproducible?: false;
}
export interface Trace {
  step: number;
  segment?: number;
  at: number;
  before: string;
  after?: string;
  action: Action;
  status: 'dispatched' | 'executed' | 'skipped' | 'uncertain';
  code?: string;
  reproducible?: false;
  durationMs?: number;
}
export interface GraphNode {
  id: string;
  page?: string;
  segment?: number;
  visits: number;
  firstSeenAt: number;
  module?: string;
  exploration?: PageExploration;
  uncertainIdentity?: boolean;
  inputCategories?: Record<string, number>;
  discovered: Record<string, number>;
  executed: Record<string, number>;
}
export interface GraphEdge {
  from: string;
  to: string;
  action: string;
  tool?: string;
  count: number;
}
export interface MonkeyTrend {
  elapsedMs: number;
  states: number;
  requests?: number;
  heapBytes?: number;
  covered?: number;
  lowYield?: number;
  steps?: number;
}
export type ExplorationPhase = 'scan' | 'explore' | 'stress' | 'external';
export type PageExploration = 'unvisited' | 'exploring' | 'partial' | 'exhausted' | 'blocked' | 'deferred';
export type ExplorationEnd =
  | 'COVERAGE_EXHAUSTED'
  | 'NO_REACHABLE_FRONTIER'
  | 'LOOP_ESCAPE_EXHAUSTED'
  | 'BUDGET_EXHAUSTED'
  | 'APP_FOREGROUND_LOST';

export interface ExplorationModule {
  id: string;
  name: string;
  state: PageExploration;
  pages: number;
  discovered: number;
  covered: number;
  budgetMs?: number;
  budgetSteps?: number;
  entryObserved?: boolean;
  usedMs: number;
  usedSteps: number;
  issues: number;
}

export interface ExplorationPlan {
  phase: ExplorationPhase;
  module?: string;
  target?: string;
  end?: ExplorationEnd;
  pages: number;
  states: number;
  discovered: number;
  covered: number;
  frontier: number;
  repetitions: { navigation: number; pressure: number; lowYield: number };
  escape: { attempts: number; successes: number };
  external: { confirmed: number; recovered: number; deferred: number; executed: number };
  phases: Partial<Record<ExplorationPhase, { steps: number; elapsedMs: number }>>;
  modules: ExplorationModule[];
  events: { step: number; kind: string; module?: string }[];
  paths: { signature: string; count: number }[];
}

export type Status =
  | 'queued'
  | 'preparing'
  | 'running'
  | 'waiting_login'
  | 'waiting_release'
  | 'paused'
  | 'stopping'
  | 'finalizing'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'blocked'
  | 'uncertain';
export interface MonkeyState {
  version: 1;
  runId: string;
  runtime: Source;
  mode: MonkeyConfig['mode'];
  status: Status;
  handoff?: { phase: 'login' | 'release'; deviceId: string; platform: string; since: number };
  loginConfirmedAt?: number;
  live?: {
    blockedRequests: number;
    excludedControls: number;
    allowedHosts?: string[];
    denyActions?: string[];
  };
  releasedAt?: number;
  startedAt: number;
  finishedAt?: number;
  heartbeat: number;
  seed: number;
  steps: number;
  states: number;
  edges: number;
  discovered: number;
  exercised: number;
  truncated: boolean;
  issues: number;
  omittedIssues: number;
  networkReceipts?: number;
  omittedNetworkReceipts?: number;
  recoveries: number;
  recoveryAttempts?: number;
  blockedCount?: number;
  elements?: number;
  trends?: MonkeyTrend[];
  cleanup: 'pending' | 'confirmed' | 'unconfirmed';
  reason?: string;
  configHash?: string;
  explorationPlan?: ExplorationPlan;
  plan?: {
    actions: readonly string[];
    device?: string;
    profileId: string;
    mockSceneId?: string;
    mockSceneIds?: string[];
    limits: MonkeyConfig['limits'];
    effective?: {
      live?: boolean;
      manualLogin?: boolean;
      holdAfterRun?: boolean;
      strategy: MonkeyConfig['strategy'];
      planning?: MonkeyConfig['planning'];
      deferredTargetCount?: number;
      detectors: MonkeyConfig['detectors'];
      evidence: MonkeyConfig['evidence'] & { trace: true };
      setup?: MonkeyConfig['setup'];
      verify?: MonkeyConfig['verify'];
      start?: MonkeyConfig['start'];
      reset?: MonkeyConfig['reset'];
      maxInputLength: number;
      ignoredTargetCount?: number;
      runnerTimeoutSeconds?: number;
      syntheticInputCount: number;
      expectedPollingCount: number;
      mockDelayMsByScene: MonkeyConfig['mockDelayMsByScene'];
      flutterChannels?: MonkeyConfig['flutterChannels'];
      flutterDeviceLifecycle?: boolean;
      webViewport?: { width: number; height: number };
      webLocale?: string;
      webCycleVisibility?: boolean;
      headless?: boolean;
    };
  };
  segment?: number;
  segments?: {
    number: number;
    mockSceneId?: string;
    explorationPlan?: ExplorationPlan;
    steps: number;
    status: string;
    cleanup?: string;
    networkReceipts?: number;
    report?: string;
    restartAfterCrash?: boolean;
  }[];
  startObservations?: Record<number, StartReceipt>;
  report?: string;
  result?: 'issues_found' | 'no_issues_observed';
  elapsedMs?: number;
  remainingSteps?: number;
  repeated?: number;
  remainingMs?: number;
  currentState?: string;
  timeline?: Trace[];
  sourceRunId?: string;
  replayAttempt?: number;
  shortestVerifiedSteps?: number;
  issueId?: string;
  replay?: 'reproduced' | 'not_reproduced' | 'path_invalid';
}
