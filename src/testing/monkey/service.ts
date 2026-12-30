import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { execFile } from 'node:child_process';
import { prepareTestSimulator } from '../../../scripts/test-simulator.cjs';
import {
  appendFile,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { batchBrowserStorage, BrowserDependencies } from '../../browser/dependencies';
import { validateWebAction } from '../../browser/ui-schema';
import { compileSceneAction } from '../../workflows/model';
import { launchDebugProcess } from '../debug-client';
import { escaped, readDebugReportFile, renderReportPage } from '../debug-report';
import {
  debugSelection,
  freezeDebugDefinition,
  inspectMonkeyDevice,
  readDebugProject,
  resolveDebugDevice,
  runDebugSuite,
  type DebugBatchReport,
} from '../debug-runner';
import { TestError, validateTestDocument } from '../model';
import { explore, inputValue, outcome, Graph } from './engine';
import { normalizeVmUrl } from '../../vm/client';
import { runLiveSession } from './live';
import { readMonkeyIgnoreTargets } from './ignore-file';
import { actionsFor } from './runtime';
import { explorationBudget, explorationPhaseLabels, explorationReview } from './budget';
import {
  endReason,
  evidenceTable,
  focusRows,
  issueEvidence,
  issueTitle,
  monkeyOverview,
  stepEvidence,
} from './report-evidence';
import {
  defaultRunnerTimeoutSeconds,
  issueIdSchema,
  combineMonkeyIgnoreTargets,
  resolveMonkeyProfile,
  monkeyRequest,
  runIdSchema,
  type Issue,
  type ExplorationPlan,
  type GraphNode,
  type GraphEdge,
  type MonkeyConfig,
  type MonkeyRequest,
  type MonkeyState,
  type Trace,
} from './model';
import { DeviceLease } from '../../automation/lease';
import type { MonkeyRuntime } from './runtime';
import { homedir } from 'node:os';

const statuses = new Set(['completed', 'failed', 'blocked', 'cancelled', 'uncertain']);
const attachedEntry = 'monkey.json';
const journal = 'trace.jsonl';

async function reportRoot(workspace: string, create = false) {
  const root = await realpath(workspace);
  let path = root;
  for (const part of ['.flutter-pilot', 'reports']) {
    path = join(path, part);
    if (create)
      await mkdir(path, { mode: 0o700 }).catch((error) => {
        if (error.code !== 'EEXIST') throw error;
      });
    if (!(await lstat(path)).isDirectory())
      throw new TestError('REPORT_PATH_INVALID', '测试报告目录不是本项目目录。');
  }
  return path;
}
async function taskPath(workspace: string, id: string) {
  const path = join(await reportRoot(workspace), runIdSchema.parse(id));
  if (!(await lstat(path)).isDirectory()) throw new TestError('REPORT_PATH_INVALID', 'Monkey 报告目录无效。');
  return path;
}
async function save(path: string, value: string) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, value, { flag: 'wx', mode: 0o600 });
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(() => {});
  }
}
const json = (value: unknown) => JSON.stringify(value);
const file = <T>(path: string, max?: number) => readDebugReportFile<T>(path, max);
const pending = (status: string) => !statuses.has(status);
const stateOf = (dir: string) => file<MonkeyState>(join(dir, attachedEntry));
const issuesOf = (dir: string) =>
  file<Issue[]>(join(dir, 'issues.json'), 40 * 1024 * 1024).catch(() =>
    file<Issue[]>(join(dir, 'live-issues.json')).catch(() => []),
  );

export async function listMonkeyProfiles(workspace: string) {
  const { config } = await readDebugProject(workspace, undefined, undefined, { monkey: true });
  return {
    runtime: config.runtime === 'web' ? 'web' : 'flutter',
    defaults: config.monkeyDefaults,
    profiles: config.monkeyProfiles.map((profile) => ({
      ...profile,
      mode: profile.mode ?? config.monkeyDefaults?.mode ?? 'planned',
    })),
  };
}

export async function readMonkeyProject(workspace: string) {
  const definition = await readDebugProject(workspace, undefined, undefined, { monkey: true });
  const saved = await readMonkeyIgnoreTargets(definition.project);
  if (saved?.widgetKeys?.length || saved?.testIds?.length)
    definition.config.monkeyIgnoreTargets = combineMonkeyIgnoreTargets(
      definition.config.monkeyIgnoreTargets,
      saved,
    );
  return definition;
}

export function monkeySourceFingerprint(definition: Awaited<ReturnType<typeof readDebugProject>>) {
  const { root, config, tests, entry, flutterRoot, webProfile } = definition;
  return createHash('sha256')
    .update(json({ root, config, tests, entry, flutterRoot, webProfile }))
    .digest('hex');
}

async function prepare(
  workspace: string,
  request: MonkeyRequest,
  signal?: AbortSignal,
  sourceFingerprint?: string,
) {
  const input = monkeyRequest.parse(request);
  const definition = await readMonkeyProject(workspace);
  if (sourceFingerprint && monkeySourceFingerprint(definition) !== sourceFingerprint)
    throw new TestError('EDIT_CONFLICT', '自动选择期间宿主启动项或用例已改变，请重新检查。');
  const { config, root } = definition;
  const selected = input.profileId
    ? config.monkeyProfiles.find((profile) => profile.id === input.profileId)
    : undefined;
  if (input.profileId && !selected)
    throw new TestError('MONKEY_PROFILE_NOT_FOUND', '未找到指定的 Monkey 配置。');
  const { deviceId, seed } = input;
  const live = input.live ?? selected?.live ?? false;
  const mode = config.runtime === 'web' && !live ? 'web' : 'flutter';
  if (!input.verify && !input.start && !selected)
    throw new TestError('MONKEY_VERIFY_REQUIRED', '请指定起点验证动作，或使用一句话探索。');
  const profile = resolveMonkeyProfile(mode, input, selected, config.monkeyDefaults);
  const ignoreTargets = combineMonkeyIgnoreTargets(config.monkeyIgnoreTargets, profile.ignoreTargets);
  if (ignoreTargets) profile.ignoreTargets = ignoreTargets;
  if (profile.runtime !== mode || (selected && selected.runtime !== mode))
    throw new TestError('WRONG_MONKEY_RUNTIME', 'Monkey 平台必须匹配项目测试启动配置。');
  if (live) {
    if (profile.mockSceneId || input.mockSceneIds || profile.crashRestarts || profile.flutterDeviceLifecycle)
      throw new TestError(
        'LIVE_OPTION_UNSUPPORTED',
        '接入已运行的 App 时不支持 Monkey 自带的 Mock、崩溃重启和设备生命周期操作。需要 Mock 请在工作台开启。',
      );
    if (!(deviceId ?? config.device))
      throw new TestError('DEVICE_REQUIRED', '请指定正在运行该 App 的设备 ID。');
  }
  if (!live && profile.runtime === 'flutter' && (config.runtime !== 'strict_mock' || !profile.mockSceneId))
    throw new TestError(
      'ISOLATION_REQUIRED',
      '自启动的 Flutter Monkey 需要 strict_mock 启动项和 Mock Scene。接入已运行的 App 请用 live: true。',
    );
  if (profile.runtime === 'flutter' && !live) {
    if (profile.webLocale || profile.webRotateViewport || profile.webCycleVisibility)
      throw new TestError('WRONG_MONKEY_RUNTIME', '浏览器语言、视口及页面可见性选项仅支持 Chromium。');
    const channels = config.network?.channels ?? [];
    const mode = (source: string) =>
      channels.some((channel) => channel.source === source) ? 'loopback_fixture' : 'disabled';
    // Registered channels already describe the host. An explicit declaration only has to agree with them.
    const coverage = (profile.flutterChannels ??= {
      nativeSdk: mode('native_startup'),
      backgroundIsolate: mode('background_isolate'),
      webView: mode('webview'),
    });
    for (const [name, source] of [
      ['nativeSdk', 'native_startup'],
      ['backgroundIsolate', 'background_isolate'],
      ['webView', 'webview'],
    ] as const) {
      if (coverage[name] !== mode(source))
        throw new TestError(
          'ISOLATION_CHANNEL_MISMATCH',
          'Flutter 隔离声明与启动配置的网络通道不一致：' + name,
        );
    }
  }
  if ((profile.manualLogin || profile.holdAfterRun) && mode !== 'flutter')
    throw new TestError('WRONG_MONKEY_RUNTIME', '人工登录和保留现场仅支持 Flutter 严格隔离会话。');
  if (profile.runtime === 'web') {
    if (profile.flutterDeviceLifecycle || profile.flutterIsolation || profile.flutterChannels || deviceId)
      throw new TestError('WRONG_MONKEY_RUNTIME', '设备和原生隔离选项仅支持 Flutter 模拟器。');
    if (profile.webCycleVisibility && profile.headless)
      throw new TestError('HEADED_REQUIRED', '真实页面可见性切换需要有界面托管 Chromium。');
    const entry = new URL(config.webUrl!);
    if (
      entry.search ||
      entry.hash ||
      !profile.webAssets.includes(entry.pathname) ||
      profile.webAssets.some((value) => value.split('/').some((part) => part === '..' || part === '.'))
    )
      throw new TestError('ISOLATION_REQUIRED', 'Web 需要将无查询参数的本地入口及静态资源登记为 webAssets。');
  }
  if (profile.crashRestarts && mode !== 'web')
    throw new TestError('CRASH_RESTART_UNSUPPORTED', '崩溃后开启新段只支持独立的单 Mock Chromium 任务。');
  if (profile.mode === 'scenario' && !profile.setup && !(profile.manualLogin && profile.verify))
    throw new TestError('MONKEY_SETUP_REQUIRED', '业务探索需要 setup Scene action。');
  const testId = 'monkey-exploration';
  const setup = profile.setup ? [{ action: profile.setup }] : [];
  const test = {
    id: testId,
    name: profile.name,
    sceneId: profile.mockSceneId,
    setup,
    timeoutMs: 300000,
    expect: { noRuntimeErrors: true as const },
  };
  const tests = profile.verify
    ? validateTestDocument({
        version: 3,
        tests: [{ ...test, steps: [{ id: 'verify-start', action: profile.verify }] }],
      })
    : {
        version: 3 as const,
        tests: [{ ...test, steps: [], action: { sceneId: testId, actionId: 'runtime-observation' } }],
      };
  const suiteId = 'monkey-exploration';
  const prepared = {
    ...definition,
    tests,
    config: {
      ...config,
      reportAssertionValues: false,
      reportScreenshots: false,
      webFailureTrace: false,
      webConcurrency: profile.runtime === 'web' ? 1 : undefined,
      isolatedHost: config.isolatedHost && {
        ...config.isolatedHost,
        patches: config.isolatedHost.patches.filter((patch) => !patch.suites),
      },
      suites: [
        {
          id: suiteId,
          betweenCases: 'auto' as const,
          commonScenes: live ? [] : (profile.commonScenes ?? []),
          cases:
            profile.runtime === 'flutter' &&
            profile.mockSceneId &&
            profile.mockDelayMsByScene[profile.mockSceneId]
              ? [{ testId, delayMs: profile.mockDelayMsByScene[profile.mockSceneId], permissions: {} }]
              : [testId],
        },
      ],
    },
  };
  const { cases } = debugSelection(prepared.config, tests, { suite: suiteId });
  const focus = profile.mode === 'planned' ? (profile.planning?.focus ?? []) : [];
  const focusedActions = focus.flatMap(({ entry }) => ('action' in entry ? [entry] : []));
  for (const { entry } of focus) {
    if (('testId' in entry && mode !== 'web') || ('widgetKey' in entry && mode !== 'flutter'))
      throw new TestError('MONKEY_FOCUS_WRONG_RUNTIME', '重点入口标识与 Monkey 平台不匹配。');
  }
  const references = focusedActions
    .flatMap(({ action, start, verify }) => [action, start, verify])
    .filter(Boolean);
  const frozen = await freezeDebugDefinition(prepared, cases, [
    ...new Set(
      [profile.reset?.sceneId, ...references.map((ref) => ref?.sceneId)].filter((id): id is string => !!id),
    ),
  ]);
  const readOnly = new Set([
    profile.verify,
    ...focusedActions.flatMap(({ start, verify }) => [start, verify]),
  ]);
  for (const ref of [profile.setup, profile.verify, profile.reset, ...references]) {
    if (!ref) continue;
    const compiled = compileSceneAction(
      frozen.snapshot,
      ref.sceneId,
      ref.actionId,
      {},
      mode === 'flutter' ? 'flutter' : 'auto',
    );
    if (readOnly.has(ref) && compiled.steps.some((step) => step.tool !== 'wait_for_widget'))
      throw new TestError('MONKEY_VERIFY_NOT_READONLY', '起点验证仅允许 wait_for_widget。');
    if (readOnly.has(ref) && !compiled.steps.some((step) => step.args.state !== 'absent'))
      throw new TestError('MONKEY_VERIFY_REQUIRED', '起点验证至少需要一个实际存在的 UI 标识。');
    if (
      mode === 'flutter' &&
      compiled.steps.some(({ args }) =>
        [args.selector, args.targetSelector].some(
          (value) => value && (value as { source?: string }).source !== 'flutter',
        ),
      )
    )
      throw new TestError('MONKEY_UNSUPPORTED_ACTION', 'Flutter Monkey 仅支持显式 Flutter 选择器。');
    if (mode === 'web' && compiled.steps.some((step) => !validateWebAction(step.tool, step.args)))
      throw new TestError('MONKEY_UNSUPPORTED_ACTION', '指定场景包含 Web 不支持的操作。');
  }
  for (const { action, start } of focusedActions) {
    const { steps } = compileSceneAction(
      frozen.snapshot,
      action.sceneId,
      action.actionId,
      {},
      mode === 'flutter' ? 'flutter' : 'auto',
    );
    const firstInput = steps.findIndex(({ tool }) => tool !== 'wait_for_widget');
    if (firstInput === -1) throw new TestError('MONKEY_FOCUS_NO_ACTION', '重点入口需要至少一个可执行动作。');
    if (!start && !steps.slice(0, firstInput).some(({ args }) => args.state !== 'absent'))
      throw new TestError(
        'MONKEY_FOCUS_START_REQUIRED',
        '重点入口需要起点验证动作或首个输入前的可见控件检查。',
      );
  }
  if (mode === 'web') {
    const scene = frozen.snapshot.scenes.find((item) => item.id === profile.mockSceneId);
    if (
      scene?.httpRules.some(
        (rule) =>
          rule.enabled &&
          (rule.dynamic ||
            rule.redirect ||
            rule.breakpoint ||
            (rule.mock && (rule.mock.status < 200 || (rule.mock.status >= 300 && rule.mock.status < 400)))),
      )
    )
      throw new TestError('MONKEY_UNSUPPORTED_MOCK', 'Web Monkey 需要静态、非跳转的 Scene HTTP Mock。');
  }
  const device = live
    ? (deviceId ?? config.device)
    : mode === 'flutter'
      ? await resolveDebugDevice(deviceId ?? config.device, signal)
      : undefined;
  // Bump this when observable page, action or detector signatures change.
  const contract = createHash('sha256').update(
    json({
      traceContract: 4,
      definition: frozen.configHash,
      profile,
      device,
      ...(live ? { live: config.monkeyLive } : {}),
    }),
  );
  if (mode === 'flutter') {
    for (const path of [
      join(definition.flutterRoot, definition.entry),
      join(definition.flutterRoot, 'pubspec.lock'),
    ]) {
      const info = await lstat(path).catch(() => undefined);
      if (!info?.isFile() || info.size > 8 * 1024 * 1024) continue;
      contract.update(path).update(await readFile(path));
    }
  }
  return { profile, frozen, prepared, suiteId, device, root, seed, contractHash: contract.digest('hex') };
}

function segmentRequest(request: MonkeyRequest, number: number): MonkeyRequest {
  const { mockSceneIds, ...input } = request;
  if (!mockSceneIds) return input;
  const scene = mockSceneIds[number - 1];
  if (!scene) throw new TestError('INVALID_SEGMENT', '没有对应的 Mock 运行段。');
  return { ...input, mockSceneId: scene };
}

async function preparePlan(
  workspace: string,
  request: MonkeyRequest,
  signal?: AbortSignal,
  sourceFingerprint?: string,
) {
  const parsed = monkeyRequest.parse(request);
  if (parsed.mockSceneIds && parsed.crashRestarts)
    throw new TestError('CRASH_RESTART_UNSUPPORTED', '多 Mock 运行不自动重启发生崩溃的运行段。');
  if (parsed.mockSceneId && parsed.mockSceneIds)
    throw new TestError('INVALID_MONKEY_MOCKS', '请使用单个 mockSceneId 或多场景 mockSceneIds。');
  const segments: Awaited<ReturnType<typeof prepare>>[] = [];
  for (let number = 1; number <= (parsed.mockSceneIds?.length ?? 1); number++) {
    signal?.throwIfAborted();
    segments.push(await prepare(workspace, segmentRequest(parsed, number), signal, sourceFingerprint));
  }
  if (segments.length > 1 && segments.some(({ profile }) => profile.manualLogin || profile.holdAfterRun))
    throw new TestError('HANDOFF_SINGLE_SESSION', '人工接续只支持单个 Mock，不自动重复登录。');
  if (segments.length > 1 && segments.some(({ profile }) => profile.crashRestarts))
    throw new TestError('CRASH_RESTART_UNSUPPORTED', '多 Mock 运行不自动重启发生崩溃的运行段。');
  if (
    segments.some(
      ({ device, profile }) =>
        device !== segments[0].device || profile.runtime !== segments[0].profile.runtime,
    )
  )
    throw new TestError('EDIT_CONFLICT', '多 Mock 运行段必须使用同一平台和设备。');
  const contractHash =
    segments.length === 1
      ? segments[0].contractHash
      : createHash('sha256')
          .update(json(segments.map(({ contractHash }) => contractHash)))
          .digest('hex');
  return { segments, contractHash };
}

function planConfirmationHash(contractHash: string, seed?: number) {
  // Replay compares the configuration independently of the seed saved with its trace.
  return seed === undefined
    ? contractHash
    : createHash('sha256')
        .update(json([contractHash, seed]))
        .digest('hex');
}

function deferredTargetCount(profile: MonkeyConfig) {
  return profile.runtime === 'flutter'
    ? (profile.deferTargets?.widgetKeys?.length ?? 0)
    : (profile.deferTargets?.testIds?.length ?? 0);
}

function submittedBudget(
  profile: Parameters<typeof explorationBudget>[0],
  actions: readonly string[],
  targets = 0,
) {
  const lifecycleActions = actions.filter(
    (tool) => tool === 'cycle_background' || tool === 'cycle_page_visibility',
  );
  return explorationBudget(profile, targets + lifecycleActions.length);
}

export async function preflightMonkey(
  workspace: string,
  request: MonkeyRequest,
  signal?: AbortSignal,
  resources = join(__dirname, '..', 'resources'),
  quick?: { sourceFingerprint: string; simulatorNeedsBoot?: string },
) {
  const { segments, contractHash } = await preparePlan(workspace, request, signal, quick?.sourceFingerprint);
  const { profile, device, prepared, seed } = segments[0];
  let environment;
  if (profile.live) {
    environment = {
      attach: 'running_app' as const,
      deviceId: device,
      limits: prepared.config.monkeyLive ?? null,
    };
  } else if (device) {
    environment =
      quick?.simulatorNeedsBoot === device
        ? { platform: 'ios', deviceId: device, simulatorNeedsBoot: true }
        : await inspectMonkeyDevice(prepared, device, profile.flutterDeviceLifecycle, signal);
  } else if (profile.runtime === 'web') {
    const dependencies = await new BrowserDependencies(
      join(batchBrowserStorage(), 'browser-runtime'),
      join(resources, 'browser'),
    ).status();
    signal?.throwIfAborted();
    environment = {
      browser: 'chromium' as const,
      prepared: dependencies.prepared,
      ...(dependencies.prepared ? {} : { preparationRequired: true as const }),
      browserVersion: dependencies.version,
      browserSource: dependencies.source,
      headless: profile.headless,
      localServer: prepared.webProfile ? ('configured_launch' as const) : ('existing_required' as const),
    };
  }
  const actions = actionsFor(profile, device);
  const strategy = {
    mode: profile.mode,
    budget: submittedBudget(profile, actions, deferredTargetCount(profile)),
    focus: profile.planning?.focus ?? [],
  };
  return {
    profile,
    ...(segments.length > 1 ? { profiles: segments.map(({ profile }) => profile) } : {}),
    definitionHash: planConfirmationHash(contractHash, seed),
    device,
    environment,
    actions,
    strategy,
    review: explorationReview(profile, strategy.budget, segments.length),
    isolation: 'verification_required_at_startup',
  };
}

function openMonkeyReport(path: string) {
  const opener =
    process.platform === 'darwin'
      ? ['open', path]
      : process.platform === 'win32'
        ? ['explorer.exe', path]
        : ['xdg-open', path];
  execFile(opener[0], opener.slice(1), { timeout: 10000, windowsHide: true }, () => {});
}

type Job = {
  request: MonkeyRequest;
  sourceRunId?: string;
  issueId?: string;
  minimize?: boolean;
  expectedHash: string;
  sourceHash?: string;
  sourceFingerprint?: string;
  openReport?: boolean;
  bootSimulator?: string;
};
interface StartOptions {
  workspace: string;
  node: string;
  entry: string;
  /** Address of the running App for a live session. It contains a token and is never part of the request. */
  vmUri?: string;
  confirmedPlanHash?: string;
}
export async function startMonkey(
  host: StartOptions,
  request: MonkeyRequest,
  signal?: AbortSignal,
  replay?: {
    sourceRunId: string;
    issueId: string;
    minimize?: boolean;
  },
  quick?: { expectedHash: string; sourceFingerprint: string; openReport: boolean; bootSimulator?: string },
) {
  let original: MonkeyState | undefined;
  let sourceFingerprint = quick?.sourceFingerprint;
  let verifiedWork: Awaited<ReturnType<typeof prepare>> | undefined;
  if (replay) {
    const source = await taskPath(host.workspace, replay.sourceRunId);
    original = await stateOf(source);
    issueIdSchema.parse(replay.issueId);
    if (pending(original.status) || original.cleanup !== 'confirmed' || original.status === 'uncertain')
      throw new TestError('REPLAY_UNCONFIRMED_SOURCE', '原任务尚未完成或清理未确认。');
    const finding = (await issuesOf(source)).find(({ id }) => id === replay.issueId);
    if (!finding) throw new TestError('MONKEY_ISSUE_NOT_FOUND', '原任务中没有指定异常。');
    if (finding.severity === 'uncertain')
      throw new TestError('REPLAY_UNCONFIRMED_SOURCE', '未确认操作不可重放。');
    if (replay.minimize && !(await bestPath(source, replay.issueId)))
      throw new TestError('MONKEY_REPLAY_REQUIRED', '先确认原异常可以复现。');
    const { request: input, sourceFingerprint: fingerprint } = await file<Job>(join(source, 'job.json'));
    if (original.live)
      throw new TestError(
        'LIVE_REPLAY_UNSUPPORTED',
        '接入模式无法把 App 恢复到原起点，暂不支持自动复现。请用 Mock 场景重建后再复现。',
      );
    sourceFingerprint = fingerprint;
    const sourcePlan = await preparePlan(host.workspace, input, signal, sourceFingerprint);
    if (original.configHash !== sourcePlan.contractHash)
      throw new TestError('EDIT_CONFLICT', '项目测试或 Scene 快照已改变，无法验证原始环境。');
    request = segmentRequest(input, finding.segment ?? 1);
    verifiedWork = sourcePlan.segments[input.mockSceneIds ? (finding.segment ?? 1) - 1 : 0];
    if (verifiedWork.profile.start && !original.startObservations?.[finding.segment ?? 1])
      throw new TestError('REPLAY_UNCONFIRMED_SOURCE', '原任务没有已验证的起点。');
  }
  const { segments, contractHash } = verifiedWork
    ? { segments: [verifiedWork], contractHash: verifiedWork.contractHash }
    : await preparePlan(host.workspace, request, signal, sourceFingerprint);
  const { profile, device, seed } = segments[0];
  const definitionHash = planConfirmationHash(contractHash, seed);
  if (
    (quick && definitionHash !== quick.expectedHash) ||
    (host.confirmedPlanHash !== undefined && definitionHash !== host.confirmedPlanHash)
  )
    throw new TestError('EDIT_CONFLICT', '本次参数或项目配置与预检不同，请重新检查计划。');
  let vmUri = '';
  if (profile.live) {
    if (!host.vmUri)
      throw new TestError('VM_REQUIRED', '请先在 IDE 连接正在运行的 Debug App，或提供它的 VM 地址。');
    try {
      vmUri = normalizeVmUrl(host.vmUri);
    } catch {
      throw new TestError('VM_REQUIRED', 'VM 地址无效，请使用 Flutter 启动时输出的 Dart VM Service 地址。');
    }
  }
  if (device && (await activeMonkeySessions(host.workspace)).some((session) => session.deviceId === device))
    throw new TestError(
      'MONKEY_SESSION_WAITING',
      '这台设备已有待人工接续的任务，请在会话中选择原 runId，不要重复启动。',
    );
  signal?.throwIfAborted();
  const runId = randomUUID();
  const dir = join(await reportRoot(host.workspace, true), runId);
  await mkdir(dir, { mode: 0o700 });
  const startedAt = Date.now();
  const state: MonkeyState = {
    version: 1,
    runId,
    runtime: profile.runtime,
    mode: profile.mode,
    status: 'queued',
    startedAt,
    heartbeat: startedAt,
    seed: seed ?? original?.seed ?? randomBytes(4).readUInt32LE(),
    steps: 0,
    states: 0,
    edges: 0,
    discovered: 0,
    exercised: 0,
    issues: 0,
    omittedIssues: 0,
    recoveries: 0,
    truncated: false,
    cleanup: 'pending',
    configHash: contractHash,
    plan: {
      actions: actionsFor(profile, device),
      device,
      profileId: profile.id,
      mockSceneId: request.mockSceneIds ? undefined : profile.mockSceneId,
      mockSceneIds: request.mockSceneIds,
      limits: profile.limits,
      effective: {
        live: profile.live,
        manualLogin: profile.manualLogin,
        holdAfterRun: profile.holdAfterRun,
        strategy: profile.strategy,
        planning: profile.planning,
        deferredTargetCount: deferredTargetCount(profile),
        detectors: profile.detectors,
        evidence: { ...profile.evidence, trace: true },
        setup: profile.setup,
        verify: profile.verify,
        start: profile.start,
        reset: profile.reset,
        maxInputLength: profile.maxInputLength,
        ignoredTargetCount:
          profile.runtime === 'flutter'
            ? profile.ignoreTargets?.widgetKeys?.length
            : profile.ignoreTargets?.testIds?.length,
        runnerTimeoutSeconds: profile.runnerTimeoutSeconds ?? defaultRunnerTimeoutSeconds,
        syntheticInputCount: profile.syntheticInputs.length,
        expectedPollingCount: profile.expectedPolling.length,
        mockDelayMsByScene: profile.mockDelayMsByScene,
        ...(profile.runtime === 'flutter'
          ? {
              flutterChannels: profile.flutterChannels,
              flutterDeviceLifecycle: profile.flutterDeviceLifecycle,
            }
          : {
              webViewport: segments[0].prepared.config.webViewport,
              webLocale: profile.webLocale,
              webCycleVisibility: profile.webCycleVisibility,
              headless: profile.headless,
            }),
      },
    },
    sourceRunId: replay?.sourceRunId,
    issueId: replay?.issueId,
    ...(profile.live
      ? {
          live: {
            blockedRequests: 0,
            excludedControls: 0,
            allowedHosts: segments[0].prepared.config.monkeyLive?.allowedHosts,
            denyActions: segments[0].prepared.config.monkeyLive?.denyActions,
          },
        }
      : {}),
  };
  if (profile.live) await writeFile(join(dir, 'endpoint'), vmUri, { flag: 'wx', mode: 0o600 });
  await save(
    join(dir, 'job.json'),
    json({
      request: { ...request, deviceId: device, seed: state.seed },
      expectedHash: contractHash,
      sourceHash: original?.configHash,
      sourceFingerprint,
      openReport: quick?.openReport,
      bootSimulator: quick?.bootSimulator,
      ...replay,
    } satisfies Job),
  );
  await save(join(dir, attachedEntry), json(state));
  try {
    await launchDebugProcess(host, ['monkey', 'worker', '--run-id', runId]);
  } catch {
    await unlink(join(dir, 'endpoint')).catch(() => {});
    state.status = 'failed';
    state.reason = 'RUNNER_START_FAILED';
    state.cleanup = 'confirmed';
    state.finishedAt = Date.now();
    await writeMonkeyReport(dir, state, []);
    state.report = 'report.html';
    await save(join(dir, attachedEntry), json(state));
    if (!quick) throw new TestError('RUNNER_START_FAILED', '独立 Monkey 进程未启动。');
    if (quick.openReport) openMonkeyReport(join(dir, state.report));
    return { runId, status: state.status, seed: state.seed, report: join(dir, state.report) };
  }
  return {
    runId,
    status: state.status,
    seed: state.seed,
    ...(profile.manualLogin || profile.holdAfterRun
      ? { deviceId: device, manualLogin: profile.manualLogin, holdAfterRun: profile.holdAfterRun }
      : {}),
  };
}

interface VerifiedPath {
  runId: string;
  issueId: string;
  steps: Trace[];
}
async function bestPath(source: string, issueId: string) {
  const verified = await file<VerifiedPath>(
    join(source, 'verified-' + issueIdSchema.parse(issueId) + '.json'),
    40 * 1024 * 1024,
  ).catch(() => undefined);
  if (!verified || verified.issueId !== issueId || !runIdSchema.safeParse(verified.runId).success) return;
  const attempt = join(dirname(source), verified.runId);
  if (!(await lstat(attempt).catch(() => undefined))?.isDirectory()) return;
  const receipt = await stateOf(attempt).catch(() => undefined);
  if (
    !receipt ||
    receipt.sourceRunId !== basename(source) ||
    receipt.issueId !== issueId ||
    receipt.status !== 'completed' ||
    receipt.cleanup !== 'confirmed' ||
    receipt.replay !== 'reproduced' ||
    !receipt.replayAttempt ||
    receipt.shortestVerifiedSteps !== verified.steps?.length
  )
    return;
  const steps = await confirmedTrace(attempt, replayFile(receipt.replayAttempt), receipt.steps);
  if (json(steps) === json(verified.steps)) return verified;
}
const segmentTrace = (number?: number) =>
  number && number > 1 ? 'trace-segment-' + number + '.jsonl' : journal;
function replayFile(attempt: number, network = false) {
  if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > 30)
    throw new TestError('INVALID_ATTEMPT', '复现尝试编号无效。');
  return (network ? 'replay-network-' : 'replay-') + attempt + '.jsonl';
}
const segmentNetwork = (number?: number) =>
  number && number > 1 ? 'network-segment-' + number + '.jsonl' : 'network.jsonl';

function uncoveredActions(node: GraphNode) {
  return Object.keys(node.discovered ?? {}).filter((id) => !node.executed?.[id]);
}

function graphEvidence(graph: Graph, findings: Issue[]) {
  const byState = new Map<string, string[]>();
  for (const issue of findings) {
    const related = new Set([
      issue.state,
      issue.lastOccurrence?.state,
      ...(issue.pathSamples?.map((row) => row.state) ?? []),
    ]);
    for (const state of related) {
      if (!state) continue;
      const key = issue.segment ? issue.segment + ':' + state : state;
      const ids = byState.get(key) ?? [];
      ids.push(issue.id);
      byState.set(key, ids);
    }
  }
  return {
    nodes: [...graph.nodes.values()].map((node) => ({
      ...node,
      uncoveredActions: uncoveredActions(node),
      ...(byState.has(node.id) ? { issues: byState.get(node.id) } : {}),
    })),
    edges: [...graph.edges.values()],
    truncated: graph.truncated,
  };
}

// A step is durable only after its matching dispatch and terminal receipt.
// Never deduplicate a damaged journal by taking the last row for each step.
async function confirmedTrace(source: string, name: string, last: number, segment?: number) {
  const invalid = () => new TestError('MONKEY_TRACE_UNCONFIRMED', '操作轨迹不完整或存在未确认派发。');
  if (!Number.isSafeInteger(last) || last < 0 || last > 100000) throw invalid();
  const executed: Trace[] = [];
  if (!last) return executed;
  const path = join(source, name);
  if (!(await lstat(path).catch(() => undefined))?.isFile()) throw invalid();
  const input = createReadStream(path);
  const reader = createInterface({ input, crlfDelay: Infinity });
  let dispatch: Trace | undefined;
  let step = 1;
  try {
    for await (const line of reader) {
      const entry = JSON.parse(line) as Trace;
      if (entry.step !== step || entry.segment !== segment || !entry.action) throw invalid();
      if (!dispatch) {
        if (entry.status !== 'dispatched') throw invalid();
        dispatch = entry;
        continue;
      }
      if (
        (entry.status !== 'executed' && entry.status !== 'skipped') ||
        dispatch.before !== entry.before ||
        dispatch.at !== entry.at ||
        json(dispatch.action) !== json(entry.action)
      )
        throw invalid();
      if (entry.status === 'executed') {
        if (entry.action.reproducible === false || entry.reproducible === false)
          throw new TestError(
            'MONKEY_TRACE_NOT_REPRODUCIBLE',
            '异常路径包含本轮无法可靠复现的重点入口或外跳动作。',
          );
        executed.push(entry);
      }
      if (step === last) return executed;
      step++;
      dispatch = undefined;
    }
    throw invalid();
  } finally {
    reader.close();
    input.destroy();
  }
}

function uncertainReceipt(batch?: DebugBatchReport) {
  return (
    batch?.status === 'uncertain' ||
    batch?.cases.some(
      ({ status, run }) =>
        status === 'uncertain' || run?.status === 'uncertain' || run?.failure?.uncertain === true,
    )
  );
}

export async function runMonkeyWorker(
  workspace: string,
  runId: string,
  resources: string,
  outer: AbortSignal,
) {
  const dir = await taskPath(workspace, runId);
  const job = await file<Job>(join(dir, 'job.json'));
  const state = await stateOf(dir);
  if (state.status !== 'queued') throw new TestError('RUN_ALREADY_STARTED', '任务已派发。');
  await writeFile(join(dir, 'owner'), String(process.pid), { flag: 'wx', mode: 0o600 });
  // The VM address carries an access token. Keep it only in this process.
  const vmUri = await readFile(join(dir, 'endpoint'), 'utf8').catch(() => undefined);
  await unlink(join(dir, 'endpoint')).catch(() => {});
  let graph: Graph | undefined,
    issues: Issue[] = [],
    batch: DebugBatchReport | undefined;
  let attemptCount = 0;
  const runAttempts: { id: string; steps: number; status: string; replay?: MonkeyState['replay'] }[] = [];
  const cleanupUnknown = () => batch?.cleanup === 'unconfirmed' || !!(batch?.coldStarts && !batch.cleanup);
  let verified: { source: string; path: VerifiedPath } | undefined;
  let pendingMutation = false;
  let attemptActive = false;
  const segmentBatches: DebugBatchReport[] = [];
  const cancel = new AbortController();
  const deadline = new AbortController();
  const timer = setTimeout(
    () => deadline.abort(new TestError('MONKEY_RUNNER_TIMEOUT', '达到 Monkey 运行器保护上限。')),
    (state.plan?.effective?.runnerTimeoutSeconds ?? defaultRunnerTimeoutSeconds) * 1000,
  );
  timer.unref();
  const signal = AbortSignal.any([outer, cancel.signal, deadline.signal]);
  const runnerTimedOut = () => deadline.signal.aborted && signal.reason === deadline.signal.reason;
  const statePath = join(dir, attachedEntry);
  let writes = Promise.resolve();
  const persist = () => {
    state.heartbeat = Date.now();
    const data = json(state);
    const next = writes.then(() => save(statePath, data));
    writes = next.catch(() => {});
    return next;
  };
  const control = async () => {
    try {
      if (
        await lstat(join(dir, 'cancel')).catch((error) => {
          if (error.code !== 'ENOENT') throw error;
        })
      )
        return 'cancel' as const;
      const command = await readFile(join(dir, 'control'), 'utf8').catch((error) => {
        if (error.code !== 'ENOENT') throw error;
        return 'run';
      });
      if (command === 'run' || command === 'pause') return command;
    } catch {
      /* A corrupt or unreadable command must not resume a paused job. */
    }
    throw new TestError('MONKEY_CONTROL_UNAVAILABLE', '无法确认任务控制状态。');
  };
  // A pause can arrive after the last explorer checkpoint but before the next
  // Mock segment or minimization trial. Setup is itself allowed to mutate UI.
  const waitForLaunch = async (limit: AbortSignal) => {
    const pausedAt = performance.now();
    let command = await control();
    while (command === 'pause') {
      if (state.status !== 'paused') {
        state.status = 'paused';
        await persist();
      }
      if (performance.now() - pausedAt > 1800000) throw new TestError('PAUSE_EXPIRED', '暂停时间超过上限。');
      await delay(250, undefined, { signal: limit });
      command = await control();
    }
    if (command === 'cancel') throw new TestError('CANCELLED', '用户停止 Monkey 探索。');
    limit.throwIfAborted();
  };
  let polling: Promise<void> | undefined;
  let exploring = false;
  let monitorFailed = false;
  const tick = setInterval(() => {
    if (polling || statuses.has(state.status)) return;
    polling = (async () => {
      if ((await control()) === 'cancel' && !cancel.signal.aborted && !exploring && pending(state.status)) {
        state.status = 'stopping';
        cancel.abort(new TestError('CANCELLED', '用户停止 Monkey 探索。'));
      }
      await persist();
    })()
      .catch((error) => {
        monitorFailed = true;
        cancel.abort(error);
      })
      .finally(() => {
        polling = undefined;
      });
  }, 1000);

  const appLock = new DeviceLease(join(homedir(), '.flutter-pilot', 'test-app-leases'));
  try {
    state.status = 'preparing';
    await persist();
    const plan = await preparePlan(workspace, job.request, signal, job.sourceFingerprint);
    if (
      plan.contractHash !== job.expectedHash ||
      state.configHash !== job.expectedHash ||
      state.sourceRunId !== job.sourceRunId ||
      state.issueId !== job.issueId ||
      state.plan?.effective?.runnerTimeoutSeconds !==
        (plan.segments[0].profile.runnerTimeoutSeconds ?? defaultRunnerTimeoutSeconds)
    )
      throw new TestError('EDIT_CONFLICT', '派发后项目测试或 Scene 快照已改变。');
    const { profile, root } = plan.segments[0];
    const grouped = plan.segments.length > 1 || (!job.sourceRunId && profile.crashRestarts > 0);
    const consolidated = new Graph();
    const segmentIssues: Issue[] = [];
    let finishedSteps = 0,
      finishedElapsed = 0,
      finishedRecoveries = 0,
      finishedRecoveryAttempts = 0,
      finishedBlocked = 0,
      finishedOmitted = 0,
      finishedRepeated = 0;
    let finishedTrends: NonNullable<MonkeyState['trends']> = [];
    let segment: number | undefined;
    if ((await control()) === 'cancel') throw new TestError('CANCELLED', '用户停止 Monkey 探索。');
    signal.throwIfAborted();
    if (profile.runtime === 'web') await appLock.acquire(root);
    else if (!profile.live) {
      const { prepared, device } = plan.segments[0];
      if (job.bootSimulator) {
        if (job.bootSimulator !== device || process.platform !== 'darwin')
          throw new TestError('EDIT_CONFLICT', '待启动的模拟器与任务设备不一致。');
        try {
          await prepareTestSimulator(device, signal);
        } catch {
          signal.throwIfAborted();
          throw new TestError('TEST_SIMULATOR_REQUIRED', '无法启动项目选中的专用 iOS 模拟器。');
        }
      }
      await inspectMonkeyDevice(prepared, device!, profile.flutterDeviceLifecycle, signal);
    }
    const attempts = join(dir, 'attempts');
    await mkdir(attempts, { mode: 0o700 });
    const attempt = async (
      work: (typeof plan.segments)[number],
      recipe?: { steps: Trace[]; issue: string; strict: boolean; kind?: string; start?: string },
      limit = signal,
      restart?: { limits: MonkeyConfig['limits']; seed: number },
    ) => {
      const { profile, prepared, suiteId, device, frozen } = work;
      let replay: MonkeyState['replay'];
      if (!grouped) await waitForLaunch(limit);
      limit.throwIfAborted();
      issues = [];
      graph = undefined;
      batch = undefined;
      if (recipe) {
        state.replayAttempt = attemptCount + 1;
        state.replay = undefined;
        state.status = 'preparing';
        state.steps = state.states = state.edges = state.issues = state.discovered = state.exercised = 0;
        state.timeline = [];
        state.currentState = undefined;
        state.explorationPlan = undefined;
        await persist();
      }
      const attemptId = randomUUID();
      attemptCount++;
      const networkFile = recipe ? replayFile(attemptCount, true) : segmentNetwork(segment);
      let retained = 0;
      attemptActive = true;
      const monkey: MonkeyRuntime = {
        config: profile,
        expectedHash: frozen.configHash,
        startupErrors: (errors) => {
          for (const diagnostic of errors) {
            const id = createHash('sha256')
              .update(json([segment, 'startup', diagnostic.fingerprint]))
              .digest('hex')
              .slice(0, 24);
            const found = issues.find((item) => item.id === id);
            if (found) found.count++;
            else
              issues.push({
                ...diagnostic,
                id,
                segment,
                state: 'startup',
                count: 1,
                firstStep: 0,
                lastStep: 0,
              });
          }
        },
        handoff: async (phase, until, check, platform) => {
          if (!device) throw new TestError('HANDOFF_UNAVAILABLE', '没有绑定测试设备。');
          await check();
          const since = Date.now();
          state.handoff = {
            phase,
            deviceId: device,
            platform: platform ?? (device.startsWith('emulator-') ? 'android' : 'ios'),
            since,
          };
          state.status = phase === 'login' ? 'waiting_login' : 'waiting_release';
          const marker = join(dir, '..', 'handoff-' + state.runId);
          try {
            await persist();
            await save(marker, '');
            const file = join(dir, phase + '-confirmed');
            let nextCheck = performance.now() + 2000;
            while (true) {
              until.throwIfAborted();
              if ((await control()) === 'cancel') throw new TestError('CANCELLED', '用户停止人工接续。');
              if (Date.now() - since >= 1800000) throw new TestError('HANDOFF_TIMEOUT', '等待人工确认超时。');
              const receipt = await readFile(file, 'utf8').catch((error) => {
                if (error.code !== 'ENOENT') throw error;
                return undefined;
              });
              if (receipt === json(state.handoff)) break;
              if (performance.now() >= nextCheck) {
                await check();
                nextCheck = performance.now() + 2000;
              }
              await delay(300, undefined, { signal: until });
            }
            await check();
            until.throwIfAborted();
            if (phase === 'login') state.loginConfirmedAt = Date.now();
            else state.releasedAt = Date.now();
          } finally {
            await unlink(marker).catch(() => {});
            delete state.handoff;
            state.status = 'preparing';
            await persist();
          }
        },
        run: async (adapter, _snapshot, _, until) => {
          exploring = true;
          try {
            replay = await explore(
              adapter,
              recipe
                ? { ...profile, limits: { durationSeconds: 14400 } }
                : restart
                  ? { ...profile, limits: restart.limits }
                  : profile,
              restart?.seed ?? state.seed,
              {
                start: profile.start
                  ? {
                      expected: recipe?.start,
                      verified: async (receipt) => {
                        state.startObservations = { ...state.startObservations, [segment ?? 1]: receipt };
                        await persist();
                      },
                    }
                  : undefined,
                trace: async (entry) => {
                  await appendFile(
                    join(dir, recipe ? replayFile(attemptCount) : segmentTrace(segment)),
                    json(segment ? { ...entry, segment } : entry) + '\n',
                    { mode: 0o600 },
                  );
                  pendingMutation = entry.status === 'dispatched' || entry.status === 'uncertain';
                },
                network: async (step, receipts, omitted) => {
                  const toWrite = receipts.slice(0, Math.max(0, 20000 - (state.networkReceipts ?? 0)));
                  retained += toWrite.length;
                  if (segment && state.segments) state.segments[segment - 1].networkReceipts = retained;
                  state.networkReceipts = (state.networkReceipts ?? 0) + toWrite.length;
                  state.omittedNetworkReceipts =
                    (state.omittedNetworkReceipts ?? 0) + omitted + receipts.length - toWrite.length;
                  if (toWrite.length)
                    await appendFile(
                      join(dir, networkFile),
                      toWrite.map((row) => json({ step, ...row }) + '\n').join(''),
                      { mode: 0o600 },
                    );
                },
                control,
                checkpoint: async (next, findings, steps, recoveries, paused, omitted, progress) => {
                  graph = next;
                  issues = findings;
                  if (segment) {
                    const number = segment;
                    // Preserve the detector signature for Replay while making issue URLs unique per segment.
                    issues = findings.map((finding) => ({
                      ...finding,
                      id: createHash('sha256')
                        .update(json([number, finding.id]))
                        .digest('hex')
                        .slice(0, 24),
                      signature: finding.id,
                      segment: number,
                      firstStep: finding.firstStep,
                      lastStep: finding.lastStep,
                    }));
                  }
                  state.status = until.aborted
                    ? 'stopping'
                    : paused
                      ? 'paused'
                      : profile.start && !state.startObservations?.[segment ?? 1]
                        ? 'preparing'
                        : 'running';
                  state.steps = finishedSteps + steps;
                  state.recoveries = finishedRecoveries + recoveries;
                  state.recoveryAttempts = finishedRecoveryAttempts + progress.recoveryAttempts;
                  state.blockedCount = finishedBlocked + progress.blockedCount;
                  state.states = consolidated.nodes.size + next.nodes.size;
                  state.edges = consolidated.edges.size + next.edges.size;
                  state.elements = consolidated.elements.size;
                  for (const identity of next.elements)
                    if (!consolidated.elements.has(identity)) state.elements++;
                  state.discovered = state.exercised = 0;
                  for (const node of [...consolidated.nodes.values(), ...next.nodes.values()]) {
                    state.discovered += Object.keys(node.discovered).length;
                    state.exercised += Object.keys(node.executed).length;
                  }
                  const omittedByGroup = Math.max(0, segmentIssues.length + issues.length - 200);
                  if (omittedByGroup) issues = issues.slice(0, issues.length - omittedByGroup);
                  state.issues = segmentIssues.length + issues.length;
                  state.omittedIssues = finishedOmitted + omitted + omittedByGroup;
                  state.truncated = consolidated.truncated || next.truncated;
                  const initialRequests = finishedTrends.at(-1)?.requests ?? 0;
                  const trends = finishedTrends.concat(
                    progress.trends.map((sample) => ({
                      ...sample,
                      elapsedMs: finishedElapsed + sample.elapsedMs,
                      states: consolidated.nodes.size + sample.states,
                      requests: sample.requests === undefined ? undefined : initialRequests + sample.requests,
                    })),
                  );
                  Object.assign(state, {
                    remainingMs: progress.remainingMs,
                    remainingSteps: progress.remainingSteps,
                    currentState: progress.currentState,
                    timeline: progress.timeline,
                    elapsedMs: finishedElapsed + progress.elapsedMs,
                    repeated: finishedRepeated + progress.repeated,
                    explorationPlan: progress.explorationPlan,
                    trends: trends.length > 180 ? [trends[0], ...trends.slice(-179)] : trends,
                    ...(segment
                      ? { timeline: progress.timeline.map((entry) => ({ ...entry, segment })) }
                      : {}),
                  });
                  await save(
                    join(dir, 'preview-graph.json'),
                    json({
                      nodes: [...next.nodes.values()].slice(0, 100),
                      edges: [...next.edges.values()].slice(0, 100),
                      truncated:
                        next.truncated ||
                        next.nodes.size > 100 ||
                        next.edges.size > 100 ||
                        consolidated.nodes.size > 0,
                    }),
                  );
                  await save(
                    join(dir, 'live-issues.json'),
                    json(
                      [...segmentIssues, ...issues].map(
                        ({ timeline: _timeline, screenshot: _image, ...finding }) => finding,
                      ),
                    ),
                  );
                  await persist();
                },
              },
              until,
              recipe,
            );
          } finally {
            exploring = false;
          }
        },
      };
      batch = profile.live
        ? await runLiveSession({
            id: attemptId,
            vmUri: vmUri ?? '',
            device: device!,
            policy: prepared.config.monkeyLive,
            directory: join(attempts, attemptId),
            snapshot: frozen.snapshot,
            resources,
            configHash: frozen.configHash,
            signal: limit,
            monkey,
            blocked: (count) => {
              state.live!.blockedRequests = count;
            },
            excluded: (count) => {
              state.live!.excludedControls = Math.max(state.live!.excludedControls, count);
            },
          })
        : await runDebugSuite({
            workspace,
            definition: prepared,
            suite: suiteId,
            batchId: attemptId,
            reportDir: attempts,
            resources,
            device,
            signal: limit,
            monkey,
          });
      attemptActive = false;
      runAttempts.push({ id: batch.id, steps: state.steps, status: batch.status, replay });
      for (const issue of issues)
        if (issue.screenshot) issue.screenshot = 'attempts/' + attemptId + '/' + issue.screenshot;
      return replay;
    };
    if (job.sourceRunId && job.issueId) {
      const source = await taskPath(workspace, job.sourceRunId);
      const original = await stateOf(source);
      const issue = (await issuesOf(source)).find((item) => item.id === job.issueId);
      if (
        !issue ||
        original.configHash !== job.sourceHash ||
        pending(original.status) ||
        original.status === 'uncertain' ||
        original.cleanup !== 'confirmed' ||
        issue.severity === 'uncertain'
      )
        throw new TestError('REPLAY_UNCONFIRMED_SOURCE', '原异常或任务环境无法确认。');
      const start = original.startObservations?.[issue.segment ?? 1]?.fingerprint;
      if (profile.start && !start)
        throw new TestError('REPLAY_UNCONFIRMED_SOURCE', '原任务没有已验证的起点。');
      const known = job.minimize ? await bestPath(source, issue.id) : undefined;
      if (job.minimize && !known) throw new TestError('MONKEY_REPLAY_REQUIRED', '先确认原异常可以复现。');
      const sourceTrace = original.replayAttempt
        ? replayFile(original.replayAttempt)
        : segmentTrace(issue.segment);
      let path = known?.steps ?? (await confirmedTrace(source, sourceTrace, issue.firstStep, issue.segment));
      const signature = issue.signature ?? issue.id;
      const budget = job.minimize ? AbortSignal.any([signal, AbortSignal.timeout(15 * 60000)]) : signal;
      const cleanAttempt = () =>
        batch?.status === 'passed' && !uncertainReceipt(batch) && !cleanupUnknown() && !pendingMutation;
      const replayPath = async (steps: Trace[], strict: boolean) => {
        state.replay = await attempt(
          plan.segments[0],
          { steps, issue: signature, strict, kind: issue.kind, start },
          budget,
        );
        if (!cleanAttempt()) {
          state.replay = undefined;
          return false;
        }
        if (state.replay !== 'reproduced') return false;
        // Save the sequence that actually executed, including freshly resolved
        // selectors and preconditions, not the proposed subsequence.
        path = await confirmedTrace(dir, replayFile(attemptCount), state.steps);
        return true;
      };
      const reproduced = await replayPath(path, true);
      let bestEvidence = { batch, issues, graph, progress: { ...state } };
      if (job.minimize && reproduced) {
        let chunk = Math.ceil(path.length / 2);
        reduce: while (chunk >= 1 && attemptCount < 30 && !budget.aborted) {
          let reduced = false;
          for (let offset = 0; offset < path.length && attemptCount < 30; offset += chunk) {
            if (budget.aborted || (await control()) === 'cancel') break reduce;
            const candidate = [...path.slice(0, offset), ...path.slice(offset + chunk)];
            if (await replayPath(candidate, false)) {
              bestEvidence = { batch, issues, graph, progress: { ...state } };
              reduced = true;
              break;
            }
            // A path mismatch is a valid negative trial. A failed batch, lost
            // receipt or unknown cleanup is not: never dispatch another trial.
            if (!cleanAttempt()) break reduce;
          }
          if (!reduced) chunk = Math.floor(chunk / 2);
        }
      }
      const budgetExpiredCleanly =
        !signal.aborted &&
        budget.aborted &&
        batch?.status === 'cancelled' &&
        !pendingMutation &&
        !uncertainReceipt(batch) &&
        !cleanupUnknown();
      if (
        reproduced &&
        (cleanAttempt() || budgetExpiredCleanly) &&
        !signal.aborted &&
        (await control()) !== 'cancel'
      ) {
        ({ batch, issues, graph } = bestEvidence);
        const { networkReceipts, omittedNetworkReceipts } = state;
        Object.assign(state, bestEvidence.progress, {
          networkReceipts,
          omittedNetworkReceipts,
          shortestVerifiedSteps: path.length,
        });
        verified = { source, path: { runId, issueId: issue.id, steps: path } };
      }
    } else if (!grouped) {
      await attempt(plan.segments[0]);
    } else {
      const queue: {
        input: (typeof plan.segments)[number];
        restart?: { limits: MonkeyConfig['limits']; seed: number };
      }[] = plan.segments.map((input) => ({ input }));
      state.segments = queue.map(({ input: { profile } }, i) => ({
        number: i + 1,
        mockSceneId: profile.mockSceneId,
        steps: 0,
        status: 'queued',
      }));
      await persist();
      for (const [i, { input, restart }] of queue.entries()) {
        await waitForLaunch(signal);
        const row = state.segments[i];
        state.segment = segment = row.number;
        state.status = 'preparing';
        state.currentState = undefined;
        state.explorationPlan = undefined;
        state.timeline = [];
        state.remainingMs = undefined;
        state.remainingSteps = undefined;
        row.status = 'preparing';
        issues = [];
        graph = undefined;
        batch = undefined;
        await persist();
        try {
          await attempt(input, undefined, signal, restart);
          const receipt = batch as DebugBatchReport | undefined;
          row.status =
            pendingMutation || uncertainReceipt(receipt) || cleanupUnknown()
              ? 'uncertain'
              : (receipt?.status ?? 'error');
          row.cleanup = receipt?.cleanup;
          row.report = receipt ? 'attempts/' + receipt.id + '/report.html' : undefined;
          row.steps = state.steps - finishedSteps;
          row.explorationPlan = state.explorationPlan;
          if (receipt) segmentBatches.push(receipt);
        } catch (error) {
          row.steps = state.steps - finishedSteps;
          row.status =
            attemptActive || outcome(error, '').uncertain
              ? 'uncertain'
              : signal.aborted
                ? 'cancelled'
                : 'error';
          if (attemptActive) row.cleanup = 'unconfirmed';
          throw error;
        } finally {
          row.explorationPlan = state.explorationPlan;
          if (graph) {
            const observed: Graph = graph;
            const nodeId = (id: string) => row.number + ':' + id;
            for (const [id, node] of observed.nodes)
              consolidated.nodes.set(nodeId(id), { ...node, id: nodeId(id), segment: row.number });
            for (const [id, edge] of observed.edges)
              consolidated.edges.set(nodeId(id), { ...edge, from: nodeId(edge.from), to: nodeId(edge.to) });
            for (const identity of observed.elements) consolidated.elements.add(identity);
            consolidated.truncated ||= observed.truncated;
          }
          segmentIssues.push(...issues);
          graph = consolidated;
          issues = [...segmentIssues];
        }
        finishedSteps = state.steps;
        finishedElapsed = state.elapsedMs ?? 0;
        finishedRecoveries = state.recoveries;
        finishedRecoveryAttempts = state.recoveryAttempts ?? 0;
        finishedBlocked = state.blockedCount ?? 0;
        finishedTrends = state.trends ?? [];
        finishedOmitted = state.omittedIssues;
        finishedRepeated = state.repeated ?? 0;
        if (row.status !== 'passed' || cleanupUnknown() || uncertainReceipt(batch) || pendingMutation) {
          const receipt = batch as DebugBatchReport | undefined;
          const crash =
            receipt?.cases[0]?.run?.failure?.code === 'WEB_PAGE_CRASH' &&
            receipt.cleanup === 'browser_confirmed' &&
            !pendingMutation &&
            !uncertainReceipt(receipt) &&
            issues.some((issue) => issue.segment === row.number && issue.kind === 'WEB_PAGE_CRASH');
          const remainingSteps =
            profile.limits.maxSteps === undefined ? undefined : profile.limits.maxSteps - finishedSteps;
          const fullDuration = profile.limits.durationSeconds ?? (profile.limits.maxSteps ? undefined : 1800);
          const remainingDuration =
            fullDuration === undefined ? undefined : Math.floor(fullDuration - finishedElapsed / 1000);
          if (
            !crash ||
            i >= profile.crashRestarts ||
            signal.aborted ||
            (await control()) === 'cancel' ||
            (remainingSteps !== undefined && remainingSteps <= 0) ||
            (remainingDuration !== undefined && remainingDuration < 1)
          )
            break;
          queue.push({
            input,
            restart: {
              limits: { maxSteps: remainingSteps, durationSeconds: remainingDuration },
              seed: (state.seed + i + 1) >>> 0,
            },
          });
          state.segments.push({
            number: row.number + 1,
            mockSceneId: profile.mockSceneId,
            steps: 0,
            status: 'queued',
            restartAfterCrash: true,
          });
          await persist();
        }
      }
    }
    // Launcher isolation can reject startup before a case/run receipt exists.
    const code = batch?.cases[0]?.run?.failure?.code ?? batch?.failureCode;
    if (
      code &&
      /mock|egress|isolation|fixture|channel_missing|web_asset|external_navigation|web_redirect|vm_disconnected|live_/i.test(
        code,
      ) &&
      !issues.some((issue) => issue.kind.toLowerCase() === code.toLowerCase() && issue.segment === segment)
    ) {
      const id = (await import('../../browser/monkey-isolation')).diagnosticHash(
        'environment:' + (segment ?? '') + ':' + code,
      );
      issues.push({
        id,
        kind: code,
        severity: 'environment',
        state: state.currentState ?? '',
        firstStep: segment ? (state.segments?.[segment - 1].steps ?? 0) : state.steps,
        lastStep: segment ? (state.segments?.[segment - 1].steps ?? 0) : state.steps,
        count: 1,
        ...(segment ? { segment } : {}),
      });
    }
    state.issues = issues.length;
    const cancelled =
      signal.aborted ||
      code === 'CANCELLED' ||
      batch?.status === 'cancelled' ||
      (await control()) === 'cancel';
    state.reason = runnerTimedOut()
      ? 'MONKEY_RUNNER_TIMEOUT'
      : (code ??
        (cancelled
          ? 'CANCELLED'
          : batch?.status === 'passed'
            ? state.explorationPlan?.end
            : 'MONKEY_START_OR_RUN_FAILED'));
    state.status =
      pendingMutation || uncertainReceipt(batch) || cleanupUnknown()
        ? 'uncertain'
        : runnerTimedOut()
          ? 'failed'
          : cancelled
            ? 'cancelled'
            : [
                  'EXPLORATION_BLOCKED',
                  'NO_REACHABLE_FRONTIER',
                  'LOOP_ESCAPE_EXHAUSTED',
                  'APP_FOREGROUND_LOST',
                  'MONKEY_START_UNVERIFIED',
                  'MONKEY_START_CHANGED',
                ].includes(code ?? '')
              ? 'blocked'
              : batch?.status === 'passed'
                ? 'completed'
                : 'failed';
  } catch (error) {
    const result = outcome(error, 'MONKEY_RUN_FAILED');
    state.reason = runnerTimedOut() ? 'MONKEY_RUNNER_TIMEOUT' : result.code;
    state.status =
      result.uncertain || pendingMutation || attemptActive || uncertainReceipt(batch) || cleanupUnknown()
        ? 'uncertain'
        : !runnerTimedOut() && (signal.aborted || result.code === 'CANCELLED')
          ? 'cancelled'
          : 'failed';
  } finally {
    clearTimeout(timer);
    clearInterval(tick);
    await polling;
    if (monitorFailed && state.status !== 'uncertain' && !runnerTimedOut()) {
      state.status = 'failed';
      state.reason = outcome(cancel.signal.reason, 'MONKEY_MONITOR_FAILED').code;
    }
    for (const row of state.segments ?? []) if (row.status === 'queued') row.status = 'skipped';
    // An unknown UI outcome forbids replay, but a confirmed teardown still
    // releases the project lease. Never infer teardown from a previous trial.
    state.cleanup = attemptActive || cleanupUnknown() ? 'unconfirmed' : 'confirmed';
    if (state.cleanup === 'confirmed') await appLock.release();
    const terminal = state.status;
    state.status = 'finalizing';
    await persist();
    try {
      if (graph) await save(join(dir, 'graph.json'), json(graphEvidence(graph, issues)));
      await save(join(dir, 'issues.json'), json(issues));
      state.status = terminal;
      state.finishedAt = Date.now();
      state.result = issues.length ? 'issues_found' : state.steps ? 'no_issues_observed' : undefined;
      if (runAttempts.length) await save(join(dir, 'attempts.json'), json(runAttempts));
      await writeMonkeyReport(dir, state, issues, batch, graph, segmentBatches);
      state.report = 'report.html';
      if (verified && terminal === 'completed' && state.cleanup === 'confirmed') {
        const name = 'verified-' + verified.path.issueId + '.json';
        const previous = await bestPath(verified.source, verified.path.issueId);
        if (!previous || previous.steps.length > verified.path.steps.length)
          await save(join(verified.source, name), json(verified.path));
      }
    } catch (error) {
      if (terminal === 'completed') {
        state.status = 'failed';
        state.reason = 'MONKEY_REPORT_FAILED';
      }
      throw error;
    } finally {
      if (state.status === 'finalizing') state.status = terminal;
      state.finishedAt ??= Date.now();
      await persist();
    }
  }
  if (state.report && job.openReport) openMonkeyReport(join(dir, state.report));
  return state;
}

function explorationSummary(state: MonkeyState) {
  const section = (plan: ExplorationPlan, segment?: number) => {
    const phases = explorationPhaseLabels;
    const coverage = plan.discovered ? Math.round((plan.covered / plan.discovered) * 100) + '%' : '—';
    const escape = plan.escape.attempts
      ? Math.round((plan.escape.successes / plan.escape.attempts) * 100) + '%'
      : '—';
    const steps = Object.values(plan.phases).reduce((sum, phase) => sum + phase.steps, 0);
    const lowYieldRate = steps ? ((plan.repetitions.lowYield * 100) / steps).toFixed(1) + '%' : '—';
    return (
      '<section><h2>运行时探索计划' +
      (segment ? ' · 第 ' + segment + ' 段' : '') +
      '</h2><p>' +
      escaped(plan.end ? (endReason[plan.end] ?? plan.end) : phases[plan.phase]) +
      '</p><p>本轮已发现范围内的动作覆盖率 ' +
      coverage +
      '（' +
      plan.covered +
      ' / ' +
      plan.discovered +
      '），页面 ' +
      plan.pages +
      '，状态 ' +
      plan.states +
      '，未探索分支 ' +
      plan.frontier +
      '。</p><p>必要导航重复 ' +
      plan.repetitions.navigation +
      '，主动压力重复 ' +
      plan.repetitions.pressure +
      '，低收益重复 ' +
      plan.repetitions.lowYield +
      '（' +
      lowYieldRate +
      '）。脱困 ' +
      plan.escape.attempts +
      ' 次，成功率 ' +
      escape +
      '。</p><p>确认外跳 ' +
      plan.external.confirmed +
      '，恢复 ' +
      plan.external.recovered +
      '，延后候选 ' +
      plan.external.deferred +
      '，已派发延后操作 ' +
      plan.external.executed +
      '。</p>' +
      evidenceTable(
        '阶段实际分布',
        ['阶段', '尝试步骤', '用时（秒）'],
        Object.entries(plan.phases).map(([id, usage]) => [
          phases[id as keyof typeof phases],
          usage.steps,
          (usage.elapsedMs / 1000).toFixed(1),
        ]),
      ) +
      evidenceTable(
        '重点计划与实际覆盖',
        [
          '模块',
          '入口',
          '配置权重或目标',
          '运行时估算',
          '实际动作耗时 / 步数',
          '已观察覆盖',
          '异常次数',
          '未完成原因',
        ],
        focusRows(plan, state),
      ) +
      '<details><summary>规划事件与重复路径</summary>' +
      evidenceTable(
        '循环、外跳和预算调整',
        ['步骤', '事件', '模块'],
        plan.events.map((event) => [
          event.step,
          event.kind,
          plan.modules.find(({ id }) => id === event.module)?.name ?? '—',
        ]),
      ) +
      evidenceTable(
        '高频重复路径',
        ['路径摘要', '次数'],
        plan.paths.map(({ signature, count }) => [signature, count]),
      ) +
      '</details>' +
      '</section>'
    );
  };
  if (state.segments?.some((segment) => segment.explorationPlan))
    return state.segments
      .map((segment) => (segment.explorationPlan ? section(segment.explorationPlan, segment.number) : ''))
      .join('');
  return state.explorationPlan ? section(state.explorationPlan) : '';
}

export async function writeMonkeyReport(
  dir: string,
  state: MonkeyState,
  issues: Issue[],
  batch?: DebugBatchReport,
  graph?: Graph,
  segmentBatches: DebugBatchReport[] = [],
) {
  const title = 'Monkey 探索';
  const traceFiles = !state.steps
    ? []
    : state.sourceRunId
      ? state.replayAttempt
        ? [replayFile(state.replayAttempt)]
        : []
      : state.segments
        ? state.segments.filter(({ steps }) => steps).map(({ number }) => segmentTrace(number))
        : [segmentTrace()];
  const receipts = await stepEvidence(traceFiles.map((file) => join(dir, file)));
  const header =
    '<header><p>Flutter Pilot · Monkey</p><h1>' +
    title +
    '</h1><p>' +
    escaped(
      [
        state.runtime,
        state.plan?.device,
        state.mode,
        state.plan?.mockSceneId,
        state.status,
        state.reason,
        state.replay,
        state.startObservations && '已观察验证起点 ' + Object.keys(state.startObservations).length + ' 段',
      ]
        .filter(Boolean)
        .join(' · '),
    ) +
    '</p></header>';
  const hotspots = [...(graph?.nodes.values() ?? [])].sort((a, b) => b.visits - a.visits).slice(0, 15);
  const graphSummary = hotspots.length
    ? '<h2>状态热点</h2><table><thead><tr><th>页面状态</th><th>页面分组</th><th>模块与状态</th><th>观察次数</th><th>未执行操作</th></tr></thead><tbody>' +
      hotspots
        .map(
          (node) =>
            '<tr><td><code>' +
            escaped(node.id) +
            '</code></td><td><code>' +
            escaped(node.page ?? '—') +
            '</code></td><td>' +
            escaped(
              [
                (node.segment
                  ? state.segments?.[node.segment - 1]?.explorationPlan
                  : state.explorationPlan
                )?.modules.find(({ id }) => id === node.module)?.name,
                node.exploration,
              ]
                .filter(Boolean)
                .join(' · ') || '—',
            ) +
            '</td><td>' +
            node.visits +
            '</td><td>' +
            (Object.keys(node.discovered).length - Object.keys(node.executed).length) +
            '</td></tr>',
        )
        .join('') +
      '</tbody></table>'
    : '';
  const paths = [...(graph?.edges.values() ?? [])]
    .filter(({ from, to }) => from !== to)
    .sort((a, b) => b.count - a.count)
    .slice(0, 15);
  const graphEndpoint = (id: string) => {
    const node = graph?.nodes.get(id);
    const plan = node?.segment ? state.segments?.[node.segment - 1]?.explorationPlan : state.explorationPlan;
    const module = plan?.modules.find((item) => item.id === node?.module)?.name;
    return (
      (module ? escaped(module) + ' · ' : '') +
      '<code title="' +
      escaped(id) +
      '">' +
      escaped((node?.page ?? id).slice(0, 8)) +
      '</code>'
    );
  };
  const unfinished = [...(graph?.nodes.values() ?? [])]
    .filter((node) => node.exploration && uncoveredActions(node).length > 0)
    .sort((a, b) => Number(b.exploration === 'blocked') - Number(a.exploration === 'blocked'));
  const unfinishedSummary = unfinished.length
    ? '<details><summary>未覆盖页面状态（最多显示 15 项，共 ' +
      unfinished.length +
      ' 项）</summary><table><thead><tr><th>模块与页面</th><th>未执行操作</th>' +
      '<th>状态</th></tr></thead><tbody>' +
      unfinished
        .slice(0, 15)
        .map(
          (node) =>
            '<tr><td>' +
            graphEndpoint(node.id) +
            '</td><td>' +
            uncoveredActions(node).length +
            '</td><td>' +
            escaped(node.exploration!) +
            '</td></tr>',
        )
        .join('') +
      '</tbody></table></details>'
    : '';
  const pathsSummary = paths.length
    ? '<h2>页面与模块关系</h2><table><thead><tr><th>来源模块与页面</th><th>操作</th><th>去向模块与页面</th><th>次数</th></tr></thead><tbody>' +
      paths
        .map(
          ({ from, to, tool, count }) =>
            '<tr><td>' +
            graphEndpoint(from) +
            '</td><td>→ ' +
            escaped(tool ?? '-') +
            '</td><td>' +
            graphEndpoint(to) +
            '</td><td>' +
            count +
            '</td></tr>',
        )
        .join('') +
      '</tbody></table>'
    : '';
  const sampled = state.trends ?? [];
  const trendCount = Math.min(sampled.length, 24);
  const samples = Array.from(
    { length: trendCount },
    (_, index) => sampled[Math.floor((index * (sampled.length - 1)) / Math.max(1, trendCount - 1))],
  );
  const hasCoverage = samples.some((sample) => sample.covered !== undefined);
  const lowYieldRate = (sample: (typeof samples)[number]) =>
    sample.steps && sample.lowYield !== undefined ? (100 * sample.lowYield) / sample.steps : undefined;
  const series = (
    label: string,
    getValue: (sample: (typeof samples)[number]) => number | undefined,
    limit?: number,
  ) => {
    const points = samples.flatMap((sample) => {
      const value = getValue(sample);
      return value === undefined ? [] : [[sample.elapsedMs, value]];
    });
    if (points.length < 2) return '';
    const duration = Math.max(1, points.at(-1)![0]);
    const maximum = limit ?? Math.max(1, ...points.map(([, value]) => value));
    const coords = points
      .map(
        ([ms, value]) =>
          (8 + (304 * ms) / duration).toFixed(1) + ',' + (56 - (48 * value) / maximum).toFixed(1),
      )
      .join(' ');
    return (
      '<figure><figcaption>' +
      label +
      '</figcaption><svg width="320" height="64" viewBox="0 0 320 64"' +
      ' style="max-width:100%" role="img" aria-label="' +
      label +
      '">' +
      '<path d="M8 8V56H312" stroke="currentColor" fill="none" opacity=".35"/>' +
      '<polyline points="' +
      coords +
      '" stroke="currentColor" stroke-width="2" fill="none"/></svg></figure>'
    );
  };
  const trendSummary = samples.length
    ? series('累计覆盖动作趋势', (sample) => sample.covered) +
      series('低收益重复率趋势（0–100%）', lowYieldRate, 100) +
      '<details><summary>状态、网络和内存采样（' +
      samples.length +
      ' / ' +
      sampled.length +
      '）</summary>' +
      '<table><thead><tr><th>探索秒数</th><th>累计状态</th>' +
      (hasCoverage ? '<th>累计覆盖动作</th><th>累计低收益重复</th><th>低收益重复率</th>' : '') +
      '<th>累计已观测请求</th><th>堆字节</th></tr></thead><tbody>' +
      samples
        .map(
          (sample) =>
            '<tr><td>' +
            (sample.elapsedMs / 1000).toFixed(1) +
            '</td><td>' +
            sample.states +
            '</td>' +
            (hasCoverage
              ? '<td>' +
                (sample.covered ?? '—') +
                '</td><td>' +
                (sample.lowYield ?? '—') +
                '</td><td>' +
                (lowYieldRate(sample) === undefined ? '—' : lowYieldRate(sample)!.toFixed(1) + '%') +
                '</td>'
              : '') +
            '<td>' +
            (sample.requests ?? '—') +
            '</td><td>' +
            (sample.heapBytes ?? '—') +
            '</td></tr>',
        )
        .join('') +
      '</tbody></table></details>'
    : '';
  const networkLinks = state.segments
    ? state.segments
        .filter(({ networkReceipts }) => networkReceipts)
        .map(({ number }) => '<a href="' + segmentNetwork(number) + '">第 ' + number + ' 段脱敏网络凭证</a>')
        .join('')
    : state.networkReceipts && !state.sourceRunId
      ? '<a href="network.jsonl">脱敏网络凭证</a>'
      : '';
  const segmentSummary = state.segments?.length
    ? '<h2>Mock 运行段</h2><ol>' +
      state.segments
        .map(
          (item) =>
            '<li>' +
            (item.restartAfterCrash ? '已确认崩溃后的新段 · ' : '') +
            escaped(item.mockSceneId ?? '默认') +
            ' · ' +
            escaped(item.status) +
            ' · ' +
            item.steps +
            ' 步' +
            (item.report ? ' · <a href="' + escaped(item.report) + '">启动与清理</a>' : '') +
            (item.steps ? ' · <a href="' + segmentTrace(item.number) + '">操作轨迹</a>' : '') +
            '</li>',
        )
        .join('') +
      '</ol>'
    : '';
  const links =
    monkeyOverview(state, issues, receipts) +
    (state.plan
      ? '<section class="report-panel"><h2>提交的探索计划</h2><ul>' +
        explorationReview(
          {
            mode: state.mode,
            limits: state.plan.limits,
            planning: state.plan.effective?.planning,
            strategy: state.plan.effective?.strategy,
            runnerTimeoutSeconds: state.plan.effective?.runnerTimeoutSeconds,
          },
          submittedBudget(
            { mode: state.mode, limits: state.plan.limits, planning: state.plan.effective?.planning },
            state.plan.actions,
            state.plan.effective?.deferredTargetCount,
          ),
          state.plan.mockSceneIds?.length,
        )
          .map((line) => '<li>' + escaped(line) + '</li>')
          .join('') +
        '</ul></section>'
      : '') +
    explorationSummary(state) +
    '<details><summary>运行配置与诊断数据</summary>' +
    '<div class="row metrics"><span>尝试步数 <b>' +
    state.steps +
    '</b></span><span>页面状态 <b>' +
    state.states +
    '</b></span><span>页面关系 <b>' +
    state.edges +
    '</b></span><span>恢复成功 <b>' +
    state.recoveries +
    (state.recoveryAttempts === undefined ? '' : ' / ' + state.recoveryAttempts) +
    '</b></span><span>探索受阻 <b>' +
    (state.blockedCount ?? '-') +
    '</b></span><span>交互元素 <b>' +
    (state.elements ?? '-') +
    '</b></span><span>独立异常 <b>' +
    state.issues +
    '</b></span><span>操作覆盖 <b>' +
    state.exercised +
    ' / ' +
    state.discovered +
    '</b></span>' +
    (state.omittedIssues ? '<span>省略异常事件 <b>' + state.omittedIssues + '</b></span>' : '') +
    (state.elapsedMs === undefined
      ? ''
      : '<span>实际探索 <b>' + (state.elapsedMs / 1000).toFixed(1) + ' 秒</b></span>') +
    (state.steps && state.repeated !== undefined
      ? '<span>重复操作 <b>' + Math.round((state.repeated * 100) / state.steps) + '%</b></span>'
      : '') +
    (state.elapsedMs
      ? '<span>新状态 / 分钟 <b>' + ((state.states * 60000) / state.elapsedMs).toFixed(1) + '</b></span>'
      : '') +
    '<span>清理 <b>' +
    state.cleanup +
    '</b></span>' +
    (state.plan?.device ? '<span>设备 <b>' + escaped(state.plan.device) + '</b></span>' : '') +
    (state.plan?.mockSceneId ? '<span>Mock <b>' + escaped(state.plan.mockSceneId) + '</b></span>' : '') +
    (state.plan?.effective?.runnerTimeoutSeconds === undefined
      ? ''
      : '<span>运行器保护 <b>' + state.plan.effective.runnerTimeoutSeconds + ' 秒</b></span>') +
    '<span>Seed <b>' +
    state.seed +
    '</b></span></div>' +
    (state.reason === 'MONKEY_START_RUNTIME_ERROR'
      ? '<p>探索前发生运行时异常。即使首页控件已出现，也不能判定启动正常或推断登录失败。请核对异常详情和夹具。</p>'
      : '') +
    (state.loginConfirmedAt ? '<p>已人工确认登录，登录过程不属于探索覆盖范围。</p>' : '') +
    (state.live
      ? '<p>接入已运行的 App，使用 App 当前的环境和账号。结束后 App 保持打开。' +
        (state.live.allowedHosts
          ? '宿主限定的域名：' +
            escaped(state.live.allowedHosts.join('、')) +
            '，已在 App 内拦截 ' +
            state.live.blockedRequests +
            ' 个请求。拦截可能使页面显示失败提示。'
          : '') +
        (state.live.denyActions?.length
          ? '按宿主配置，单个页面最多排除 ' + state.live.excludedControls + ' 个控件。'
          : '') +
        '</p>'
      : '') +
    segmentSummary +
    graphSummary +
    pathsSummary +
    unfinishedSummary +
    trendSummary +
    '<nav class="row links"><a href="monkey.json">任务记录</a>' +
    (state.steps && !state.sourceRunId && !state.segments ? '<a href="trace.jsonl">操作轨迹</a>' : '') +
    networkLinks +
    (state.omittedNetworkReceipts
      ? '<span>未保存网络摘要：' + state.omittedNetworkReceipts + '</span>'
      : '') +
    (graph && state.states && state.reason !== 'RUNNER_HEARTBEAT_LOST'
      ? '<a href="graph.json">页面状态图数据</a>'
      : '') +
    (state.shortestVerifiedSteps === undefined
      ? ''
      : '<span>最短已验证路径：' + state.shortestVerifiedSteps + ' 步</span>') +
    (state.sourceRunId && batch ? '<a href="attempts.json">复现尝试</a>' : '') +
    (state.replayAttempt && state.steps
      ? '<a href="' + replayFile(state.replayAttempt) + '">复现轨迹</a>'
      : '') +
    (state.truncated ? '<span>部分状态或控件未采集</span>' : '') +
    (state.omittedIssues ? '<span>未保留的异常事件：' + state.omittedIssues + '</span>' : '') +
    (batch && !state.live ? '<a href="attempts/' + batch.id + '/report.html">启动与清理报告</a>' : '') +
    '</nav></details>';
  const batches = segmentBatches.length ? segmentBatches : batch ? [batch] : [];
  let caseNumber = 0;
  const cases = batches.flatMap((receipt, segmentIndex) =>
    receipt.cases.map((item, index) => {
      const related = issues.filter((issue) => !state.segments || issue.segment === segmentIndex + 1);
      return {
        segment: state.segments ? segmentIndex + 1 : undefined,
        item: {
          ...item,
          screenshotCount: related.filter((issue) => issue.screenshot).length,
          status:
            item.status === 'passed' &&
            related.some((issue) => issue.severity === 'critical' || issue.severity === 'error')
              ? ('failed' as const)
              : item.status,
        },
        number: ++caseNumber,
        fileNumber: index + 1,
        directory: 'attempts/' + receipt.id + '/',
        durationMs: item.run?.durationMs,
      };
    }),
  );
  if (issues.length) {
    await mkdir(join(dir, 'issues'), { recursive: true, mode: 0o700 });
  }
  for (const issue of issues) {
    const selected = cases.find(({ segment }) => segment === issue.segment);
    const selectedIssue = selected && {
      ...selected,
      item: { ...selected.item, screenshotCount: issue.screenshot ? 1 : 0 },
    };
    await save(join(dir, 'issues', issue.id + '.json'), json(issue));
    const supplementalHtml = issueEvidence(issue, graph?.nodes);
    await save(
      join(dir, 'issue-' + issue.id + '.html'),
      renderReportPage({
        title: escaped(issueTitle(issue)),
        summaryMetrics: [],
        header,
        links:
          '<nav><a href="report.html">返回探索报告</a> · <a href="issues/' +
          issue.id +
          '.json">脱敏异常 JSON</a></nav>' +
          supplementalHtml,
        cases: selectedIssue ? [selectedIssue] : [],
        focus: selectedIssue?.item,
        web: state.runtime === 'web',
      }),
    );
  }
  await save(
    join(dir, 'report.html'),
    renderReportPage({
      title,
      header,
      links,
      cases,
      summaryMetrics: [
        { label: '异常分组', value: String(state.issues) },
        {
          label: '已执行 / 本轮尝试步骤',
          value:
            receipts.complete || receipts.counts.executed
              ? receipts.counts.executed + ' / ' + state.steps
              : '— / ' + state.steps,
        },
        { label: '已覆盖 / 已发现动作', value: state.exercised + ' / ' + state.discovered },
      ],
      web: state.runtime === 'web',
      coldStarts: batches.reduce((total, item) => total + (item.coldStarts ?? 0), 0) || undefined,
    }),
  );
}
export async function getMonkeyRun(workspace: string, runId: string) {
  const dir = await taskPath(workspace, runId);
  const state = await stateOf(dir);
  if (pending(state.status) && Date.now() - state.heartbeat > 45000) {
    state.status = 'uncertain';
    delete state.handoff;
    state.cleanup = 'unconfirmed';
    state.reason = 'RUNNER_HEARTBEAT_LOST';
    const pid = Number(await readFile(join(dir, 'owner'), 'utf8').catch(() => ''));
    let live = Number.isSafeInteger(pid) && pid > 0;
    if (live) {
      try {
        process.kill(pid, 0);
      } catch (error) {
        live = (error as NodeJS.ErrnoException).code !== 'ESRCH';
      }
    }
    if (!live) {
      state.finishedAt = Date.now();
      await writeMonkeyReport(dir, state, await issuesOf(dir));
      state.report = 'report.html';
      await save(join(dir, attachedEntry), json(state));
    }
  }
  const analysis = state.finishedAt && state.report ? await summarizeRun(dir, state) : undefined;
  return { ...state, report: state.report ? join(dir, state.report) : undefined, analysis };
}
async function summarizeRun(dir: string, state: MonkeyState) {
  const groups = new Map<
    string,
    { kind: string; severity: Issue['severity']; signatures: number; occurrences: number; issueId: string }
  >();
  for (const issue of await issuesOf(dir)) {
    const key = issue.severity + '/' + issue.kind;
    const group = groups.get(key) ?? {
      kind: issue.kind,
      severity: issue.severity,
      signatures: 0,
      occurrences: 0,
      issueId: issue.id,
    };
    group.signatures++;
    group.occurrences += issue.count;
    groups.set(key, group);
  }
  const counts = [...groups.values()];
  const limits = [
    '已发现的状态与操作来自实际采样。未到达页面、业务断言和真实数据不在覆盖范围。',
    ...(state.loginConfirmedAt ? ['人工确认不证明登录成功；手动操作不计入探索覆盖。'] : []),
    ...(state.runtime === 'web'
      ? ['跨域和嵌套 iframe、无法识别的自绘交互未覆盖。']
      : state.live
        ? [
            '原生系统弹窗、WebView 内部和无法识别的自绘交互未覆盖。网络记录仅限 Dart 侧 HTTP。操作产生的业务结果需在宿主侧核对。',
          ]
        : ['真机、原生系统弹窗和无法识别的自绘交互未覆盖。']),
    ...(!state.steps ? ['没有执行探索步骤。'] : []),
    ...(state.truncated ? ['状态或控件采集达到上限。'] : []),
    ...(state.omittedIssues ? ['有截断的异常记录。'] : []),
    ...(state.omittedNetworkReceipts ? ['有未保留的网络记录。'] : []),
  ];
  return {
    findings: counts.slice(0, 30),
    omittedFindingGroups: Math.max(0, counts.length - 30),
    coverage: {
      states: state.states,
      discoveredOperations: state.discovered,
      exercisedOperations: state.exercised,
      unexercisedDiscoveredOperations: Math.max(0, state.discovered - state.exercised),
      limits,
    },
  };
}
// Discovery only reads live receipts, never starts or repairs a job on session listing.
export async function activeMonkeySessions(workspace: string) {
  const root = await reportRoot(workspace).catch(() => undefined);
  if (!root) return [];
  const ids = (await readdir(root))
    .filter((name) => name.startsWith('handoff-'))
    .map((name) => name.slice(8))
    .filter((id) => runIdSchema.safeParse(id).success);
  const rows = await Promise.all(
    ids.slice(0, 32).map(async (id) => {
      const state = await taskPath(workspace, id)
        .then(stateOf)
        .catch(() => undefined);
      if (
        !state?.handoff ||
        state.runId !== id ||
        state.finishedAt ||
        Date.now() - state.heartbeat > 45000 ||
        state.plan?.device !== state.handoff.deviceId ||
        state.status !== (state.handoff.phase === 'login' ? 'waiting_login' : 'waiting_release')
      )
        return [];
      return [{ runId: id, status: state.status, ...state.handoff }];
    }),
  );
  return rows.flat();
}
export async function listMonkeyRuns(workspace: string) {
  const dir = await reportRoot(workspace).catch(() => undefined);
  if (!dir) return { runs: [] };
  const entries = (await readdir(dir, { withFileTypes: true })).filter(
    (item) => item.isDirectory() && runIdSchema.safeParse(item.name).success,
  );
  const runs = (
    await Promise.all(entries.map((item) => stateOf(join(dir, item.name)).catch(() => undefined)))
  )
    .filter((item): item is MonkeyState => !!item)
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, 100);
  return { runs };
}
export async function controlMonkey(
  workspace: string,
  id: string,
  command: 'pause' | 'resume' | 'cancel',
  confirmation?: { phase?: unknown; deviceId?: unknown },
) {
  const dir = await taskPath(workspace, id);
  const state = await getMonkeyRun(workspace, id);
  if (!pending(state.status) || state.status === 'finalizing') return state;
  if (command === 'resume' && (state.handoff || confirmation?.phase || confirmation?.deviceId)) {
    const gate = state.handoff;
    if (
      !gate ||
      state.plan?.device !== gate.deviceId ||
      gate.phase !== confirmation?.phase ||
      gate.deviceId !== confirmation.deviceId ||
      state.status !== (gate.phase === 'login' ? 'waiting_login' : 'waiting_release')
    )
      throw new TestError('HANDOFF_MISMATCH', '请核对原任务、设备及当前人工确认阶段。');
    await save(join(dir, gate.phase + '-confirmed'), json(gate));
    return { ...state, requested: command };
  }
  if (command === 'resume' && state.status !== 'paused')
    throw new TestError('MONKEY_NOT_PAUSED', '当前任务没有可继续的暂停步骤，请刷新状态。');
  if (command === 'cancel') await save(join(dir, 'cancel'), '');
  else if (
    (command === 'pause' && state.status === 'running') ||
    (command === 'resume' && state.status !== 'stopping')
  )
    await save(join(dir, 'control'), command === 'pause' ? 'pause' : 'run');
  return { ...state, requested: command };
}
export async function monkeyEvidence(
  workspace: string,
  id: string,
  kind: 'issues' | 'graph',
  offset = 0,
  limit = 100,
  summary = false,
) {
  const dir = await taskPath(workspace, id);
  if (kind === 'issues') {
    const all = await issuesOf(dir);
    const page = all.slice(offset, offset + limit);
    return {
      total: all.length,
      issues: summary
        ? page.map(({ id, kind, severity, segment, firstStep, lastStep, count, lastOccurrence }) => ({
            id,
            kind,
            severity,
            segment,
            firstStep,
            lastStep,
            count,
            ...(lastOccurrence?.exploration ? { exploration: lastOccurrence.exploration } : {}),
          }))
        : page,
    };
  }
  type GraphPage = {
    nodes: (GraphNode & { uncoveredActions?: string[] })[];
    edges: GraphEdge[];
    truncated: boolean;
  };
  const graph = await file<GraphPage>(join(dir, 'graph.json'), 64 * 1024 * 1024).catch(() =>
    file<GraphPage>(join(dir, 'preview-graph.json')).catch(() => ({
      nodes: [],
      edges: [],
      truncated: false,
    })),
  );
  return {
    totalNodes: graph.nodes.length,
    totalEdges: graph.edges.length,
    truncated: graph.truncated,
    nodes: graph.nodes.slice(offset, offset + limit).map((node) => {
      const uncovered = node.uncoveredActions ?? uncoveredActions(node);
      if (!summary) return { ...node, uncoveredActions: uncovered };
      const { id, page, segment, visits, module, exploration, uncertainIdentity } = node;
      return {
        id,
        page,
        segment,
        visits,
        module,
        exploration,
        uncertainIdentity,
        uncoveredActions: uncovered.slice(0, 30),
      };
    }),
    edges: graph.edges.slice(offset, offset + limit),
  };
}

export async function exportMonkeyCase(workspace: string, runId: string, issueId: string) {
  const source = await taskPath(workspace, runId);
  const verified = await bestPath(source, issueId);
  if (!verified) throw new TestError('MONKEY_REPLAY_REQUIRED', '先确认异常可以复现。');
  const issue = (await issuesOf(source)).find(({ id }) => id === issueId);
  const original = await stateOf(source);
  if (
    !issue ||
    pending(original.status) ||
    original.status === 'uncertain' ||
    original.cleanup !== 'confirmed'
  )
    throw new TestError('REPLAY_UNCONFIRMED_SOURCE', '原异常或任务环境无法确认。');
  if (!verified.steps.length) return { ready: false, reason: '起点已触发异常，无法生成空操作。' };
  const request = (await file<Job>(join(source, 'job.json'))).request;
  const { segments, contractHash } = await preparePlan(workspace, request);
  const { profile, frozen } = segments[request.mockSceneIds ? (issue?.segment ?? 1) - 1 : 0];
  if (original.configHash !== contractHash)
    throw new TestError('EDIT_CONFLICT', '当前 Scene 与已验证路径不一致。');
  if (!profile.verify)
    return {
      ready: false,
      reason: '正式回归需要能独立定位原起点的只读 Scene action。请根据报告补起点验证。',
    };
  const missing = verified.steps.filter(
    ({ action }) => !action.stable || !['tap', 'enter_text', 'clear_text', 'scroll'].includes(action.tool),
  );
  if (missing.length)
    return {
      ready: false,
      steps: missing.map(({ step, action }) => ({ step, tool: action.tool })),
      reason: '需要稳定选择器及可编译动作。',
    };
  const actionId = 'monkey-' + issueId;
  const targets = Object.fromEntries(
    verified.steps.flatMap(({ action }, index) =>
      action.stable ? [[`target-${index + 1}`, action.stable]] : [],
    ),
  );
  const steps: import('../../workflows/model').WorkflowStep[] = [
    ...verified.steps.flatMap(({ action }, index): import('../../workflows/model').WorkflowStep[] => {
      const id = 'step-' + (index + 1),
        target = 'target-' + (index + 1);
      if (action.tool === 'enter_text' || action.tool === 'clear_text')
        return [
          {
            id,
            target,
            type: 'enter_text',
            text: action.tool === 'clear_text' ? '' : inputValue(action.input!, profile)!,
          },
          ...(profile.runtime === 'flutter'
            ? [{ id: 'hide-' + (index + 1), type: 'hide_keyboard' as const }]
            : []),
        ];
      if (action.tool === 'scroll')
        return [{ id, target, type: 'scroll', direction: action.direction, distance: 300 }];
      return [{ id, target, type: 'tap' }];
    }),
  ];
  if (steps.length > 500)
    return { ready: false, reason: '路径超过单个 Scene action 的 500 步上限，先缩减。' };
  const action = { id: actionId, name: 'Monkey 回归 ' + issueId, steps };
  const draftScene = {
    id: actionId,
    name: action.name,
    targets,
    actions: [action],
    httpRules: [],
    wsRules: [],
  };
  compileSceneAction(
    { ...frozen.snapshot, scenes: [...frozen.snapshot.scenes, draftScene] },
    actionId,
    actionId,
    {},
    profile.runtime === 'flutter' ? 'flutter' : 'auto',
  );
  const visual =
    issue?.kind === 'SUSPECTED_BLANK' ? 'blank' : issue?.kind === 'SUSPECTED_LOADING' ? 'loading' : undefined;
  const durationMs = visual === 'blank' ? profile.detectors.blankMs : profile.detectors.loadingMs;
  if (issue.severity !== 'error' && (!visual || durationMs < 250 || durationMs > 120000)) {
    const output = 'draft-' + issueId + '.json';
    await save(join(source, output), json({ scene: draftScene, missingAssertion: issue?.kind }));
    return {
      ready: false,
      file: join(source, output),
      reason: '当前异常需要宿主业务断言，已导出可编译的 Scene 操作。',
    };
  }
  const expect = visual
    ? { noVisualStall: { kind: visual, durationMs } }
    : { noRuntimeErrors: true as const };
  const definition = {
    id: actionId,
    name: action.name,
    sceneId: profile.mockSceneId,
    ...(visual ? { timeoutMs: Math.min(300000, durationMs + 15000) } : {}),
    setup: profile.setup ? [{ action: profile.setup }] : undefined,
    steps: [
      { id: 'verify-start', action: profile.verify },
      { id: 'reproduce', action: { sceneId: actionId, actionId } },
    ],
    expect,
  };
  validateTestDocument({ version: 3, tests: [definition] });
  const output = 'draft-' + issueId + '.json';
  await save(join(source, output), json({ scene: draftScene, testVersion: 3, test: definition }));
  return {
    ready: true,
    file: join(source, output),
    assertion: visual ? 'noVisualStall' : 'noRuntimeErrors',
  };
}

export async function monkeyReportResource(workspace: string, runId: string, resource: string) {
  const dir = await taskPath(workspace, runId);
  const primary =
    /^(?:report\.html|monkey\.json|issues\.json|issues\/[a-f0-9]{24}\.json|graph\.json|(?:trace|network)(?:-segment-[2-8])?\.jsonl|replay-(?:network-)?(?:[1-9]|[12]\d|30)\.jsonl|attempts\.json|issue-[a-f0-9]{24}\.html)$/;
  const attempt =
    /^attempts\/[a-f0-9-]{36}\/(?:report\.html|batch\.json|[a-f0-9]{24}\.png|1(?:\.html|\.json|\.jsonl|\.evidence\.json|\.screen-\d{1,2}\.png))$/;
  if (!primary.test(resource) && !attempt.test(resource))
    throw new TestError('REPORT_PATH_INVALID', '无效的报告文件。');
  const path = join(dir, resource);
  if ((await realpath(path)) !== path) throw new TestError('REPORT_PATH_INVALID', '无效的报告文件。');
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw new TestError('REPORT_LIMIT', '报告文件过大。');
  const type = path.endsWith('.html')
    ? 'text/html; charset=utf-8'
    : path.endsWith('.png')
      ? 'image/png'
      : path.endsWith('.json')
        ? 'application/json; charset=utf-8'
        : 'text/plain; charset=utf-8';
  return { data: await readFile(path), type };
}
