import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectTestSimulator, simulatorId } from '../../../scripts/test-simulator.cjs';
import { readText } from '../../scene-files';
import { SceneStore } from '../../scenes';
import { TestError } from '../model';
import {
  combineMonkeyIgnoreTargets,
  quickMonkeyRequest,
  type MonkeyRequest,
  type QuickMonkeyRequest,
} from './model';
import {
  activeMonkeySessions,
  monkeySourceFingerprint,
  preflightMonkey,
  readMonkeyProject,
  startMonkey,
} from './service';

function unique<T>(items: T[]) {
  return [...new Map(items.map((item) => [JSON.stringify(item), item])).values()];
}

async function selectExisting(workspace: string, input: QuickMonkeyRequest, signal?: AbortSignal) {
  const { existingOnly, deviceId, ...overrides } = quickMonkeyRequest.parse(input);
  if (!existingOnly || Object.values(overrides).some((value) => value !== undefined))
    throw new TestError('MONKEY_SESSION_FROZEN', '接续不能覆盖原任务的配置或预算。');
  signal?.throwIfAborted();
  const waiting = (await activeMonkeySessions(workspace)).filter(
    (row) => row.phase === 'login' && (!deviceId || row.deviceId === deviceId),
  );
  if (waiting.length !== 1)
    throw new TestError(
      'MONKEY_SESSION_REQUIRED',
      waiting.length ? '请选择一个待登录的设备 ID。' : '没有匹配的待登录隔离会话，未启动 App。',
    );
  return { ...waiting[0], device: waiting[0].deviceId, runtime: 'flutter' as const, existingOnly: true };
}
async function discover(workspace: string, input: QuickMonkeyRequest, signal?: AbortSignal) {
  const { openReport = true, existingOnly: _existingOnly, ...request } = quickMonkeyRequest.parse(input);
  if (request.mockSceneId && request.mockSceneIds)
    throw new TestError('INVALID_MONKEY_MOCKS', '请使用单个 Mock 或指定一组串行 Mock。');
  const definition = await readMonkeyProject(workspace);
  const { config, project, tests } = definition;
  if (request.live) {
    // Attach to the App as it is. Scene entries are used only when the request or profile names them.
    const { webAssets: _assets, holdAfterRun: _hold, ...liveRequest } = request;
    const proposal: MonkeyRequest = {
      ...liveRequest,
      runtime: 'flutter',
      start: request.verify || request.profileId ? undefined : 'observe',
    };
    return {
      proposal: JSON.parse(JSON.stringify(proposal)) as MonkeyRequest,
      openReport,
      preparation: { sourceFingerprint: monkeySourceFingerprint(definition), simulatorNeedsBoot: undefined },
    };
  }
  const runtime = config.runtime === 'web' ? 'web' : 'flutter';
  if (runtime === 'flutter' && config.runtime !== 'strict_mock')
    throw new TestError(
      'ISOLATION_REQUIRED',
      '自启动需要严格 Mock 测试启动项。接入已运行的 App 请用 live: true。',
    );
  if (runtime === 'flutter' && request.webAssets)
    throw new TestError('WRONG_MONKEY_RUNTIME', '静态路径仅用于 Chromium。');
  const profiles = config.monkeyProfiles.filter((profile) => profile.runtime === runtime);
  const defaults = config.monkeyDefaults;
  const eligible = profiles.filter(
    (profile) =>
      (!request.mockSceneId || profile.mockSceneId === request.mockSceneId) &&
      (!request.mockSceneIds ||
        (!!profile.mockSceneId && request.mockSceneIds.includes(profile.mockSceneId))) &&
      (!request.setup || JSON.stringify(profile.setup) === JSON.stringify(request.setup)),
  );
  const available = eligible.length ? eligible : profiles;
  const profile = request.profileId
    ? profiles.find(({ id }) => id === request.profileId)
    : !defaults && available.length === 1
      ? available[0]
      : undefined;
  if (request.profileId && !profile)
    throw new TestError('MONKEY_PROFILE_NOT_FOUND', '未找到当前平台的指定 Monkey 配置。');
  if (!request.profileId && !defaults && available.length > 1)
    throw new TestError(
      'MONKEY_PROFILE_AMBIGUOUS',
      '请选择已有测试配置：' + available.map(({ id }) => id).join('、'),
    );

  const originalMock = profile ? profile.mockSceneId : defaults?.mockSceneId;
  const differentMock =
    !!request.mockSceneIds || (!!request.mockSceneId && request.mockSceneId !== originalMock);
  const originalSetup = profile ? profile.setup : defaults?.setup;
  const differentSetup = !!request.setup && JSON.stringify(request.setup) !== JSON.stringify(originalSetup);
  const differentEntry = differentMock || differentSetup;
  const selected = {
    ...defaults,
    ...(profile
      ? {
          manualLogin: profile.manualLogin,
          holdAfterRun: profile.holdAfterRun,
          mockSceneId: profile.mockSceneId,
          commonScenes: profile.commonScenes,
          flutterIsolation: profile.flutterIsolation,
          flutterChannels: profile.flutterChannels,
          webAssets: profile.webAssets,
          setup: profile.setup,
          verify: profile.verify,
          reset: profile.reset,
        }
      : {}),
    ...(differentEntry ? { setup: undefined, verify: undefined, reset: undefined } : {}),
    ...request,
  };
  if (runtime === 'web' && !selected.webAssets?.length)
    throw new TestError(
      'WEB_STATIC_ASSETS_REQUIRED',
      '请登记或传入 webAssets：本地静态入口及其 JS、CSS 等资源路径。',
    );
  signal?.throwIfAborted();
  let mockSceneId = selected.mockSceneId;
  const index = await readText(project, 'scenes/index.json');
  if (!request.mockSceneIds && !mockSceneId && index !== undefined) {
    const cache = await mkdtemp(join(tmpdir(), 'pilot-monkey-discovery-'));
    try {
      const store = new SceneStore(project, cache);
      const first = await store.load();
      if (first.error) throw new TestError('INVALID_SCENE', first.error);
      const scenes = [...first.scenes];
      while (scenes.length < first.total) {
        signal?.throwIfAborted();
        scenes.push(...store.listScenes({ offset: scenes.length, limit: 200 }).scenes);
      }
      const candidates = scenes.filter(
        ({ id, health }) => health === 'valid' && !config.commonScenes.includes(id),
      );
      const referenced = candidates.filter(({ id }) =>
        tests.tests.some((test) => test.sceneId === id && test.mode !== 'real_api'),
      );
      const choices = referenced.length
        ? referenced
        : candidates.filter(
            ({ enabledHttpRuleCount, enabledWsRuleCount }) => enabledHttpRuleCount || enabledWsRuleCount,
          );
      if (choices.length > 1)
        throw new TestError(
          'MONKEY_MOCK_AMBIGUOUS',
          '请选择本轮 Mock 场景：' +
            choices
              .slice(0, 20)
              .map(({ id }) => id)
              .join('、'),
        );
      mockSceneId = choices[0]?.id;
    } finally {
      await rm(cache, { recursive: true, force: true });
    }
  }
  if (runtime === 'flutter' && !request.mockSceneIds && !mockSceneId)
    throw new TestError('MONKEY_MOCK_REQUIRED', '严格 Mock 启动需要选择一个已有的 Mock Scene。');

  // Suite reuse plans already pair the entry action with its positive check.
  // Another Mock may have different UI prerequisites, even in the same workspace.
  const chosenMocks = request.mockSceneIds ?? [mockSceneId];
  const loginTests = tests.tests.filter(
    (test) => chosenMocks.includes(test.sceneId) && test.mode !== 'real_api',
  );
  if (
    runtime === 'flutter' &&
    selected.manualLogin === undefined &&
    loginTests.some((test) => test.requiresLogin)
  ) {
    if (loginTests.some((test) => !test.requiresLogin))
      throw new TestError(
        'MONKEY_LOGIN_AMBIGUOUS',
        '该 Mock 同时有游客与人工登录用例，请选择本轮是否手动登录。',
      );
    selected.manualLogin = true;
  }
  const suiteEntries = unique(
    config.suites.flatMap((suite) => {
      if (!suite.isolation?.entryAction) return [];
      const ids = suite.cases.map((item) => (typeof item === 'string' ? item : item.testId));
      return chosenMocks.every((mock) =>
        tests.tests.some(
          (test) =>
            test.sceneId === mock && test.mode !== 'real_api' && !test.requiresLogin && ids.includes(test.id),
        ),
      )
        ? [suite.isolation]
        : [];
    }),
  );
  if (!selected.setup && !selected.verify && suiteEntries.length > 1)
    throw new TestError(
      'MONKEY_ENTRY_AMBIGUOUS',
      '请选择此 Mock 要复用的起点：' +
        suiteEntries.map(({ entryAction }) => entryAction!.sceneId + '/' + entryAction!.actionId).join('、'),
    );
  const suiteEntry = !selected.setup && !selected.verify ? suiteEntries[0] : undefined;
  const matchingTests = tests.tests.filter(
    (test) =>
      chosenMocks.includes(test.sceneId) && test.mode !== 'real_api' && !test.requiresLogin && !test.mock,
  );
  const standaloneSetups = unique(
    matchingTests.map((test) =>
      test.setup?.length === 1 && !Object.keys(test.setup[0].inputs ?? {}).length
        ? test.setup[0].action
        : undefined,
    ),
  );
  const setup =
    selected.setup ??
    suiteEntry?.entryAction ??
    ((!profile || differentMock) &&
    !selected.verify &&
    standaloneSetups.length === 1 &&
    chosenMocks.every((mock) => matchingTests.some((test) => test.sceneId === mock))
      ? standaloneSetups[0]
      : undefined);
  const verify = selected.verify ?? suiteEntry?.verifyAction;
  const reset = selected.reset ?? suiteEntry?.resetAction;
  const { mockSceneId: _single, setup: _setup, verify: _verify, profileId: _profile, ...overrides } = request;
  const { id: _id, name: _name, ...base } = profile ?? {};
  // Carry strategy/evidence without inheriting a UI contract tied to another Mock or setup.
  const carried = profile && differentEntry ? base : {};
  const runtimeOptions =
    runtime === 'web'
      ? { webAssets: selected.webAssets }
      : { flutterIsolation: selected.flutterIsolation, flutterChannels: selected.flutterChannels };
  let deviceId = request.deviceId ?? config.device;
  let simulatorNeedsBoot: string | undefined;
  if (runtime === 'flutter' && process.platform === 'darwin' && (!deviceId || simulatorId.test(deviceId))) {
    try {
      const simulator = await inspectTestSimulator(deviceId, signal);
      deviceId = simulator.deviceId;
      if (!simulator.booted) simulatorNeedsBoot = deviceId;
    } catch (error) {
      signal?.throwIfAborted();
      throw new TestError('TEST_SIMULATOR_REQUIRED', (error as Error).message);
    }
  }
  const proposal: MonkeyRequest = {
    ...carried,
    ...overrides,
    manualLogin: selected.manualLogin,
    holdAfterRun: selected.holdAfterRun,
    commonScenes: selected.commonScenes,
    profileId: differentEntry ? undefined : profile?.id,
    ignoreTargets: differentEntry
      ? combineMonkeyIgnoreTargets(profile?.ignoreTargets, request.ignoreTargets)
      : request.ignoreTargets,
    runtime,
    mockSceneId: request.mockSceneIds ? undefined : mockSceneId,
    setup,
    verify,
    start: verify ? undefined : 'observe',
    reset,
    ...runtimeOptions,
    deviceId: runtime === 'flutter' ? deviceId : request.deviceId,
  };
  return {
    proposal: JSON.parse(JSON.stringify(proposal)) as MonkeyRequest,
    openReport,
    preparation: { sourceFingerprint: monkeySourceFingerprint(definition), simulatorNeedsBoot },
  };
}

export async function planQuickMonkey(
  workspace: string,
  input: QuickMonkeyRequest,
  signal?: AbortSignal,
  resources?: string,
) {
  if (input?.existingOnly) return selectExisting(workspace, input, signal);
  const { proposal, preparation } = await discover(workspace, input, signal);
  const { profile, definitionHash, environment, device, actions, isolation, strategy, review } =
    await preflightMonkey(workspace, proposal, signal, resources, preparation);
  return {
    definitionHash,
    environment,
    device,
    actions,
    isolation,
    live: profile.live,
    manualLogin: profile.manualLogin,
    holdAfterRun: profile.holdAfterRun,
    runtime: profile.runtime,
    profileId: proposal.profileId,
    mode: profile.mode,
    strategy,
    review,
    planning: profile.planning,
    deferTargets: profile.deferTargets,
    ignoreTargets: profile.ignoreTargets,
    mockSceneId: proposal.mockSceneId,
    mockSceneIds: proposal.mockSceneIds,
    setup: profile.setup,
    verify: profile.verify,
    reset: profile.reset,
    start: profile.start,
    limits:
      profile.limits.maxSteps || profile.limits.durationSeconds ? profile.limits : { durationSeconds: 1800 },
  };
}

export async function quickRunMonkey(
  host: Parameters<typeof startMonkey>[0],
  input: QuickMonkeyRequest,
  signal?: AbortSignal,
  resources?: string,
) {
  if (input?.existingOnly) return selectExisting(host.workspace, input, signal);
  const { proposal, openReport, preparation } = await discover(host.workspace, input, signal);
  const { definitionHash } = await preflightMonkey(host.workspace, proposal, signal, resources, preparation);
  return startMonkey(host, proposal, signal, undefined, {
    expectedHash: definitionHash,
    sourceFingerprint: preparation.sourceFingerprint,
    openReport,
    bootSimulator: preparation.simulatorNeedsBoot,
  });
}
