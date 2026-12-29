import { monkeyDefaults, monkeyIgnoreTargets, monkeyProfiles } from './monkey/model';
import { readMonkeySettings } from './monkey/settings-file';
import { monkeyLivePolicy } from './monkey/live-policy';
import {
  adapt,
  httpReceipt,
  monkeySceneArgs,
  networkBuffer,
  networkMonitor,
  sceneRecovery,
  focusScene,
  flutterBoundary,
  guardScene,
  wsReceipt,
  type MonkeyRuntime,
} from './monkey/runtime';
import type { Diagnostic } from './monkey/model';
import type { HistoryEntry } from '../model';
import { diagnosticHash } from '../browser/monkey-isolation';
import { filteredSuites, type BatchSubset } from './business-selection';
import {
  isolatedHostSchema,
  createIsolatedHost,
  prepareIsolatedHost,
  selectedPatches,
} from './isolated-host';
import { FixtureLease } from './fixture-lifecycle';
import { loginProfile, ensureLogin, protectLogin } from './login-profile';
import { AfterAttach } from './after-attach';
import { validateLaunchDocument } from '../project-launch';
import { executeWebBatch } from './web-batch';
import { findBootedTestSimulator, requireTestSimulator } from '../../scripts/test-simulator.cjs';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  statfs,
  writeFile,
} from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual, promisify } from 'node:util';
import { z } from 'zod';
import { parse as parseJsonc, type ParseError } from 'jsonc-parser';
import { appLaunchConfiguration, appLaunchConfigurations, validLaunchDeviceId } from '../mcp/app-launch';
import { AutomationController } from '../automation/controller';
import { AutomationError } from '../automation/model';
import { deviceLifecycle } from './monkey/native';
import { DeviceLease } from '../automation/lease';
import { AutomationRuntime } from '../automation/runtime';
import { NativeSession, WebDriverClient } from '../automation/native';
import {
  handleSystemPermission,
  permissionPlanSchema,
  permissionPackages,
  matchesPermissionTitle,
  type PermissionPlan,
  type PermissionReceipt,
  type PermissionState,
} from './system-permission';
import { SceneStore } from '../scenes';
import { hash, readText, SceneFiles } from '../scene-files';
import type { SceneDocument } from '../scene-model';
import { VmServiceClient } from '../vm/client';
import { VmUiController } from '../vm/ui';
import { composeScreenshot } from '../screenshot';
import {
  renderDebugReport,
  summarizeDebugBatch,
  summarizeDebugCaseForHtml,
  flutterScreenshotPolicy,
  type DebugScreenshot,
} from './debug-report';
import { TestController, type TestRun } from './controller';
import { WorkflowController } from '../workflows/controller';
import { compileSceneAction, freezeSceneActions } from '../workflows/model';
import { commandFailureDetail, flutterProcessEnv } from '../flutter-env';
import { FlutterMachine } from './flutter-machine';
import { TestError, testActionReferences, validateTestDocument } from './model';
import { compileTestMock } from './mock-model';
import {
  TestStore,
  type DefinitionFile,
  type TestRepository,
  configText,
  directoryMode,
  saveDirectory,
  prepareCaseLibrary,
  writeCase,
  migrateStorage,
} from './store';
import { StrictHttp, runnerClock } from './strict-http';
import { debugWsReplies, debugWsUrl } from './strict-ws';

export { debugReportScriptHash, recoverDebugReport, offlineReportNote } from './debug-report';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/);
const actionRef = z.object({ sceneId: id, actionId: id }).strict();
const suiteIsolation = z
  .object({ entryAction: actionRef.optional(), resetAction: actionRef, verifyAction: actionRef })
  .strict();
const spec = z
  .object({
    version: z.literal(1),
    entry: z.string().min(1).default('lib/main.dart'),
    runtime: z.enum(['offline_ui', 'strict_mock', 'web', 'vm_mock']).default('strict_mock'),
    startupPolicy: z.literal('after_attach').optional(),
    readyTimeoutMs: z.number().int().min(1000).max(120000).optional(),
    webMaskedDemoScreenshots: z.boolean().optional(),
    webFailureTrace: z.boolean().optional(),
    webConcurrency: z.number().int().min(1).max(4).optional(),
    webEngine: z.literal('chromium').optional(),
    webViewport: z
      .object({ width: z.number().int().min(240).max(4096), height: z.number().int().min(240).max(4096) })
      .strict()
      .optional(),
    webProfile: id.optional(),
    webUrl: z
      .string()
      .url()
      .refine((value) => {
        try {
          const u = new URL(value);
          return (
            ['http:', 'https:'].includes(u.protocol) &&
            ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) &&
            !u.username &&
            !u.password
          );
        } catch {
          return false;
        }
      })
      .optional(),
    launchConfiguration: z.string().min(1).max(256).optional(),
    isolatedHost: isolatedHostSchema.optional(),
    flutterRoot: z.string().min(1).default('.'),
    flavor: id.optional(),
    dartDefines: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().max(2048)).default({}),
    startupTimeoutMs: z.number().int().min(1000).max(1200000).default(240000),
    flutterBin: z.string().min(1).optional(),
    device: z.string().min(1).max(200).optional(),
    appId: z
      .string()
      .regex(/^[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)+$/)
      .optional(),
    androidAppId: z
      .string()
      .regex(/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$/)
      .optional(),
    bridgeHost: z.enum(['127.0.0.1', '10.0.2.2']).optional(),
    commonScenes: z.array(id).max(20).default([]),
    network: z
      .object({
        wsEndpoints: z
          .array(
            z.string().transform((value, ctx) => {
              try {
                return debugWsUrl(value);
              } catch {
                ctx.addIssue({ code: 'custom', message: 'WS 夹具必须声明准确业务 URL。' });
                return z.NEVER;
              }
            }),
          )
          .max(50)
          .default([]),
        wsReplyRules: z.array(id).max(50).default([]),
        channels: z
          .array(
            z
              .object({
                id,
                required: z.boolean().default(true),
                source: z.enum(['client_factory', 'background_isolate', 'native_startup', 'webview']),
              })
              .strict(),
          )
          .max(50)
          .default([]),
      })
      .strict()
      .optional(),
    monkeyProfiles,
    monkeyDefaults: monkeyDefaults.optional(),
    monkeyLive: monkeyLivePolicy.optional(),
    monkeyIgnoreTargets: monkeyIgnoreTargets.optional(),
    loginProfiles: z.record(id, loginProfile).optional(),
    reportAssertionValues: z.boolean().default(false),
    reportScreenshots: z.union([z.boolean(), z.enum(['case_end', 'failure'])]).optional(),
    suites: z
      .array(
        z
          .object({
            id,
            fixture: id.optional(),
            loginProfile: id.optional(),
            webState: z.enum(['isolated', 'continuous']).optional(),
            betweenCases: z.enum(['auto', 'hot_restart', 'ui_reset', 'host_reset', 'reuse']).default('auto'),
            isolation: suiteIsolation.optional(),
            commonScenes: z.array(id).max(20).default([]),
            cases: z
              .array(
                z.union([
                  id,
                  z
                    .object({
                      testId: id,
                      fixture: id.optional(),
                      loginProfile: id.optional(),
                      delayMs: z.number().int().min(0).max(5000).default(0),
                      permissions: z.record(id, z.enum(['granted', 'denied'])).default({}),
                      systemPermission: permissionPlanSchema.optional(),
                    })
                    .strict(),
                ]),
              )
              .min(1)
              .max(100),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();
const safeMessage = (error: unknown) =>
  error instanceof TestError || error instanceof AutomationError
    ? error.message
    : '独立运行环境出错；核对 Flutter SDK、设备及配置。';

export async function autoMigrateTests(workspace: string) {
  const root = join(workspace, '.flutter-pilot');
  try {
    if (directoryMode(root)) {
      if (!(await readText(root, 'tests/index.json')))
        throw new TestError('INVALID_TEST_FILE', '已有 tests 目录缺少 index.json，请先核对目录内容');
      return;
    }
    if (
      (await readText(root, 'tests.keep-legacy')) !== undefined ||
      (await readText(root, 'tests.json', 64 * 1024 * 1024)) === undefined
    )
      return;
    await migrateTests(workspace, 'apply');
  } catch (error) {
    const reason =
      error instanceof TestError
        ? error.message
        : error instanceof z.ZodError
          ? '套件字段 ' + error.issues[0]?.path.join('.') + ' 校验失败'
          : error instanceof SyntaxError
            ? 'JSON 语法错误'
            : '请检查文件权限、容量、测试入口和资源引用';
    return (
      '测试用例自动迁移失败。' +
      reason +
      '。请让 Agent 检查 .flutter-pilot/tests.json 和 suites.json，按现有 Scene action 修复 v2/v3 引用并保留用例 ID、夹具及断言。运行 pilot-debug migrate-tests --mode preview 校验，再用 --mode apply 迁移，完成后刷新。'
    );
  }
}
const limit = 2 * 1024 * 1024;
export async function migrateTests(workspace: string, mode: 'preview' | 'apply' | 'rollback') {
  const root = join(await realpath(workspace), '.flutter-pilot');
  const store = new SceneStore(root, join(root, '.debug-center-cache'));
  const hasScenes = !!(await readText(root, 'scenes/index.json'));
  const migrate = () =>
    migrateStorage(root, mode, async (raw, suites) => {
      const doc = JSON.parse(raw);
      const actions = new Map<string, string[]>();
      const validScenes = new Set<string>();
      if (hasScenes) {
        for (let offset = 0; ; offset += 200) {
          const page = store.listScenes({ offset, limit: 200 });
          for (const scene of page.scenes) {
            const detail = store.getScene(scene.id);
            if (detail.health === 'error') continue;
            validScenes.add(scene.id);
            for (const { id } of detail.actions) {
              const refs = actions.get(id) ?? [];
              refs.push(scene.id);
              actions.set(id, refs);
            }
          }
          if (offset + 200 >= page.total) break;
        }
      }
      if ((doc?.version === 1 || doc?.version === 2) && Array.isArray(doc.tests)) {
        for (const [index, test] of doc.tests.entries()) {
          for (const part of [test, ...(Array.isArray(test?.setup) ? test.setup : [])]) {
            if (!part?.workflowId) continue;
            const matches = actions.get(part.workflowId);
            if (matches?.length !== 1 || part.action)
              throw new TestError(
                'INVALID_TEST',
                'tests.' + index + ' 的 workflowId 无法唯一映射到已验证的 Scene action',
              );
            part.action = { sceneId: matches[0], actionId: part.workflowId };
            delete part.workflowId;
          }
        }
        doc.version = 2;
      }
      const parsed = validateTestDocument(doc);
      for (const test of parsed.tests)
        for (const ref of testActionReferences(test))
          if (!actions.get(ref.actionId)?.includes(ref.sceneId))
            throw new TestError('INVALID_TEST', '用例 ' + test.id + ' 引用的 Scene action 缺失或不可用');
      const converted = JSON.stringify(doc);
      const referenced = new Set(
        parsed.tests.flatMap((test) => (test.sceneId && !test.sceneId.includes('${') ? [test.sceneId] : [])),
      );
      if (suites !== undefined) {
        const { config } = await readDebugProject(workspace, { file: 'tests.json', raw: converted });
        for (const id of [...config.commonScenes, ...config.suites.flatMap((s) => s.commonScenes)])
          referenced.add(id);
      }
      for (const id of referenced)
        if (!validScenes.has(id))
          throw new TestError('INVALID_SCENE', '测试环境 Scene ' + id + ' 缺失或不可用');
      return converted;
    });
  if (mode === 'rollback') return new SceneFiles(root).locked(migrate);
  if (hasScenes) return store.withFreshCatalogue(migrate);
  return mode === 'preview' ? migrate() : new SceneFiles(root).locked(migrate);
}
export function executionContextHash(config: z.infer<typeof spec>, suiteId?: string, testId?: string) {
  const { suites, ...launch } = config;
  const context = suiteId
    ? suites.find((s) => s.id === suiteId)
    : suites.flatMap(({ cases, commonScenes }) =>
        cases
          .filter((item) => (typeof item === 'string' ? item : item.testId) === testId)
          .map((item) => ({ item, commonScenes })),
      );
  return hash(JSON.stringify([launch, context]));
}
async function resolveOfflineLaunch(root: string, config: z.infer<typeof spec>, explicitEntry: boolean) {
  if (!['offline_ui', 'vm_mock'].includes(config.runtime) || (explicitEntry && !config.launchConfiguration))
    return config;
  const raw = await readText(root, '.vscode/launch.json', 1024 * 1024);
  const errors: ParseError[] = [];
  const profiles = raw ? parseJsonc(raw, errors, { allowTrailingComma: true })?.configurations : undefined;
  if (errors.length) throw new TestError('INVALID_LAUNCH', '无法解析 .vscode/launch.json。');
  const choices = appLaunchConfigurations(profiles, root);
  const name = config.launchConfiguration ?? (choices.length === 1 ? choices[0].name : undefined);
  if (!name) {
    if (choices.length > 1)
      throw new TestError(
        'LAUNCH_AMBIGUOUS',
        '检测到多个 Flutter Debug 启动项，请在 launchConfiguration 指定名称。',
      );
    return config;
  }
  if (!choices.some((choice) => choice.name === name))
    throw new TestError('INVALID_LAUNCH', '指定的 Flutter Debug 启动项不存在或不支持。');
  const profile = appLaunchConfiguration(profiles, root, name);
  const unsupported = [
    'args',
    'env',
    'envFile',
    'programArgs',
    'vmAdditionalArgs',
    'preLaunchTask',
    'postDebugTask',
  ].filter((key) => {
    const value = profile[key];
    return (
      value != null &&
      (!Array.isArray(value) || value.length > 0) &&
      (typeof value !== 'object' || Object.keys(value).length > 0)
    );
  });
  if (unsupported.length || (profile.toolArgs !== undefined && !Array.isArray(profile.toolArgs)))
    throw new TestError('INVALID_LAUNCH', '启动项包含独立运行器未支持的环境、任务或参数。');
  const device = config.device ?? profile.deviceId;
  if (
    device !== undefined &&
    (typeof device !== 'string' || device.includes('${') || !validLaunchDeviceId(device))
  )
    throw new TestError('INVALID_LAUNCH', '启动项需要明确的原生设备 ID。');
  const expand = (value: unknown, fallback: string) =>
    typeof value === 'string' ? value.replaceAll('${workspaceFolder}', root) : fallback;
  const flutterRoot = resolve(root, expand(profile.cwd, config.flutterRoot));
  const entry = resolve(flutterRoot, expand(profile.program, config.entry));
  const dartDefines: Record<string, string> = Object.create(null);
  let flavor: string | undefined;
  const args = Array.isArray(profile.toolArgs) ? profile.toolArgs : [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--flavor' || (typeof arg === 'string' && arg.startsWith('--flavor='))) {
      const value = arg === '--flavor' ? args[++index] : arg.slice('--flavor='.length);
      if (!id.safeParse(value).success || value.includes('${'))
        throw new TestError('INVALID_LAUNCH', '启动项的 flavor 无效。');
      flavor = value;
    } else if (arg === '--dart-define' || (typeof arg === 'string' && arg.startsWith('--dart-define='))) {
      const definition = arg === '--dart-define' ? args[++index] : arg.slice('--dart-define='.length);
      if (
        typeof definition !== 'string' ||
        definition.includes('${') ||
        !/^[A-Za-z_][A-Za-z0-9_]*=/.test(definition)
      )
        throw new TestError('INVALID_LAUNCH', '启动项的 dart-define 无效。');
      const split = definition.indexOf('=');
      const key = definition.slice(0, split);
      dartDefines[key] = definition.slice(split + 1);
    } else {
      throw new TestError('INVALID_LAUNCH', '启动项包含独立运行器未支持的参数，请在测试清单显式配置入口。');
    }
  }
  return spec.parse({
    ...config,
    launchConfiguration: name,
    flutterRoot: relative(root, flutterRoot) || '.',
    entry: relative(flutterRoot, entry),
    device,
    flavor: config.flavor ?? flavor,
    dartDefines: { ...dartDefines, ...config.dartDefines },
  });
}

export async function readDebugProject(
  workspace: string,
  candidate?: { file: DefinitionFile; raw: string },
  cache?: TestRepository,
  options?: { monkey?: boolean },
) {
  const root = await realpath(workspace),
    project = join(root, '.flutter-pilot');
  const indexBefore = directoryMode(project) ? await readText(project, 'tests/index.json') : undefined;
  const manifest =
    candidate?.file === 'suites.json' ? candidate.raw : await configText(project, 'suites.json');
  if (!manifest || (!directoryMode(project) && Buffer.byteLength(manifest) > limit))
    throw new TestError('INVALID_SUITE', '缺少套件清单，或清单超过 2 MiB。');
  const saved = JSON.parse(manifest);
  const monkey = options?.monkey ? await readMonkeySettings(project) : undefined;
  const launch = monkey
    ? {
        ...saved,
        monkeyDefaults: monkey.monkeyDefaults,
        monkeyProfiles: monkey.monkeyProfiles,
        monkeyLive: monkey.monkeyLive,
      }
    : saved;
  const config = await resolveOfflineLaunch(root, spec.parse(launch), saved.entry !== undefined);
  if (
    (config.runtime === 'vm_mock') !== (config.startupPolicy === 'after_attach') ||
    (config.runtime !== 'vm_mock' && config.loginProfiles)
  )
    throw new TestError(
      'INVALID_SUITE',
      'vm_mock 必须显式声明 startupPolicy: after_attach；其他模式不能配置接管策略或 loginProfiles。',
    );
  if (config.runtime === 'strict_mock' && saved.entry === undefined)
    throw new TestError('BOOTSTRAP_REQUIRED', '严格 Mock 需要显式配置已接入启动屏障的 Debug 入口。');
  if (new Set(config.suites.map(({ id }) => id)).size !== config.suites.length)
    throw new TestError('INVALID_SUITE', '套件 ID 重复。');
  for (const suite of config.suites) {
    if (
      suite.webState &&
      (config.runtime !== 'web' || (suite.webState === 'continuous' && (config.webConcurrency ?? 1) > 1))
    )
      throw new TestError('INVALID_SUITE', '连续浏览器状态只支持串行 Web 套件 ' + suite.id);
    if (suite.betweenCases === 'reuse' && (config.runtime !== 'strict_mock' || !suite.isolation))
      throw new TestError('ISOLATION_UNSUPPORTED', 'reuse 需要严格 Mock、恢复动作和只读起点验证。');
    if (suite.isolation?.entryAction && suite.betweenCases !== 'reuse')
      throw new TestError('ISOLATION_UNSUPPORTED', '首次进入动作仅用于 reuse 套件。');
    if (suite.betweenCases === 'ui_reset' && (config.runtime !== 'offline_ui' || !suite.isolation))
      throw new TestError(
        'ISOLATION_UNSUPPORTED',
        `套件 ${suite.id} 的 UI 恢复需要离线启动配置、恢复动作和起点验证。`,
      );
    if (suite.betweenCases === 'host_reset' && config.runtime !== 'strict_mock')
      throw new TestError('ISOLATION_UNSUPPORTED', `套件 ${suite.id} 的宿主清理需要严格 Mock 启动配置。`);
  }
  const wsReplyRules = config.network?.wsReplyRules ?? [];
  if (new Set(wsReplyRules).size !== wsReplyRules.length)
    throw new TestError('INVALID_SUITE', 'WS 应答规则 ID 重复。');
  const channels = config.network?.channels ?? [];
  if (
    new Set(channels.map(({ id }) => id)).size !== channels.length ||
    channels.some(({ id }) => ['http', 'ws'].includes(id))
  )
    throw new TestError('INVALID_SUITE', '网络通道 ID 重复，http 和 ws 保留给内置探针。');
  if (config.isolatedHost) {
    if (config.runtime !== 'strict_mock')
      throw new TestError('INVALID_SUITE', '隔离宿主仅用于 strict_mock。');
    if (
      config.isolatedHost.patches.some((p) => p.suites?.some((id) => !config.suites.some((s) => s.id === id)))
    )
      throw new TestError('INVALID_SUITE', '隔离宿主补丁引用了不存在的套件。');
  }
  const inside = (parent: string, path: string) => {
    const local = relative(parent, path);
    return local !== '..' && !local.startsWith(`..${sep}`) && !isAbsolute(local);
  };
  if (isAbsolute(config.flutterRoot) || isAbsolute(config.entry))
    throw new TestError('INVALID_SUITE', 'Flutter 工作目录和测试入口必须位于项目内。');
  const flutterRoot = await realpath(resolve(root, config.flutterRoot)).catch(() => {
    throw new TestError('INVALID_SUITE', '找不到 Flutter 工作目录，请检查 flutterRoot。');
  });
  if (!inside(root, flutterRoot)) throw new TestError('INVALID_SUITE', 'Flutter 工作目录必须位于项目内。');
  const web = config.runtime === 'web';
  if (!web && (config.webFailureTrace || config.webConcurrency || config.webEngine || config.webViewport))
    throw new TestError('INVALID_SUITE', '浏览器配置仅适用于 Web。');
  let webProfile;
  if (config.webProfile) {
    if (!web) throw new TestError('INVALID_SUITE', 'webProfile 仅用于 Web 批次。');
    const launch = validateLaunchDocument(
      JSON.parse((await readText(project, 'launch.json', 1024 * 1024)) ?? '{}'),
    );
    const selected = launch.profiles.find((p) => p.id === config.webProfile);
    if (
      !selected ||
      selected.type !== 'web' ||
      selected.mockSceneId ||
      !config.webUrl ||
      new URL(selected.url).origin !== new URL(config.webUrl).origin
    )
      throw new TestError('INVALID_SUITE', 'Web 启动项必须存在、与入口同源且由测试接管 Mock。');
    webProfile = selected;
  }
  if (web !== !!config.webUrl) throw new TestError('INVALID_SUITE', 'Web 启动配置需要本地 webUrl。');
  // A generated entry exists only in the prepared copy. Never run preparation for read-only discovery.
  const path = resolve(flutterRoot, config.entry);
  const entry = web
    ? flutterRoot
    : config.isolatedHost
      ? path
      : await realpath(path).catch((error) => {
          if (error.code !== 'ENOENT') throw error;
          throw new TestError(
            'INVALID_SUITE',
            '找不到测试入口 ' +
              config.entry +
              '，请检查 flutterRoot 和 entry。由补丁生成的严格 Mock 入口需配置 isolatedHost。',
          );
        });
  if (!web && (!inside(flutterRoot, entry) || !entry.endsWith('.dart')))
    throw new TestError('INVALID_SUITE', '测试入口必须是 Flutter 工作目录内的 Dart 文件。');
  const local = relative(flutterRoot, entry);
  const tests =
    candidate?.file === 'tests.json'
      ? validateTestDocument(JSON.parse(candidate.raw))
      : await new TestStore(project).read(cache);
  const byId = new Map(tests.tests.map((test) => [test.id, test]));
  for (const suite of config.suites)
    for (const item of suite.cases) {
      const test = byId.get(typeof item === 'string' ? item : item.testId);
      if (!test)
        throw new TestError(
          'INVALID_SUITE',
          `套件 ${suite.id} 引用不存在的用例：${typeof item === 'string' ? item : item.testId}。`,
        );
      if (
        config.runtime === 'web' &&
        (suite.betweenCases !== 'auto' ||
          suite.isolation ||
          suite.commonScenes.length ||
          config.commonScenes.length ||
          config.network ||
          (typeof item !== 'string' &&
            (item.systemPermission || Object.keys(item.permissions).length || item.delayMs)))
      )
        throw new TestError('INVALID_SUITE', 'Web 套件不支持该夹具 ' + suite.id + '/' + test.id);
      const profileId = (typeof item === 'string' ? undefined : item.loginProfile) ?? suite.loginProfile;
      if (
        profileId &&
        (config.runtime !== 'vm_mock' ||
          !config.loginProfiles ||
          !Object.hasOwn(config.loginProfiles, profileId) ||
          test.steps?.some((s) => 'runtime' in s) ||
          !test.setup?.length)
      )
        throw new TestError(
          'INVALID_PROFILE',
          '登录配置要求 vm_mock、已定义的身份和首个登录 setup，不能中途重启。',
        );
      const fixture = (typeof item === 'string' ? undefined : item.fixture) ?? suite.fixture;
      if (fixture && (profileId || config.runtime !== 'vm_mock' || test.steps?.some((s) => 'runtime' in s)))
        throw new TestError(
          'INVALID_FIXTURE',
          'Fixture 仅用于 vm_mock，不能同时使用登录动作配置或中途重启。',
        );
      validateSuiteTrigger(item, test);
    }
  if ((directoryMode(project) ? await readText(project, 'tests/index.json') : undefined) !== indexBefore)
    throw new TestError('EDIT_CONFLICT', '读取期间测试库已改变，请刷新。');
  return { root, project, flutterRoot, config, tests, entry: local, webProfile };
}

function validateSuiteTrigger(
  item: z.infer<typeof spec>['suites'][number]['cases'][number],
  test: import('./model').TestCase,
) {
  if (typeof item !== 'string' && item.systemPermission) {
    const { id, trigger } = item.systemPermission;
    if (Object.hasOwn(item.permissions, id))
      throw new TestError('INVALID_SUITE', '同一权限不能同时使用系统交互和模拟夹具。');
    if (trigger !== 'startup' && !test.steps?.some((step) => 'action' in step && step.id === trigger))
      throw new TestError('INVALID_SUITE', '系统权限触发点必须是 startup 或已声明的 v3 action 步骤。');
  }
}

// The form, CLI and MCP share the same project lock, validation and atomic write.
export async function saveTestCase(
  workspace: string,
  definition: unknown,
  revision?: string,
  version?: 2 | 3,
) {
  const root = join(await realpath(workspace), '.flutter-pilot');
  if (!(await readText(root, 'scenes/index.json')))
    throw new TestError('INVALID_SCENE', '缺少 Scene 目录清单。');
  const scenes = new SceneStore(root, join(root, '.debug-center-cache'));
  return scenes.withFreshCatalogue(async () => {
    const library = await prepareCaseLibrary(root, version ?? 2);
    if (version !== undefined && version !== library.data.testVersion)
      throw new TestError('INVALID_TEST', '用例版本和清单不一致。');
    const [test] = validateTestDocument({ version: library.data.testVersion, tests: [definition] }).tests;
    const suites = library.data.launch ? await configText(root, 'suites.json') : undefined;
    if (suites) {
      const config = spec.parse(JSON.parse(suites));
      for (const suite of config.suites)
        for (const member of suite.cases) {
          if (typeof member !== 'string' && member.testId === test.id) validateSuiteTrigger(member, test);
        }
    }
    for (const ref of testActionReferences(test)) await scenes.getAction(ref.sceneId, ref.actionId);
    if (test.sceneId && !test.sceneId.includes('${') && scenes.getScene(test.sceneId).health === 'error')
      throw new TestError('INVALID_SCENE', '测试环境 Scene 不可用。');
    return writeCase(root, library, definition as { id: string }, revision);
  });
}

// Connected tests need the catalogue only. Never resolve or build a separate launch entry here.
export async function readQuickProject(project: string) {
  const before = directoryMode(project) ? await readText(project, 'tests/index.json') : undefined;
  const raw = await configText(project, 'suites.json');
  if (!raw) throw new TestError('INVALID_SUITE', '缺少套件清单。');
  const config = spec.parse(JSON.parse(raw));
  const tests = await new TestStore(project).read();
  if ((directoryMode(project) ? await readText(project, 'tests/index.json') : undefined) !== before)
    throw new TestError('EDIT_CONFLICT', '目录已变化，请重新读取。');
  const ids = new Set(tests.tests.map((test) => test.id));
  if (
    new Set(config.suites.map((s) => s.id)).size !== config.suites.length ||
    config.suites.some((s) => s.cases.some((item) => !ids.has(typeof item === 'string' ? item : item.testId)))
  )
    throw new TestError('INVALID_SUITE', '套件 ID 重复或引用了不存在的用例。');
  return { config, tests };
}

export async function listTestDefinitions(workspace: string, offset: number, limit?: number) {
  const root = join(await realpath(workspace), '.flutter-pilot');
  const before = directoryMode(root) ? await readText(root, 'tests/index.json') : undefined;
  const [page, raw] = await Promise.all([
    new TestStore(root).page(offset, limit),
    configText(root, 'suites.json'),
  ]);
  // Listing does not need a runnable launch configuration.
  const suites = raw ? spec.shape.suites.parse(JSON.parse(raw).suites) : [];
  if ((directoryMode(root) ? await readText(root, 'tests/index.json') : undefined) !== before)
    throw new TestError('EDIT_CONFLICT', '目录已变化，请重读。');
  return {
    totalSuites: suites.length,
    totalTests: page.totalTests,
    suites: suites.slice(offset, limit === undefined ? undefined : offset + limit),
    tests: page.tests.map(({ id, name, groupId, tags }, i) => ({
      id,
      name,
      groupId,
      tags,
      revision: page.revisions[i],
    })),
  };
}

export async function readDebugDefinitions(workspace: string) {
  const root = join(await realpath(workspace), '.flutter-pilot');
  const [tests, suites] = await Promise.all([
    configText(root, 'tests.json'),
    configText(root, 'suites.json'),
  ]);
  if (!tests || !suites) throw new TestError('INVALID_CONFIG', '需要已存在的套件和用例定义。');
  const store = new SceneStore(root, join(root, '.debug-center-cache'));
  await store.load();
  const scenes = [];
  for (let offset = 0; ; offset += 200) {
    const page = store.listScenes({ limit: 200, offset });
    scenes.push(...page.scenes);
    if (scenes.length >= page.total) break;
  }
  const catalogue = scenes.map(({ id, name }) => ({
    id,
    name,
    actions: store.getScene(id).actions.map(({ id, name }) => ({ id, name })),
  }));
  const config = spec.parse(JSON.parse(suites));
  const revisions = (items: unknown[]) =>
    directoryMode(root) ? items.map((item) => hash(JSON.stringify(item))) : undefined;
  return {
    tests: { raw: tests, revision: hash(tests), revisions: revisions(JSON.parse(tests).tests) },
    suites: { value: config.suites, revision: hash(suites), revisions: revisions(JSON.parse(suites).suites) },
    catalogue,
    commonScenes: config.commonScenes,
  };
}

/** Writes only project test definitions; browser edits cannot change the launch entry, SDK, or device. */
export async function updateDebugDefinitions(workspace: string, request: unknown) {
  const root = join(await realpath(workspace), '.flutter-pilot');
  const patch = z
    .discriminatedUnion('file', [
      z
        .object({
          file: z.literal('tests.json'),
          revision: z.string().regex(/^[a-f0-9]{64}$/),
          raw: z.string(),
          resourceId: z.string().optional(),
          documentRevision: z.string().optional(),
        })
        .strict(),
      z
        .object({
          file: z.literal('suites.json'),
          revision: z.string().regex(/^[a-f0-9]{64}$/),
          suites: z.unknown(),
          resourceId: z.string().optional(),
          documentRevision: z.string().optional(),
        })
        .strict(),
    ])
    .parse(request);
  const scenes = new SceneStore(root, join(root, '.debug-center-cache'));
  if (patch.file === 'tests.json' && patch.resourceId !== undefined) {
    const value = JSON.parse(patch.raw);
    if (value?.id !== patch.resourceId || !directoryMode(root))
      throw new TestError('EDIT_CONFLICT', '用例 ID 或存储格式已变化。');
    const saved = await saveTestCase(workspace, value, patch.revision);
    return { ...saved, revision: undefined, documentMatches: false };
  }
  if (!(await readText(root, 'scenes/index.json')))
    throw new TestError('INVALID_SCENE', '缺少 Scene 目录清单。');
  return scenes.withFreshCatalogue(async () => {
    const current = await configText(root, patch.file);
    const conflict = () => new TestError('EDIT_CONFLICT', '定义已被修改，重新读取后再保存。');
    if (!current) throw conflict();
    const other = patch.file === 'tests.json' ? 'suites.json' : 'tests.json';
    const otherBefore = await configText(root, other);
    const doc = JSON.parse(current);
    let raw: string;
    let resourceRevision: string | undefined;
    if (patch.resourceId !== undefined) {
      if (!directoryMode(root)) throw conflict();
      const rows = patch.file === 'tests.json' ? doc.tests : doc.suites;
      const position = rows.findIndex((row: { id: string }) => row.id === patch.resourceId);
      const value = patch.file === 'tests.json' ? JSON.parse(patch.raw) : patch.suites;
      if (
        position < 0 ||
        value?.id !== patch.resourceId ||
        hash(JSON.stringify(rows[position])) !== patch.revision
      )
        throw conflict();
      rows[position] = value;
      resourceRevision = hash(JSON.stringify(value));
      raw = text(doc);
    } else {
      if (hash(current) !== patch.revision) throw conflict();
      raw = patch.file === 'tests.json' ? patch.raw : text({ ...doc, suites: patch.suites });
    }
    if (!directoryMode(root) && Buffer.byteLength(raw) > limit)
      throw new TestError('INVALID_CONFIG', '定义超过 2 MiB。');
    const parsed = await readDebugProject(workspace, { file: patch.file, raw });
    // Reject dangling action or Mock references before the write, but do not load business bodies.
    const environments = new Set([
      ...parsed.config.commonScenes,
      ...parsed.config.suites.flatMap((suite) => suite.commonScenes),
    ]);
    const checked = new Set<string>();
    for (const suite of parsed.config.suites) {
      if (suite.isolation)
        for (const ref of Object.values(suite.isolation)) {
          if (!ref) continue;
          const key = JSON.stringify(ref);
          if (!checked.has(key)) {
            await scenes.getAction(ref.sceneId, ref.actionId);
            checked.add(key);
          }
        }
    }
    for (const test of parsed.tests.tests) {
      for (const ref of testActionReferences(test)) {
        const key = JSON.stringify(ref);
        if (!checked.has(key)) {
          await scenes.getAction(ref.sceneId, ref.actionId);
          checked.add(key);
        }
      }
      if (test.sceneId && !test.sceneId.includes('${')) environments.add(test.sceneId);
    }
    for (const id of environments)
      if (scenes.getScene(id).health === 'error')
        throw new TestError('INVALID_SCENE', '测试环境 Scene ' + id + ' 不可用');
    if (directoryMode(root)) {
      const saved = await saveDirectory(root, patch.file, raw, current, otherBefore);
      return { ...saved, resourceRevision, documentMatches: patch.documentRevision === hash(current) };
    }
    const file = join(root, patch.file),
      temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, raw, { mode: 0o600, flag: 'wx' });
      if ((await configText(root, patch.file)) !== current || (await configText(root, other)) !== otherBefore)
        throw new TestError('EDIT_CONFLICT', '定义已被修改，重新读取后再保存。');
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
    return { revision: hash(raw) };
  });
}

const bootstrap = 'ext.flutterPilot.bootstrap';
const sdkCommand = promisify(execFile);
function debugAutomation(resources: string) {
  return new AutomationRuntime({
    root: join(homedir(), '.flutter-pilot', 'debug-automation'),
    resources: join(resources, 'automation'),
  });
}
export async function prepareDebugPermissions(resources: string, signal?: AbortSignal) {
  const runtime = debugAutomation(resources);
  try {
    return await runtime.setup(signal);
  } finally {
    await runtime.dispose();
  }
}
async function probeDevice(flutter: string, root: string, device: string, signal: AbortSignal) {
  const options = { cwd: root, signal, timeout: 30000, maxBuffer: 1024 * 1024, env: flutterProcessEnv() };
  try {
    const findDevice = async (seconds: number) => {
      const devices = await sdkCommand(
        flutter,
        ['devices', '--machine', `--device-timeout=${seconds}`],
        options,
      );
      return JSON.parse(devices.stdout).find(
        (row: { id?: string }) => row.id?.toLowerCase() === device.toLowerCase(),
      );
    };
    // A booted simulator is normally already discoverable. Allow the full scan for slower devices.
    const simulator = /^[a-f0-9-]{36}$/i.test(device);
    const [initial, sdk] = await Promise.all([
      findDevice(simulator ? 1 : 6),
      sdkCommand(flutter, ['--version', '--machine'], options),
    ]);
    const target = simulator && !initial ? await findDevice(6) : initial;
    if (!target?.isSupported || !target.capabilities?.hotRestart)
      throw new TestError('DEVICE_UNAVAILABLE', '未找到指定的精确设备 ID，或设备不支持 Debug 热重启。');
    const version = JSON.parse(sdk.stdout);
    return {
      sdk: String(version.frameworkVersion ?? ''),
      dart: String(version.dartSdkVersion ?? ''),
      platform: String(target.targetPlatform ?? ''),
      system: String(target.sdk ?? ''),
      emulator: target.emulator === true,
      deviceId: String(target.id),
    };
  } catch (error) {
    if (error instanceof TestError) throw error;
    const detail = commandFailureDetail(error);
    throw new TestError(
      'SDK_PREFLIGHT_FAILED',
      detail
        ? `Flutter SDK 或设备枚举失败：${detail}`
        : 'Flutter SDK 或设备枚举失败；检查 SDK 路径和设备连接。',
    );
  }
}

async function captureInstalledBuild(platform: string, device: string, appId: string, signal: AbortSignal) {
  const options = { signal, timeout: 15000, maxBuffer: 64 * 1024 };
  if (platform === 'ios') {
    const app = (
      await sdkCommand('xcrun', ['simctl', 'get_app_container', device, appId, 'app'], options)
    ).stdout.trim();
    const executable = (
      await sdkCommand(
        '/usr/libexec/PlistBuddy',
        ['-c', 'Print CFBundleExecutable', join(app, 'Info.plist')],
        options,
      )
    ).stdout.trim();
    if (!/^[A-Za-z0-9_. -]+$/.test(executable) || executable === '.' || executable === '..')
      throw new Error('Invalid executable name');
    const artifacts: Record<string, string> = {};
    for (const [label, path] of [
      ['nativeExecutable', executable],
      ['flutterFramework', 'Frameworks/App.framework/App'],
      ['dartKernel', 'Frameworks/App.framework/flutter_assets/kernel_blob.bin'],
    ] as const) {
      const digest = createHash('sha256');
      for await (const chunk of createReadStream(join(app, path), { signal })) digest.update(chunk);
      artifacts[label] = digest.digest('hex');
    }
    return { status: 'captured' as const, method: 'ios-executables-and-kernel' as const, artifacts };
  }
  const sdk =
    process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? join(homedir(), 'Library', 'Android', 'sdk');
  const adb = join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
  const paths = (await sdkCommand(adb, ['-s', device, 'shell', 'pm', 'path', appId], options)).stdout
    .trim()
    .split(/\r?\n/);
  const artifacts: Record<string, string> = {};
  if (paths.length > 64) throw new Error('Too many Android packages');
  for (const [index, path] of paths.sort().entries()) {
    const apk = /^package:(\/[A-Za-z0-9._/+=~-]+\.apk)$/.exec(path)?.[1];
    if (!apk) throw new Error('Invalid package path');
    const digest = /^([a-f0-9]{64})\s/.exec(
      (await sdkCommand(adb, ['-s', device, 'shell', 'sha256sum', apk], options)).stdout,
    )?.[1];
    if (!digest) throw new Error('No package digest');
    artifacts[`apk${index + 1}`] = digest;
  }
  return { status: 'captured' as const, method: 'android-installed-apks' as const, artifacts };
}

async function simulatorPid(device: string, appId: string) {
  const { stdout } = await sdkCommand('xcrun', ['simctl', 'spawn', device, 'launchctl', 'list'], {
    timeout: 15000,
  });
  const jobs = stdout
    .split('\n')
    .map((row) => row.trim().split(/\s+/))
    .filter(([, , label]) => label === appId || label?.startsWith(`UIKitApplication:${appId}[`));
  const pids = jobs
    .map(([value]) => Number(value))
    .filter((value) => Number.isSafeInteger(value) && value > 0);
  if (pids.length > 1) throw new TestError('APP_ID_AMBIGUOUS', '模拟器上运行的 App PID 不唯一。');
  return pids[0];
}
async function confirmSimulatorStop(owner: { device: string; appId: string; pid: number }) {
  const running = await simulatorPid(owner.device, owner.appId);
  if (!running) return;
  if (running !== owner.pid)
    throw new TestError('APP_OWNERSHIP_LOST', '模拟器上的 App PID 已变化，不终止其他会话。', true);
  await sdkCommand('xcrun', ['simctl', 'terminate', owner.device, owner.appId], { timeout: 15000 });
  if (await simulatorPid(owner.device, owner.appId))
    throw new TestError('APP_STOP_UNCONFIRMED', '模拟器上的 App 停止未确认。', true);
}

const text = (value: unknown) => JSON.stringify(value, null, 2);
async function save(file: string, value: string) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, value, { mode: 0o600, flag: 'wx' });
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true });
  }
}
export interface DebugCaseReport {
  performance?: {
    restartMs?: number;
    initializeMs?: number;
    probeMs?: number;
    firstUiMs?: number;
    firstInputMs?: number;
    screenshotsMs?: number;
    restoreMs?: number;
    verifyMs?: number;
  };
  isolationMode?: 'cold_start' | 'hot_restart' | 'ui_reset' | 'host_reset' | 'reuse';
  suiteId?: string;
  testId: string;
  status: TestRun['status'] | 'skipped';
  generation?: number;
  consoleSummary?: Record<string, number>;
  failureTrace?: string;
  browserTarget?: { runtimeId: string; pageId: string; generation: number };
  occurrence: string;
  caseHash?: string;
  contextHash?: string;
  sceneHash?: string;
  skippedReason?: string;
  permissionFixture?: Record<string, 'granted' | 'denied'>;
  systemPermission?: PermissionReceipt;
  login?: 'reused' | 'logged_in';
  http?: { requests: number; mocked: number; transport: 'loopback-only' | 'after_attach' };
  ws?: { connections: number; messages: number; transport: 'loopback-only' | 'after_attach' };
  network?: {
    generation: number;
    channels: Array<{
      id: string;
      source: string;
      required: boolean;
      status: 'verified' | 'host_attested' | 'missing';
    }>;
    blockedEgress?: number;
    coverage: 'registered-transports-only';
  };
  screenshots?: DebugScreenshot[];
  screenshotCount?: number;
  skippedScreenshots?: number;
  run?: TestRun;
}
export interface DebugBatchReport {
  id: string;
  status: 'running' | 'passed' | 'failed' | 'error' | 'uncertain' | 'cancelled';
  startedAt: number;
  suiteId?: string;
  suiteIds?: string[];
  activeIndex?: number;
  finishedAt?: number;
  device: string;
  coldStarts: number;
  startup?: {
    validationMs: number;
    deviceMs?: number;
    launchMs?: number;
    connectMs?: number;
    setupMs?: number;
  };
  environment?: Awaited<ReturnType<typeof probeDevice>> & {
    entryDigest: string;
    locale?: string;
    appId?: string;
    gitCommit?: string;
    installedBuild?: Awaited<ReturnType<typeof captureInstalledBuild>> | { status: 'unavailable' };
  };
  configHash: string;
  projectKey: string;
  cases: DebugCaseReport[];
  failure?: string;
  failureCode?: string;
  cleanupFailures?: string[];
  cleanup?:
    'browser_confirmed' | 'machine_confirmed' | 'simulator_confirmed' | 'session_detached' | 'unconfirmed';
}

export function debugSelection(
  config: Awaited<ReturnType<typeof readDebugProject>>['config'],
  tests: Awaited<ReturnType<typeof readDebugProject>>['tests'],
  selection: { subset?: BatchSubset; suiteIds?: string[]; suite?: string; testId?: string },
) {
  const asCase = (
    item: (typeof config.suites)[number]['cases'][number],
    suite?: (typeof config.suites)[number],
  ) => ({
    ...(typeof item === 'string'
      ? { testId: item, delayMs: 0, permissions: {}, systemPermission: undefined }
      : { ...item, systemPermission: item.systemPermission }),
    fixture: (typeof item === 'string' ? undefined : item.fixture) ?? suite?.fixture,
    loginProfile: (typeof item === 'string' ? undefined : item.loginProfile) ?? suite?.loginProfile,
    commonScenes: suite?.commonScenes ?? [],
    suiteId: suite?.id,
    isolation: suite?.isolation,
    webState: suite?.webState,
    betweenCases: suite?.betweenCases ?? 'auto',
  });
  if (selection.suiteIds !== undefined) {
    const ids = selection.suiteIds;
    if (
      selection.suite ||
      selection.testId ||
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 100 ||
      new Set(ids).size !== ids.length
    )
      throw new TestError('INVALID_SUITE', '批次套件列表无效。');
    const ordered = ids.map((id) => {
      const saved = config.suites.find((s) => s.id === id);
      if (!saved) throw new TestError('INVALID_SUITE', '指定套件不存在。');
      return saved;
    });
    const cases = filteredSuites(ordered, selection.subset).flatMap((saved) =>
      saved.cases.map((item) => asCase(item, saved)),
    );
    return { suite: undefined, cases };
  }
  if (selection.subset !== undefined) throw Error('部分用例选择需要按批次执行。');
  const testId = selection.testId;
  let suite = config.suites.find(({ id }) => id === selection.suite);
  if ((selection.suite && !suite) || (testId && !tests.tests.some(({ id }) => id === testId)))
    throw new TestError('INVALID_SUITE', '指定套件或用例不存在。');
  if (!testId) {
    suite ??= config.suites.length === 1 ? config.suites[0] : undefined;
    if (!suite) throw new TestError('INVALID_SUITE', '请选择一个已保存的测试套件。');
    return { suite, cases: suite.cases.map((item) => asCase(item, suite)) };
  }
  const matches = (suite ? [suite] : config.suites).flatMap((candidate) =>
    candidate.cases.map((item) => asCase(item, candidate)).filter((item) => item.testId === testId),
  );
  if (suite && !matches.length)
    throw new TestError('INVALID_SUITE', `用例 ${testId} 不在套件 ${suite.id} 内。`);
  if (
    matches.some(({ suiteId: _id, ...item }) => {
      const { suiteId: _firstId, ...first } = matches[0];
      const host = config.isolatedHost;
      const patches = (id?: string) => host && selectedPatches(host, new Set(id ? [id] : []));
      return !isDeepStrictEqual(item, first) || !isDeepStrictEqual(patches(_id), patches(_firstId));
    })
  )
    throw new TestError('FIXTURE_AMBIGUOUS', `用例 ${testId} 有多个不同环境；请指定含唯一夹具的套件。`);
  return { suite, cases: [matches[0] ?? asCase(testId)] };
}

export function debugSceneDependencies(
  { config, tests }: Awaited<ReturnType<typeof readDebugProject>>,
  cases: ReturnType<typeof debugSelection>['cases'],
) {
  const caseIds = new Set(cases.map(({ testId }) => testId));
  const selected = tests.tests.filter((item) => caseIds.has(item.id));
  const commonScenes = [...new Set([...config.commonScenes, ...cases.flatMap((item) => item.commonScenes)])];
  const ids = [
    ...new Set([
      ...commonScenes,
      ...cases.flatMap(({ isolation }) =>
        isolation ? Object.values(isolation).flatMap((ref) => (ref ? [ref.sceneId] : [])) : [],
      ),
      ...selected.flatMap((test) => [
        ...testActionReferences(test).map(({ sceneId }) => sceneId),
        ...(test.sceneId ? [test.sceneId] : []),
      ]),
    ]),
  ];
  return { selected, commonScenes, ids };
}

export async function freezeDebugDefinition(
  definition: Awaited<ReturnType<typeof readDebugProject>>,
  cases: ReturnType<typeof debugSelection>['cases'],
  extraSceneIds: string[] = [],
) {
  const { project, config, tests } = definition;
  const { selected, commonScenes, ids } = debugSceneDependencies(definition, cases);
  const cache = await mkdtemp(join(tmpdir(), 'pilot-debug-scenes-'));
  try {
    const allIds = [...new Set([...ids, ...extraSceneIds])];
    const store = new SceneStore(project, cache);
    if (allIds.length && (await readText(project, 'scenes/index.json')) === undefined)
      throw new TestError('INVALID_SCENE', '缺少 Scene v2 根清单。');
    if (allIds.length) await store.load();
    for (const id of allIds) {
      if (id.includes('${'))
        throw new TestError('INVALID_SCENE', '独立批次的 Scene ID 必须在冻结前确定，不能使用运行时模板。');
      store.getScene(id);
    }
    const frozen = allIds.length ? await store.exportPackage(allIds) : { scenes: [] };
    const snapshot: SceneDocument = { version: 1, activeSceneId: null, scenes: frozen.scenes };
    return {
      selected,
      commonScenes,
      snapshot,
      configHash: hash(hash(text({ config, tests, webProfile: definition.webProfile })) + text(snapshot)),
    };
  } finally {
    await rm(cache, { recursive: true, force: true }).catch(() => {});
  }
}

export async function verifyDebugDefinition(
  workspace: string,
  selection: { subset?: BatchSubset; suiteIds?: string[]; suite?: string; testId?: string },
  expected: string,
) {
  const project = await readDebugProject(workspace);
  const { cases } = debugSelection(project.config, project.tests, selection);
  const { configHash } = await freezeDebugDefinition(project, cases);
  return { matches: configHash === expected, configHash };
}

async function projectFlutter(root: string) {
  const raw = await readText(root, '.fvmrc', 65536);
  if (!raw) return 'flutter';
  const version = JSON.parse(raw).flutter;
  if (typeof version !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9.+_-]*$/.test(version)) return 'flutter';
  for (const path of [
    join(root, '.fvm', 'flutter_sdk', 'bin', 'flutter'),
    join(homedir(), 'fvm', 'versions', version, 'bin', 'flutter'),
  ]) {
    if (await realpath(path).catch(() => undefined)) return path;
  }
  return 'flutter';
}

export async function resolveDebugDevice(device?: string, signal?: AbortSignal) {
  if (device === undefined && process.platform === 'darwin') {
    try {
      return await findBootedTestSimulator(signal);
    } catch {
      signal?.throwIfAborted();
      throw new TestError(
        'DEVICE_REQUIRED',
        '请启动唯一的「Flutter Pilot Test」模拟器，或指定精确测试设备 ID。',
      );
    }
  }
  if (!device || !validLaunchDeviceId(device) || device.toLowerCase() === 'all')
    throw new TestError('DEVICE_REQUIRED', '请指定一个支持热重启的 Debug 设备 ID。');
  return device;
}

export async function inspectMonkeyDevice(
  definition: Awaited<ReturnType<typeof readDebugProject>>,
  device: string,
  nativeLifecycle: boolean,
  signal = AbortSignal.timeout(35000),
) {
  const { config, root, flutterRoot } = definition;
  const info = await probeDevice(
    config.flutterBin ?? (await projectFlutter(root)),
    flutterRoot,
    device,
    signal,
  );
  const platform =
    info.platform === 'ios' ? 'ios' : info.platform.startsWith('android') ? 'android' : undefined;
  if (
    !platform ||
    !info.emulator ||
    (platform === 'android' && config.bridgeHost && config.bridgeHost !== '10.0.2.2')
  )
    throw new TestError(
      'BRIDGE_UNREACHABLE',
      'Flutter Monkey 需要兼容严格 Mock 回环的专用 iOS 或 Android 模拟器。',
    );
  if (platform === 'ios') {
    try {
      await requireTestSimulator(info.deviceId, signal);
    } catch (error) {
      signal.throwIfAborted();
      throw new TestError('TEST_SIMULATOR_REQUIRED', (error as Error).message);
    }
  }
  if (nativeLifecycle) {
    if (!(platform === 'android' ? (config.androidAppId ?? config.appId) : config.appId))
      throw new TestError('NATIVE_MONKEY_UNAVAILABLE', '原生 Monkey 操作需要已配置 App ID。');
    const runtime = debugAutomation(join(__dirname, '..', 'resources'));
    try {
      if (!(await runtime.inspect(false)).installed)
        throw new TestError(
          'PERMISSION_UNAVAILABLE',
          '请先运行 pilot-debug prepare-permissions 准备私有 Appium 驱动。',
        );
      await runtime.checkPlatform(platform);
      signal.throwIfAborted();
    } finally {
      await runtime.dispose();
    }
  }
  return { platform, deviceId: info.deviceId, sdk: info.sdk, nativeLifecycle };
}

export async function runDebugSuite(options: {
  expectedHash?: string;
  monkey?: MonkeyRuntime;
  definition?: Awaited<ReturnType<typeof readDebugProject>>;
  subset?: BatchSubset;
  continueOnError?: boolean;
  workspace: string;
  suiteIds?: string[];
  suite?: string;
  testId?: string;
  reportDir: string;
  resources: string;
  signal: AbortSignal;
  flutterBin?: string;
  device?: string;
  onChange?: (report: DebugBatchReport) => void;
  onControl?: (
    control: { next(position: number, occurrence?: string): Promise<boolean> } | undefined,
  ) => void;
  batchId?: string;
}) {
  const definition = options.definition ?? (await readDebugProject(options.workspace));
  const { root, config, tests, entry } = definition;
  let { flutterRoot } = definition;
  const { suite, cases } = debugSelection(config, tests, options);
  const casesById = new Map(tests.tests.map((test) => [test.id, test]));
  if (
    cases.some(({ testId }) => {
      const test = casesById.get(testId);
      return test?.mode === 'real_api' || test?.requiresLogin;
    })
  )
    throw new TestError('TEST_VM_REQUIRED', '真实请求和人工登录请在插件连接已启动的 Flutter App 后运行。');
  const contextHashes = new Map<string, string>();
  const contextHash = (suiteId: string | undefined, testId: string) => {
    const key = suiteId ? `suite:${suiteId}` : `case:${testId}`;
    const existing = contextHashes.get(key);
    if (existing) return existing;
    const digest = executionContextHash(config, suiteId, testId);
    contextHashes.set(key, digest);
    return digest;
  };
  const web = config.runtime === 'web';
  if (options.expectedHash && !web) throw new TestError('EDIT_CONFLICT', '排队期间运行时已改变。');
  const flutter = web ? '' : (options.flutterBin ?? config.flutterBin ?? (await projectFlutter(root)));
  const device = web ? 'chromium' : await resolveDebugDevice(options.device ?? config.device, options.signal);
  const batch: DebugBatchReport = {
    id: options.batchId ?? randomUUID(),
    status: 'running',
    device,
    startedAt: Date.now(),
    coldStarts: 0,
    projectKey: hash(root),
    suiteId: suite?.id,
    suiteIds: options.suiteIds,
    configHash: createHash('sha256').update(text({ config, tests })).digest('hex'),
    cases: cases.map(({ testId, permissions, suiteId }) => ({
      suiteId,
      testId,
      status: 'skipped',
      occurrence: randomUUID(),
      contextHash: contextHash(suiteId ?? suite?.id, testId),
      caseHash: hash(JSON.stringify(casesById.get(testId))),
      permissionFixture: permissions,
    })),
  };
  const dir = join(options.reportDir, batch.id);
  await mkdir(dirname(dir), { recursive: true, mode: 0o700 });
  await mkdir(dir, { mode: 0o700 });
  if (web) {
    const frozen = await freezeDebugDefinition(
      definition,
      cases,
      options.monkey?.config.reset ? [options.monkey.config.reset.sceneId] : [],
    );
    batch.configHash = frozen.configHash;
    const projectLease = options.monkey
      ? undefined
      : new DeviceLease(join(homedir(), '.flutter-pilot', 'test-app-leases'));
    let pending = Promise.resolve();
    const persistWeb = () => {
      const snapshot = structuredClone(batch);
      pending = pending.then(async () => {
        await save(join(dir, 'batch.json'), text(snapshot));
        options.onChange?.(snapshot);
      });
      return pending;
    };
    try {
      await save(
        join(dir, 'definition.json'),
        text({
          version: 1,
          recoveryVersion: 1,
          configHash: batch.configHash,
          suiteId: suite?.id,
          suiteIds: options.suiteIds,
          subset: options.subset,
          testId: options.testId,
        }),
      );
      if (
        (options.expectedHash && options.expectedHash !== frozen.configHash) ||
        (options.monkey && options.monkey.expectedHash !== frozen.configHash)
      ) {
        batch.failure = '排队期间测试或 Scene 已变化，请重新入队。';
        throw new TestError('EDIT_CONFLICT', batch.failure);
      }
      try {
        await projectLease?.acquire(root);
      } catch (error) {
        batch.failure = (error as Error).message;
        throw error;
      }
      options.signal.throwIfAborted();
      await executeWebBatch(
        batch,
        config.webUrl!,
        options.resources,
        root,
        options.signal,
        frozen.snapshot,
        frozen.selected,
        tests.version,
        persistWeb,
        options.continueOnError,
        definition.webProfile,
        config.webViewport,
        dir,
        config.reportScreenshots ?? 'case_end',
        config.webConcurrency,
        new Set(config.suites.filter((s) => s.webState === 'continuous').map((s) => s.id)),
        config.webFailureTrace,
        config.webMaskedDemoScreenshots,
        options.monkey,
      );
    } catch {
      batch.status =
        batch.cleanup === 'unconfirmed' || batch.cases.some((item) => item.status === 'uncertain')
          ? 'uncertain'
          : options.signal.aborted
            ? 'cancelled'
            : 'error';
      batch.failure ??= 'Web 批次执行中断。';
    } finally {
      if (batch.cleanup !== 'unconfirmed') await projectLease?.release();
      delete batch.activeIndex;
      batch.finishedAt = Date.now();
      for (const [i, item] of batch.cases.entries()) {
        if (item.status === 'skipped') item.skippedReason = '此前执行中断';
        await save(join(dir, i + 1 + '.json'), text(item));
        await save(join(dir, i + 1 + '.html'), renderDebugReport(batch, i));
      }
      await save(join(dir, 'report.html'), renderDebugReport(batch));
      await persistWeb();
    }
    return batch;
  }
  // Compare only adjacent successful checkpoints in the same case and runtime.
  const screenDigests = new WeakMap<DebugScreenshot, string>();
  let reportScreenshots: ReturnType<typeof flutterScreenshotPolicy> = false;
  let batchWrites = Promise.resolve();
  const compactReports = cases.length > 100;
  let lastPersist = -Infinity;
  const persist = () => {
    lastPersist = performance.now();
    const current = text(compactReports ? summarizeDebugBatch(batch) : batch);
    const write = batchWrites.then(() => save(join(dir, 'batch.json'), current));
    batchWrites = write.catch(() => {});
    return write;
  };
  let lastNotification = -Infinity;
  const notify = () => {
    lastNotification = performance.now();
    try {
      options.onChange?.(
        structuredClone(compactReports ? summarizeDebugBatch(batch, batch.activeIndex) : batch),
      );
    } catch {
      /* detached UI */
    }
  };
  await persist();
  notify();
  const leaseId = /^[a-f0-9-]{36}$/i.test(device) ? device.toLowerCase() : device;
  const deviceLock = new DeviceLease(join(homedir(), '.flutter-pilot', 'automation', 'leases'));
  const appLock = new DeviceLease(join(homedir(), '.flutter-pilot', 'test-app-leases'));
  const vm = new VmServiceClient({ timeoutMs: 10000 });
  let runtimeErrorCount = 0;
  const watchRuntime =
    !!options.monkey || [...casesById.values()].some((test) => test.expect.noRuntimeErrors);
  const monkeyDiagnostics: Diagnostic[] = [];
  let unexpectedAppStop = false;
  let runtimeLoss: Diagnostic | undefined;
  let lastError: { text: string; at: number; channel: string } | undefined;
  const runtimeDiagnostic = (text: string, channel: string) => {
    if (ui.runtimeMonitorActive) return;
    for (const line of text.split(/\r?\n/)) {
      if (
        !/RenderFlex overflowed|EXCEPTION CAUGHT BY|Unhandled Exception|setState\(\) called after dispose/i.test(
          line,
        )
      )
        continue;
      const text = diagnosticHash(
        line
          .trim()
          .replace(/^flutter:\s*/i, '')
          .replace(/[═╡╞]+/g, '')
          .trim(),
      );
      const at = performance.now();
      if (lastError?.text === text && lastError.channel !== channel && at - lastError.at < 200) continue;
      lastError = { text, channel, at };
      runtimeErrorCount++;
      monkeyDiagnostic({ kind: 'FLUTTER_ERROR', severity: 'error', fingerprint: text });
    }
  };
  const monkeyObserveRequest = options.monkey && networkMonitor(options.monkey.config);
  const monkeyDiagnostic = (diagnostic: Diagnostic) => {
    if (!options.monkey) return;
    if (monkeyDiagnostics.length >= 256) monkeyDiagnostics.shift();
    monkeyDiagnostics.push(diagnostic);
  };
  let machine!: FlutterMachine;
  let isolated: Awaited<ReturnType<typeof createIsolatedHost>> | undefined;
  const http = new StrictHttp();
  const ui = new VmUiController(vm, {
    templatePath: join(options.resources, 'vm', 'ui.dart.txt'),
    observeIsolateExit: true,
  });
  const automationRuntime = debugAutomation(options.resources);
  let permissionSession: NativeSession | undefined;
  let monkeyLifecycle: ReturnType<typeof deviceLifecycle> | undefined;
  const automation = new AutomationController(automationRuntime, {
    vmExecute: (tool, args) => ui.execute(tool, args),
    vmFrameWait: true,
    vmInvalidate: () => ui.invalidate(),
    vmConnected: () => !!vm.endpoint,
    changed: () => {},
  });
  let snapshot: SceneDocument,
    port: number,
    isolate: string | undefined,
    generation = 0,
    readyRun: string | undefined,
    activeRun: string | undefined;
  let supportsHostReset = false;
  let supportsReuse = false;
  let suspended: { runId: string; generation: string } | undefined;
  let hostCaseClosed = false;
  let locksSafe = true,
    blocked = false,
    saveError: unknown,
    writes = Promise.resolve();
  let index = 0;
  const currentCase = () => {
    const item = cases[index];
    if (!item) throw new TestError('INVALID_TEST', '当前测试用例不存在。');
    return item;
  };
  const currentReport = () => {
    const report = batch.cases[index];
    if (!report) throw new TestError('INVALID_TEST', '当前测试用例缺少对应报告。');
    return report;
  };
  const assertOwnership = async () => {
    if (!(await deviceLock.verify()) || !(await appLock.verify())) {
      locksSafe = false;
      throw new TestError('DEVICE_LEASE_LOST', '本批次设备或 App 租约已丢失，停止派发。', true);
    }
  };
  let androidOwner: { device: string; appId: string; pid: number } | undefined;
  const confirmAndroidStop = async (owner: NonNullable<typeof androidOwner>) => {
    const running = await automationRuntime.androidAppProcess(owner.device, owner.appId);
    if (!running.length) return;
    if (running.length !== 1 || running[0] !== owner.pid)
      throw new TestError('APP_OWNERSHIP_LOST', 'Android App PID 已变化，不终止其他会话。', true);
    const sdk =
      process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? join(homedir(), 'Library/Android/sdk');
    await sdkCommand(
      join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb'),
      ['-s', owner.device, 'shell', 'am', 'force-stop', owner.appId],
      { timeout: 5000 },
    );
    if ((await automationRuntime.androidAppProcess(owner.device, owner.appId)).length)
      throw new TestError('APP_STOP_UNCONFIRMED', 'Android App 停止未确认。', true);
  };
  let simulatorOwner: { device: string; appId: string; pid: number } | undefined;
  const lastReceipt = new Map<number, string>();
  let attachEndpoint: string | undefined;
  const offline = config.runtime === 'offline_ui';
  const attached =
    config.runtime === 'vm_mock' ? new AfterAttach(options.resources, config.readyTimeoutMs) : undefined;
  let lease: FixtureLease | undefined;
  const releaseFixture = async () => {
    if (!lease) return;
    const held = lease;
    lease = undefined;
    await held.close(AbortSignal.timeout(10000));
  };
  let controller: TestController;
  const signal = options.signal;
  const stopping = () => {
    if (activeRun) controller.cancel(activeRun);
  };
  signal.addEventListener('abort', stopping);
  const currentSignal = () => AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  const isolateWithBootstrap = async (until: AbortSignal, prior?: string, extension = bootstrap) => {
    while (!until.aborted) {
      const runtime = await vm.call<{ isolates: { id: string; isSystemIsolate?: boolean }[] }>('getVM');
      const candidates = [];
      for (const { id, isSystemIsolate } of runtime.isolates) {
        if (isSystemIsolate || id === prior) continue;
        const info = await vm
          .call<{ extensionRPCs?: string[] }>('getIsolate', { isolateId: id })
          .catch(() => undefined);
        if (info?.extensionRPCs?.includes(extension)) candidates.push(id);
      }
      if (candidates.length > 1)
        throw new TestError('AMBIGUOUS_ISOLATE', '多个 isolate 注册了测试启动钩子。');
      if (candidates[0]) return candidates[0];
      await delay(50, undefined, { signal: until });
    }
    throw until.reason;
  };
  const bootstrapCall = (op: string, extra?: Record<string, string>, timeoutMs?: number) =>
    vm.call<{
      state: string;
      generation?: string;
      runId?: string;
      channels?: string[];
      blockedEgress?: number;
      residentReset?: boolean;
      residentReuse?: boolean;
      permissionState?: PermissionState;
      locale?: string;
    }>(bootstrap, { isolateId: isolate, op, ...extra }, timeoutMs);
  const supervisePermission = async (
    plan: PermissionPlan,
    trigger: () => Promise<void>,
    until: AbortSignal,
  ) => {
    const session = permissionSession;
    if (!session)
      throw new TestError('PERMISSION_UNAVAILABLE', '当前没有附着到本批次 App 的设备自动化会话。');
    const { platform } = session.binding;
    const owner = async (signal: AbortSignal): Promise<string> =>
      platform === 'ios'
        ? (await session.execute('mobile: activeAppInfo', {}, signal))?.bundleId
        : await session.call('GET', '/appium/device/current_package', undefined, signal);
    const windowOwner = (foreground: string, widgets: Array<{ packageName?: string; visible: boolean }>) => {
      if (platform === 'ios') return foreground;
      // Activity current_package may report the app under the system overlay.
      const owners = [
        ...new Set(
          widgets.flatMap(({ packageName, visible }) =>
            visible && packageName && permissionPackages.has(packageName) ? [packageName] : [],
          ),
        ),
      ];
      return owners.length === 1 ? (owners[0] ?? '') : owners.length > 1 ? '' : foreground;
    };
    await handleSystemPermission(
      plan,
      {
        platform,
        read: async (signal) => {
          signal.throwIfAborted();
          const status = (await bootstrapCall('permission', { permission: plan.id })).permissionState;
          signal.throwIfAborted();
          return status ?? 'unsupported';
        },
        observe: async (signal) => {
          const first = await owner(signal);
          const frame = await session.snapshot(signal, true);
          const last = await owner(signal);
          const stable = first === last;
          const expected = plan[platform]!;
          const confirmed = stable ? windowOwner(first, frame.widgets) : '';
          const system =
            platform === 'ios' ? confirmed === 'com.apple.springboard' : permissionPackages.has(confirmed);
          const label = (node: { text?: string; semantics?: string }, value: string) =>
            [node.text, node.semantics].includes(value);
          return {
            owner: confirmed,
            nodes: frame.widgets,
            debug: {
              owner: stable ? (system ? 'system' : 'other') : 'changed',
              alerts: frame.widgets.filter(({ type }) => type === 'XCUIElementTypeAlert').length,
              titleMatched: frame.widgets.some(({ text, semantics }) =>
                [text, semantics].some((value) => matchesPermissionTitle(value, expected.title, platform)),
              ),
              choicesMatched: [expected.allow, expected.deny].filter((choice) =>
                frame.widgets.some((node) =>
                  platform === 'ios' ? label(node, choice) : node.resourceId?.endsWith(`:id/${choice}`),
                ),
              ).length,
            },
          };
        },
        click: async (observation, button, signal) => {
          const frame = await session.snapshot(signal, true);
          if (
            !frame.widgets.some(({ ref }) => ref === button.ref) ||
            windowOwner(await owner(signal), frame.widgets) !== observation.owner
          )
            throw new TestError('PERMISSION_DIALOG_CHANGED', '系统弹窗在点击前已变化。');
          const target = await session.element(button, signal);
          signal.throwIfAborted();
          await session.call('POST', `/element/${target}/click`, {}, signal);
        },
        update: (receipt) => {
          currentReport().systemPermission = receipt;
          changed();
        },
      },
      trigger,
      until,
    );
  };
  let requiresWs = false;
  let bridgeHost: '127.0.0.1' | '10.0.2.2' = '127.0.0.1';
  const initialize = async (runId: string, until: AbortSignal, prior?: string, resident = false) => {
    if (!resident) isolate = await isolateWithBootstrap(until, prior);
    until.throwIfAborted();
    hostCaseClosed = false;
    const targetGeneration = String(++generation);
    // Compile the UI anchor concurrently with bootstrap. Commands join the same queue.
    const metrics = currentReport().performance!;
    const probeStart = performance.now();
    void ui.probe().then(() => {
      metrics.probeMs ??= Math.round(performance.now() - probeStart);
    });
    const result = await bootstrapCall('prepare', {
      runId,
      generation: targetGeneration,
      url: `http://${bridgeHost}:${port}/fixture`,
      token: http.token!,
      permissions: JSON.stringify(currentCase().permissions),
      wsEnabled: String(requiresWs),
      ...(suspended ? { resume: 'true' } : {}),
    });
    supportsHostReset = result.residentReset === true;
    supportsReuse = result.residentReuse === true;
    if (currentCase().betweenCases === 'reuse' && !supportsReuse) {
      blocked = true;
      throw new TestError('ISOLATION_UNSUPPORTED', '宿主未注册 residentReuse，不能保留业务页面。');
    }
    suspended = undefined;
    if (!['preparing', 'adapter_ready'].includes(result.state))
      throw new TestError('BOOTSTRAP_REFUSED', '测试入口未接受本轮环境。');
    while (!until.aborted) {
      const state = await bootstrapCall('status');
      until.throwIfAborted();
      if (state.state === 'error') throw new TestError('BOOTSTRAP_FAILED', '宿主 App 初始化失败。');
      if (['adapter_ready', 'ready'].includes(state.state)) {
        if (state.generation !== targetGeneration || state.runId !== runId)
          throw new TestError('BOOTSTRAP_MISMATCH', '启动握手代次或用例 ID 不匹配。');
        if (batch.environment && state.locale && /^[A-Za-z0-9_.@-]{1,70}$/.test(state.locale))
          batch.environment.locale = state.locale;
        const known = new Set(state.channels ?? []);
        const custom = config.network?.channels ?? [];
        const network: NonNullable<DebugCaseReport['network']> = {
          generation,
          coverage: 'registered-transports-only',
          blockedEgress: state.blockedEgress,
          channels: [
            {
              id: 'http',
              source: 'loopback_probe',
              required: true,
              status: known.has('http') && http.verified ? 'verified' : 'missing',
            },
            ...(requiresWs
              ? [
                  {
                    id: 'ws',
                    source: 'loopback_probe',
                    required: true,
                    status:
                      known.has('ws') && http.ws.verified ? ('verified' as const) : ('missing' as const),
                  },
                ]
              : []),
            ...custom.map(({ id, source, required }) => ({
              id,
              source,
              required: required || !!options.monkey,
              status:
                known.has(id) && http.channelVerified(id)
                  ? ('verified' as const)
                  : known.has(id)
                    ? ('host_attested' as const)
                    : ('missing' as const),
            })),
          ],
        };
        currentReport().network = network;
        if (options.monkey && (typeof state.blockedEgress !== 'number' || state.blockedEgress > 0))
          throw new TestError('EGRESS_BLOCKED', '未能确认 Flutter 业务启动前的夹具出网状态。');
        const missing = network.channels
          .filter(({ required, status }) => required && status !== 'verified')
          .map(({ id }) => id);
        if (missing.length)
          throw new TestError('CHANNEL_MISSING', `必需测试通道未就绪：${missing.join(', ')}。`);
        if (state.state === 'adapter_ready') {
          const startBusiness = async () => {
            const started = await bootstrapCall('start', {
              requiredChannels: JSON.stringify(
                network.channels.filter(({ required }) => required).map(({ id }) => id),
              ),
            });
            if (!['starting', 'ready'].includes(started.state))
              throw new TestError('BOOTSTRAP_REFUSED', '宿主拒绝启动业务。');
          };
          const plan = currentCase().systemPermission;
          if (!prior && plan?.trigger === 'startup') await supervisePermission(plan, startBusiness, until);
          else if (plan?.trigger === 'startup' && !currentReport().systemPermission)
            await supervisePermission(plan, startBusiness, until);
          else await startBusiness();
        } else {
          http.ready();
          readyRun = runId;
          return;
        }
      }
      await delay(50, undefined, { signal: until });
    }
    throw until.reason;
  };
  type Isolation = z.infer<typeof suiteIsolation>;
  type Case = (typeof cases)[number];
  const canReuse = (previous: Case | undefined, next: Case) =>
    !!previous &&
    previous.suiteId === next.suiteId &&
    next.betweenCases !== 'hot_restart' &&
    !!next.isolation;
  const isolationPlans = new Map<string, ReturnType<typeof compileSceneAction>>();
  const isolationKey = (ref: z.infer<typeof actionRef>) => `${ref.sceneId}/${ref.actionId}`;
  const validateIsolation = (isolation: Isolation) => {
    for (const [field, ref] of Object.entries(isolation)) {
      if (!ref) continue;
      const key = isolationKey(ref);
      const compiled =
        isolationPlans.get(key) ?? compileSceneAction(snapshot, ref.sceneId, ref.actionId, {}, 'flutter');
      if (
        compiled.steps.some(({ tool, args }) => {
          if ((tool === 'hide_keyboard' || tool === 'navigate') && field !== 'verifyAction') return false;
          const selector = args.selector as { source?: string; key?: unknown } | undefined;
          return (
            !selector ||
            selector.source !== 'flutter' ||
            selector.key === undefined ||
            (field === 'verifyAction' && tool !== 'wait_for_widget')
          );
        })
      )
        throw new TestError(
          'INVALID_ISOLATION',
          '恢复动作须使用 Flutter Key，验证动作只允许等待具体验证状态。',
        );
      isolationPlans.set(key, compiled);
    }
  };
  const runIsolation = async (ref: z.infer<typeof actionRef>, until: AbortSignal) => {
    const guard = new WorkflowController(
      { read: async () => snapshot },
      {
        acquire: async () => {},
        release: async () => {},
        execute: (_owner, tool, args, actionSignal) =>
          automation.execute(tool, { ...args, backend: 'flutter' }, AbortSignal.any([actionSignal, until])),
        changed: () => {},
      },
    );
    until.throwIfAborted();
    const run = await guard.start(ref.sceneId, ref.actionId, {}, 'flutter');
    const cancel = () => guard.cancel(run.runId);
    until.addEventListener('abort', cancel, { once: true });
    if (until.aborted) cancel();
    try {
      await guard.waitForIdle();
      until.throwIfAborted();
      const result = guard.get(run.runId).run;
      if (result.status !== 'completed')
        throw new TestError(
          'ISOLATION_UNCONFIRMED',
          `隔离动作 ${ref.sceneId}/${ref.actionId} 未完成（${result.failure?.code ?? result.status}）。`,
          true,
        );
    } finally {
      until.removeEventListener('abort', cancel);
      await guard.dispose();
    }
  };
  const prepareOffline = async (runId: string, until: AbortSignal) => {
    const item = currentCase();
    const report = currentReport();
    const metrics = report.performance!;
    const start = performance.now();
    const previous = isolate;
    report.isolationMode = previous
      ? canReuse(cases[index - 1], item)
        ? 'ui_reset'
        : 'hot_restart'
      : 'cold_start';
    if (report.isolationMode === 'hot_restart') {
      ui.invalidate();
      if (attached) await attached.quiesce();
      await machine.restart(true, until);
      metrics.restartMs = Math.round(performance.now() - start);
      if (attached) await attached.refreshAfterRestart(until);
    }
    if (report.isolationMode === 'ui_reset') {
      const probe = await ui.probe();
      if (!probe.supported || probe.isolateId !== previous)
        throw new TestError('ISOLATION_UNCONFIRMED', '常驻 Flutter isolate 已失效。', true);
    } else {
      while (!until.aborted) {
        const probe = await ui.probe();
        if (probe.supported && probe.isolateId && probe.isolateId !== previous) {
          isolate = probe.isolateId;
          generation++;
          break;
        }
        if (probe.isolateId === previous && previous) ui.invalidate();
        await delay(50, undefined, { signal: until });
      }
    }
    until.throwIfAborted();
    metrics.initializeMs = Math.round(performance.now() - start) - (metrics.restartMs ?? 0);
    if (item.isolation && item.betweenCases !== 'hot_restart') {
      const verifyStart = performance.now();
      await runIsolation(item.isolation.verifyAction, until);
      metrics.verifyMs = Math.round(performance.now() - verifyStart);
    }
    readyRun = runId;
  };
  let lastBaseline: import('./network').NetworkBaseline | undefined;
  const saveNetwork = (
    records: (import('../model').HistoryEntry & { generation?: unknown; sequence?: unknown })[],
    wsRecords: (import('../ws/model').WsMessage & { generation?: unknown; sequence?: unknown })[],
  ) => {
    return save(
      join(dir, `${index + 1}.evidence.json`),
      text({
        caseRunId: activeRun ?? controller.snapshot.activeRunId,
        clock: attached ? 'app_ms' : 'runner_monotonic_ms',
        http: records.map(
          ({
            id,
            method,
            generation,
            sequence,
            mocked,
            requestRuleId,
            response,
            startedAt,
            duration,
            error,
          }) => ({
            id,
            method,
            generation,
            sequence,
            mocked,
            ruleId: requestRuleId,
            status: response?.status,
            startedAt,
            duration,
            error: attached || options.monkey?.config.manualLogin ? Boolean(error) : error,
          }),
        ),
        ws: wsRecords.map(
          ({ id, generation, sequence, connectionId, direction, outcome, timestamp, ruleId }) => ({
            id,
            generation,
            sequence,
            connectionId,
            direction,
            outcome,
            timestamp,
            ruleId,
          }),
        ),
      }),
    );
  };
  const finish = async (runId: string, status?: TestRun['status']) => {
    if (attached) {
      readyRun = undefined;
      try {
        try {
          if (lastBaseline) {
            const records = await attached.observer.http(lastBaseline);
            const messages = await attached.observer.ws(lastBaseline);
            const report = currentReport();
            report.http = {
              requests: records.length,
              mocked: records.filter((r) => r.mocked).length,
              transport: 'after_attach',
            };
            report.ws = {
              connections: new Set(messages.map((m) => m.connectionId)).size,
              messages: messages.length,
              transport: 'after_attach',
            };
            await saveNetwork(records, messages);
          }
        } finally {
          lastBaseline = undefined;
          await releaseFixture();
        }
      } catch {
        blocked = true;
        throw new TestError('TEARDOWN_UNCONFIRMED', 'VM Mock 清理未确认，停止批次。', true);
      }
      return;
    }
    if (offline) {
      try {
        const item = currentCase();
        if (readyRun !== runId)
          throw new TestError('TEARDOWN_UNCONFIRMED', '本例 Flutter UI 会话未确认。', true);
        const next = cases[index + 1];
        if (
          (status === 'passed' || status === 'failed' || (status === 'error' && options.continueOnError)) &&
          !signal.aborted &&
          next &&
          canReuse(item, next)
        ) {
          const start = performance.now();
          await runIsolation(item.isolation!.resetAction, currentSignal());
          currentReport().performance!.restoreMs = Math.round(performance.now() - start);
        }
      } finally {
        readyRun = undefined;
      }
      return;
    }
    const item = currentCase();
    const next = cases[index + 1];
    const retain =
      readyRun === runId &&
      !signal.aborted &&
      !blocked &&
      (status === 'passed' || status === 'failed') &&
      item.betweenCases === 'reuse' &&
      supportsReuse &&
      next?.betweenCases === 'reuse' &&
      next.suiteId === item.suiteId;
    readyRun = undefined;
    const records = http.records();
    const wsRecords = http.ws.records();
    const connections = http.ws.opened;
    http.finish(); // Revoke transports even if the report is unavailable.
    const report = currentReport();
    report.http = {
      requests: records.length,
      mocked: records.filter(({ mocked }) => mocked).length,
      transport: 'loopback-only',
    };
    report.ws = {
      connections,
      messages: wsRecords.length,
      transport: 'loopback-only',
    };
    const evidence = saveNetwork(records, wsRecords);
    void evidence.catch(() => {});
    if (!isolate) return evidence;
    const result = await bootstrapCall(retain ? 'suspend' : 'finish', {
      runId,
      generation: String(generation),
    }).catch(() => undefined);
    await evidence;
    if (
      result?.state !== (retain ? 'suspended' : 'closed') ||
      result.runId !== runId ||
      result.generation !== String(generation)
    )
      throw new TestError('TEARDOWN_UNCONFIRMED', '宿主数据空间清理未确认。', true);
    suspended = retain ? { runId, generation: String(generation) } : undefined;
    hostCaseClosed = !retain;
    const coverage = currentReport().network;
    if (coverage) coverage.blockedEgress = result.blockedEgress;
    if (typeof result.blockedEgress === 'number' && result.blockedEgress > 0) {
      blocked = true;
      throw new TestError(
        'EGRESS_BLOCKED',
        `发现 ${result.blockedEgress} 次未接入夹具通道的 Dart HTTP 外发尝试，已阻断。`,
      );
    }
  };
  const changed = () => {
    const id = controller.snapshot.activeRunId ?? activeRun;
    if (!id) return;
    const run = controller.get(id).run;
    const item = currentReport();
    item.status = run.status;
    if (generation) item.generation = generation;
    item.run = run;
    if (run.status !== 'running' || performance.now() - lastNotification >= 150) notify();
    const file = join(dir, `${index + 1}.json`);
    const receipt = text(item);
    if (lastReceipt.get(index) === receipt) return;
    lastReceipt.set(index, receipt);
    const timeline = join(dir, `${index + 1}.jsonl`);
    const event = JSON.stringify({
      at: Date.now(),
      runId: run.runId,
      generation,
      status: run.status,
      step: [...run.steps].reverse().find((step) => step.startedAt !== undefined || step.failure)?.path,
      assertions: run.assertions.map(({ id, status }) => ({ id, status })),
      failure: run.failure?.code,
      ...(run.status !== 'running' && run.failure
        ? {
            reason: run.failure.message,
            failedSteps: run.steps
              .filter((step) => step.failure)
              .map(({ path, tool, failure }) => ({
                path,
                tool,
                code: failure?.code,
                message: failure?.message,
              })),
            failedAssertions: run.assertions
              .filter((check) => check.status === 'failed')
              .map(({ id, kind, message }) => ({ id, kind, message })),
            cleanup: run.cleanup,
          }
        : {}),
      screenshots: item.screenshots?.map(({ file, status }) => ({ file, status })),
    });
    writes = writes
      .then(async () => {
        await appendFile(timeline, `${event}\n`, { mode: 0o600 });
        await save(file, receipt);
      })
      .catch((error) => {
        saveError ??= error;
      });
  };
  controller = new TestController({ read: async () => tests } as TestStore, {
    beforeSetup: options.monkey?.config.manualLogin
      ? async (runId, until) => {
          const check = async () => {
            await assertOwnership();
            const result = await bootstrapCall('status', undefined, 5000);
            if (
              result.state !== 'ready' ||
              result.generation !== String(generation) ||
              result.runId !== runId ||
              result.blockedEgress !== 0 ||
              (config.network?.channels ?? []).some(
                ({ id }) => !result.channels?.includes(id) || !http.channelVerified(id),
              )
            )
              throw new TestError('ISOLATION_UNCONFIRMED', '人工接续期间隔离宿主状态变化。');
          };
          if (!options.monkey?.handoff) throw new TestError('HANDOFF_UNAVAILABLE', '没有人工接续通道。');
          const monitor = await ui.execute('monkey_runtime_monitor', {}, until);
          if (!monitor.ok)
            throw new TestError('RUNTIME_MONITOR_UNAVAILABLE', '无法监听人工登录期间的运行时异常。');
          await options.monkey.handoff('login', AbortSignal.any([signal, until]), check);
        }
      : undefined,
    runtimeEntry: options.monkey?.config.start ? tests.tests[0] : undefined,
    loadScenes: async () => snapshot,
    preflight: ({ steps }) => {
      for (const { args } of steps)
        for (const sel of [
          args.selector,
          args.to && (args.to as { selector?: unknown }).selector,
          args.targetSelector,
        ])
          if (
            sel &&
            ((sel as { source?: string }).source !== 'flutter' ||
              (sel as { key?: unknown }).key === undefined)
          )
            throw new TestError(
              'INVALID_SELECTOR',
              '独立运行器要求显式 Flutter ValueKey；不使用坐标或文字回退。',
            );
      if (steps.some(({ args }) => args.point))
        throw new TestError('INVALID_SELECTOR', '独立运行器的已保存动作不支持坐标。');
    },
    omitUiEvidence: true,
    reportAssertionValues: config.reportAssertionValues,
    screenshotEvidence:
      config.reportScreenshots !== false
        ? async (run, assertion, caseSignal) => {
            if (!reportScreenshots) return;
            if (reportScreenshots === 'failure' && !run.failure) return;
            if (reportScreenshots === 'case_end' && assertion) return;
            const item = currentReport();
            if (
              !assertion &&
              run.status === 'passed' &&
              item.screenshots?.some(({ status }) => status === 'saved')
            )
              return;
            if (signal.aborted) return;
            item.screenshots ??= [];
            let merged = false;
            const captureStart = performance.now();
            const receipt: DebugScreenshot = {
              status: 'unavailable',
              at: Date.now(),
              generation: generation || undefined,
              runId: run.runId,
              checkpoint: assertion ? 'assertion' : run.failure ? 'failure' : 'case_end',
              assertionId: assertion?.id,
              snapshotId: assertion?.evidence?.snapshotId,
              step: run.failure
                ? [...run.steps].reverse().find(({ status }) => status !== 'pending')?.path
                : undefined,
              failureCode: run.failure?.code,
            };
            const until = AbortSignal.any([
              signal,
              ...(caseSignal ? [caseSignal] : []),
              AbortSignal.timeout(2500),
            ]);
            try {
              if (
                readyRun !== run.runId ||
                !isolate ||
                !vm.endpoint ||
                !(await deviceLock.verify()) ||
                !(await appLock.verify())
              ) {
                receipt.reason = 'UI_UNAVAILABLE';
                return;
              }
              const result = await ui.execute('take_screenshot', { mode: 'screen' }, until);
              until.throwIfAborted();
              if (!result.ok) {
                receipt.reason = result.code ?? 'CAPTURE_FAILED';
                return;
              }
              const png = composeScreenshot(result);
              if (png.length > 2 * 1024 * 1024) {
                receipt.reason = 'REPORT_LIMIT';
                return;
              }
              if (assertion && !run.failure) {
                const digest = createHash('sha256').update(png).digest('hex');
                const previous = item.screenshots.at(-1);
                if (
                  previous?.status === 'saved' &&
                  previous.checkpoint === 'assertion' &&
                  previous.runId === receipt.runId &&
                  previous.generation === receipt.generation &&
                  screenDigests.get(previous) === digest
                ) {
                  (previous.sharedCheckpoints ??= []).push({
                    at: receipt.at,
                    assertionId: receipt.assertionId,
                    snapshotId: receipt.snapshotId,
                  });
                  merged = true;
                  return;
                }
                screenDigests.set(receipt, digest);
              }
              const file = `${index + 1}.screen-${item.screenshots.length + 1}.png`;
              await writeFile(join(dir, file), png, { mode: 0o600, flag: 'wx' });
              Object.assign(receipt, { status: 'saved', file, width: result.width, height: result.height });
            } catch {
              receipt.reason = until.aborted ? 'CAPTURE_INTERRUPTED' : 'CAPTURE_FAILED';
            } finally {
              const metrics = item.performance!;
              metrics.screenshotsMs =
                (metrics.screenshotsMs ?? 0) + Math.round(performance.now() - captureStart);
              if (!merged) item.screenshots.push(receipt);
              changed();
            }
          }
        : undefined,
    acquire: async () => {},
    release: async () => {},
    vmTap: true,
    changed,
    prepare: async (runId, sceneId, mock, requirements, _snapshot, caseSignal) => {
      await assertOwnership();
      if (offline) {
        await prepareOffline(runId, AbortSignal.any([currentSignal(), ...(caseSignal ? [caseSignal] : [])]));
        return;
      }
      const selected = [
        ...new Set([...config.commonScenes, ...currentCase().commonScenes, ...(sceneId ? [sceneId] : [])]),
      ];
      const layers = selected.map((id) => {
        const scene = snapshot.scenes.find((scene) => scene.id === id);
        if (!scene) throw new TestError('INVALID_SCENE', '指定 Mock Scene 不存在。');
        return scene;
      });
      const fail = (failure: TestError) => {
        // A rejected fixture is local to this case after confirmed teardown and a fresh restart.
        if (
          failure.code !== 'missing_mock' ||
          failure.uncertain ||
          !options.continueOnError ||
          cases[index + 1]?.betweenCases !== 'hot_restart'
        ) {
          blocked = true;
        }
        controller.failActive(failure);
      };
      if (attached) {
        const until = AbortSignal.any([currentSignal(), ...(caseSignal ? [caseSignal] : [])]);
        await prepareOffline(runId, until);
        if (!attachEndpoint) throw new TestError('VM_DISCONNECTED', 'VM 已断开');
        const profileId = currentCase().loginProfile;
        const rules = [
          ...layers.flatMap((s) => s.httpRules),
          ...(mock ? compileTestMock(mock, runId) : []),
        ].filter((r) => r.enabled);
        await attached.start(
          attachEndpoint,
          profileId ? protectLogin(rules, config.loginProfiles![profileId]) : rules,
          layers.flatMap((s) => s.wsRules).filter((r) => r.enabled),
          currentCase().fixture ? { ...requirements, http: true } : requirements,
          until,
        );
        const fixture = currentCase().fixture;
        if (fixture) {
          const isolateId = await isolateWithBootstrap(
            AbortSignal.any([until, AbortSignal.timeout(10000)]),
            undefined,
            'ext.flutterPilot.fixture.list',
          );
          if (isolateId !== isolate)
            throw new TestError('FIXTURE_UNSUPPORTED', '夹具必须注册在当前 Flutter UI isolate。');
          lease = new FixtureLease(
            async (method, params, abort) => {
              abort.throwIfAborted();
              return vm.call<Record<string, unknown>>(method, { ...params, isolateId });
            },
            fixture,
            runId,
          );
          await lease.prepare(until);
        }
        return;
      }
      http.plan(
        runId,
        [
          ...layers.flatMap(({ httpRules }) => httpRules),
          ...(mock ? compileTestMock(mock, runId) : []),
        ].filter(({ enabled }) => enabled),
        currentCase().delayMs,
        fail,
        config.network?.channels.map(({ id }) => id),
      );
      const wsRules = layers.flatMap(({ wsRules }) => wsRules).filter(({ enabled }) => enabled);
      requiresWs = requirements.ws || wsRules.length > 0;
      if (requiresWs)
        http.ws.plan(
          http.token!,
          config.network?.wsEndpoints ?? [],
          wsRules,
          fail,
          http.sequence,
          config.network?.wsReplyRules,
          options.monkey
            ? (code) =>
                monkeyDiagnostic({
                  kind: 'FLUTTER_WS_ABNORMAL_CLOSE',
                  severity: 'warning',
                  fingerprint: 'ws-close:' + code,
                  summary: 'WebSocket close ' + code,
                })
            : undefined,
        );
      const until = AbortSignal.any([currentSignal(), ...(caseSignal ? [caseSignal] : [])]);
      const metrics = currentReport().performance!;
      const start = performance.now();
      const current = currentCase();
      const freshIsolate =
        current.systemPermission ||
        Object.keys(current.permissions).length ||
        casesById.get(current.testId)?.steps?.some((step) => 'runtime' in step);
      const reuse = current.betweenCases === 'reuse';
      const resume =
        reuse &&
        !!isolate &&
        supportsReuse &&
        !!suspended &&
        !freshIsolate &&
        cases[index - 1]?.suiteId === current.suiteId;
      if (
        !!suspended !== resume ||
        (reuse && index > 0 && cases[index - 1]?.suiteId === current.suiteId && !resume)
      ) {
        blocked = true;
        throw new TestError('ISOLATION_UNCONFIRMED', '未确认同套件上轮已停止，禁止继续复用。', true);
      }
      const useHostReset =
        !!isolate &&
        supportsHostReset &&
        hostCaseClosed &&
        !freshIsolate &&
        ['auto', 'host_reset'].includes(current.betweenCases);
      if (isolate && current.betweenCases === 'host_reset' && !useHostReset)
        throw new TestError('ISOLATION_UNSUPPORTED', '当前宿主或用例不满足同 isolate 的完整清理契约。');
      currentReport().isolationMode = resume
        ? 'reuse'
        : useHostReset
          ? 'host_reset'
          : isolate
            ? 'hot_restart'
            : 'cold_start';
      try {
        if (!isolate || useHostReset || resume) {
          await initialize(runId, until, undefined, useHostReset || resume);
          if (current.betweenCases === 'host_reset' && !supportsHostReset)
            throw new TestError('ISOLATION_UNSUPPORTED', '宿主未声明支持同 isolate 的完整清理。');
        } else {
          const previous = isolate;
          ui.invalidate();
          try {
            await machine.restart(true, until);
            metrics.restartMs = Math.round(performance.now() - start);
            await initialize(runId, until, previous);
          } catch (error) {
            if (caseSignal?.aborted) throw caseSignal.reason;
            throw new TestError(
              'RESTART_UNCONFIRMED',
              '例间热重启或新代次握手未确认，不运行后续用例。',
              true,
            );
          }
        }
        metrics.initializeMs = Math.round(performance.now() - start) - (metrics.restartMs ?? 0);
        if (reuse) {
          const plan = current.isolation!;
          const restore = resume ? plan.resetAction : plan.entryAction;
          if (restore) {
            const before = performance.now();
            await runIsolation(restore, until);
            metrics.restoreMs = Math.round(performance.now() - before);
          }
          const before = performance.now();
          await runIsolation(plan.verifyAction, until);
          metrics.verifyMs = Math.round(performance.now() - before);
        }
      } catch (error) {
        if (reuse) blocked = true;
        throw error;
      }
    },
    runtime: async (action, actionSignal, timeoutMs) => {
      await assertOwnership();
      const until = AbortSignal.any([actionSignal, signal, AbortSignal.timeout(timeoutMs)]);
      const previous = isolate;
      const start = performance.now();
      let acknowledged: number;
      if (action === 'hot_restart') {
        readyRun = undefined;
        const state = await bootstrapCall('quiesce', { runId: activeRun!, generation: String(generation) });
        if (state.state !== 'quiesced')
          throw new TestError('RESTART_UNCONFIRMED', '旧代次宿主后台任务未确认结束。', true);
        if (state.blockedEgress) {
          blocked = true;
          throw new TestError('EGRESS_BLOCKED', '热重启前发现未接入夹具通道的 Dart HTTP 外发尝试，已阻断。');
        }
        http.rotate();
        ui.invalidate();
        await machine.restart(true, until);
        acknowledged = performance.now();
        if (!activeRun) throw new TestError('BOOTSTRAP_MISMATCH', '运行代次不存在。');
        await initialize(activeRun, until, previous);
      } else {
        await machine.restart(false, until);
        acknowledged = performance.now();
        const state = await bootstrapCall('status');
        if (state.state !== 'ready' || state.generation !== String(generation))
          throw new TestError('RELOAD_UNCONFIRMED', '热重载后原 isolate 未确认。');
        until.throwIfAborted();
      }
      return { commandMs: acknowledged - start, readyMs: performance.now() - acknowledged };
    },
    loginSetup: async (execute, signal) => {
      const profileId = currentCase().loginProfile;
      if (!profileId || !attached) return execute();
      const profile = config.loginProfiles![profileId];
      let start: import('./network').NetworkBaseline | undefined;
      const result = await ensureLogin(
        profile,
        async (key, timeoutMs) => {
          await assertOwnership();
          try {
            await automation.execute(
              'wait_for_widget',
              { backend: 'flutter', selector: { source: 'flutter', key }, state: 'visible', timeoutMs },
              signal,
            );
            return true;
          } catch (error) {
            if ((error as { code?: string }).code === 'WAIT_TIMEOUT') return false;
            throw error;
          }
        },
        async () => {
          start = await attached.observer.baseline();
          await execute();
        },
        () => attached.observer.http(start!),
        signal,
      );
      currentReport().login = result;
    },
    ready: attached ? async (_, signal) => attached.ready(signal) : undefined,
    cleanup: finish,
    runtimeErrors: watchRuntime
      ? async (signal) => {
          const monitor = await ui.execute('monkey_runtime_monitor', {}, signal);
          if (!monitor.ok)
            throw new TestError('RUNTIME_MONITOR_UNAVAILABLE', '无法安装 Flutter 运行时异常监听。');
          if (options.monkey && runtimeErrorCount > 0) {
            options.monkey.startupErrors?.(monkeyDiagnostics.filter((item) => item.kind === 'FLUTTER_ERROR'));
            throw new TestError(
              'MONKEY_START_RUNTIME_ERROR',
              `探索前捕获 ${runtimeErrorCount} 次 Flutter 运行时异常；起点控件可见不代表启动正常。请核对脱敏异常与启动夹具。`,
            );
          }
          return runtimeErrorCount;
        }
      : undefined,
    visualState: async (signal) => {
      await assertOwnership();
      const observed = await ui.execute('get_interactive_elements', { monkey: true, maxNodes: 300 }, signal);
      if (!observed.ok || typeof observed.blank !== 'boolean' || typeof observed.loading !== 'boolean')
        throw new TestError('VISUAL_PROBE_UNAVAILABLE', 'Flutter 页面状态观察不可用。');
      return { blank: observed.blank, loading: observed.loading };
    },
    afterVerified: options.monkey
      ? async (runId, actionSignal) => {
          const monkey = options.monkey!;
          const execute = async (tool: string, args: Record<string, unknown>, until: AbortSignal) => {
            await assertOwnership();
            if (monkeyLifecycle && ['back', 'cycle_background', 'rotate_device'].includes(tool))
              return monkeyLifecycle.perform(tool, args.orientation, until);
            if (['drag', 'pinch', 'rotate_gesture', 'press_key'].includes(tool) && args.selector)
              return ui.execute('monkey_target_input', { ...args, action: tool }, until);
            return automation.execute(tool, { ...args, backend: 'flutter' }, until);
          };
          let nextIsolationProbe = 0;
          const checkIsolation = async (until: AbortSignal) => {
            until.throwIfAborted();
            if (performance.now() < nextIsolationProbe) return;
            const state = await bootstrapCall('status', undefined, monkey.config.detectors.healthMs);
            until.throwIfAborted();
            if (state.state !== 'ready' || state.generation !== String(generation) || state.runId !== runId) {
              monkeyDiagnostic({ kind: 'ISOLATION_UNCONFIRMED', severity: 'environment' });
              throw new TestError('ISOLATION_UNCONFIRMED', '探索期间 Flutter 夹具代次失效。');
            }
            if (typeof state.blockedEgress !== 'number' || state.blockedEgress > 0) {
              monkeyDiagnostic({ kind: 'EGRESS_BLOCKED', severity: 'environment' });
              throw new TestError('EGRESS_BLOCKED', '未能确认 Flutter 夹具出网状态。');
            }
            const declared = config.network?.channels ?? [];
            if (declared.some(({ id }) => !state.channels?.includes(id) || !http.channelVerified(id))) {
              monkeyDiagnostic({ kind: 'CHANNEL_MISSING', severity: 'environment' });
              throw new TestError('CHANNEL_MISSING', 'Flutter 夹具通道在探索期间失效。');
            }
            nextIsolationProbe = performance.now() + 500;
          };
          await checkIsolation(AbortSignal.any([signal, actionSignal]));
          const receipts = networkBuffer(monkey.config.evidence.network);
          const consumeHttp = (entry: HistoryEntry) => {
            receipts.offer(httpReceipt(entry));
            for (const item of monkeyObserveRequest!(entry)) monkeyDiagnostic(item);
          };
          for (const entry of http.records()) if (entry.response || entry.error) consumeHttp(entry);
          for (const row of http.ws.records()) receipts.offer(wsReceipt(row));
          http.rollingEvidence(consumeHttp);
          http.ws.rollingEvidence((row) => receipts.offer(wsReceipt(row)));
          const boundary = flutterBoundary(
            (until) => ui.execute('monkey_app_lifecycle', {}, until),
            monkeyLifecycle && {
              foreground: monkeyLifecycle.foregroundStatus,
              restoreForeground: monkeyLifecycle.restoreForeground,
            },
          );
          const checkedScene = guardScene(execute, boundary);
          const adapter = adapt(monkey.config, {
            healthCheck: (signal) => ui.heartbeat(signal),
            execute: async (tool, args, until) => {
              if (tool === 'get_interactive_elements') {
                await assertOwnership();
                await checkIsolation(until);
                const observed = await ui.execute(tool, args, until);
                return monkeyLifecycle ? { ...observed, orientation: monkeyLifecycle.orientation } : observed;
              }
              return execute(tool, args, until);
            },
            deviceId: androidOwner?.device ?? simulatorOwner?.device,
            heap: async (signal) => {
              signal.throwIfAborted();
              if (!isolate) return;
              const usage = await vm.call<{ heapUsage?: number }>(
                'getMemoryUsage',
                { isolateId: isolate },
                1000,
              );
              signal.throwIfAborted();
              return usage.heapUsage;
            },
            boundary,
            recover: sceneRecovery(monkey.config, snapshot, checkedScene),
            focus: focusScene(monkey.config, snapshot, checkedScene),
            network: receipts.rows,
            networkOmitted: receipts.omitted,
            flushDiagnostics: async (until) => {
              if ((vm.connected && !unexpectedAppStop) || runtimeLoss) return;
              const owner = simulatorOwner ?? androidOwner;
              let exited = false;
              try {
                until.throwIfAborted();
                if (simulatorOwner)
                  exited = !(await simulatorPid(simulatorOwner.device, simulatorOwner.appId));
                else if (androidOwner)
                  exited = !(
                    await automationRuntime.androidAppProcess(androidOwner.device, androidOwner.appId, until)
                  ).length;
              } catch {
                // A disconnected device is not proof that the App just crashed.
              }
              runtimeLoss =
                owner && exited
                  ? { kind: 'FLUTTER_APP_EXITED', severity: 'critical' }
                  : { kind: 'VM_DISCONNECTED', severity: 'environment' };
              monkeyDiagnostic(runtimeLoss);
            },
            diagnostics: () => monkeyDiagnostics.splice(0),
            capture:
              !monkey.config.manualLogin &&
              !snapshot.scenes.some((scene) =>
                scene.actions?.some((action) =>
                  Object.values(action.inputs ?? {}).some((input) => input.secret),
                ),
              )
                ? async (id, until) => {
                    const png = composeScreenshot(
                      await execute('take_screenshot', { mode: 'screen', rawParts: true }, until),
                    );
                    if (png.length > 2 * 1024 * 1024) throw new Error('REPORT_LIMIT');
                    const file = id + '.png';
                    await writeFile(join(dir, file), png, { mode: 0o600, flag: 'wx' });
                    return file;
                  }
                : undefined,
          });
          const until = AbortSignal.any([signal, actionSignal]);
          await monkey.run(adapter, snapshot, batch, until);
          if (monkey.config.holdAfterRun) {
            if (!monkey.handoff) throw new TestError('HANDOFF_UNAVAILABLE', '没有人工接续通道。');
            await monkey.handoff('release', until, async () => {
              await assertOwnership();
              await checkIsolation(until);
            });
          }
        }
      : undefined,
    aroundAction: async (stepId, execute, signal) => {
      const plan = currentCase().systemPermission;
      if (plan?.trigger === stepId) await supervisePermission(plan, execute, signal);
      else await execute();
    },
    execute: async (_runId, tool, args, actionSignal) => {
      await assertOwnership();
      const metrics = currentReport().performance!;
      const start = performance.now();
      const result = await automation.execute(
        tool,
        { ...args, ...(options.monkey && monkeySceneArgs(options.monkey.config)), backend: 'flutter' },
        actionSignal,
      );
      const duration = Math.round(performance.now() - start);
      metrics.firstUiMs ??= duration;
      if (['tap', 'enter_text', 'scroll'].includes(tool)) {
        const timings = result.timings as Record<string, number> | undefined;
        metrics.firstInputMs ??= Math.round(timings?.inputMs ?? duration);
      }
      return result;
    },
    baseline: async () =>
      attached
        ? (lastBaseline = await attached.observer.baseline())
        : { at: runnerClock(), httpIds: [], wsIds: [] },
    clock: async () => (attached ? attached.clock() : runnerClock()),
    http: async (baseline) => (attached ? attached.observer.http(baseline) : http.records()),
    ws: async (baseline) => (attached ? attached.observer.ws(baseline) : http.ws.records()),
    supportsWsConnectionKey: !attached,
    supportsWsOutboundSelector: !!attached,
    injectWs: (url, text, signal, key, pattern, baseline) =>
      attached ? attached.push(url, text, signal, pattern, baseline) : http.ws.inject(url, text, signal, key),
  });
  try {
    await deviceLock.acquire(leaseId);
    await appLock.acquire(root);
    const {
      selected,
      commonScenes,
      snapshot: frozen,
      configHash,
    } = await freezeDebugDefinition(
      definition,
      cases,
      options.monkey?.config.reset ? [options.monkey.config.reset.sceneId] : [],
    );
    if (options.monkey && options.monkey.expectedHash !== configHash)
      throw new TestError('EDIT_CONFLICT', 'Monkey 预检后测试配置或 Scene 已变化。');
    snapshot = freezeSceneActions(frozen);
    reportScreenshots = flutterScreenshotPolicy(config.reportScreenshots, frozen.scenes);
    batch.configHash = configHash;
    const sceneHash = hash(JSON.stringify(frozen.scenes));
    for (const item of batch.cases) item.sceneHash = sceneHash;
    const fixtureIds = new Set([
      ...commonScenes,
      ...selected.flatMap(({ sceneId }) => (sceneId ? [sceneId] : [])),
    ]);
    for (const scene of snapshot.scenes.filter(({ id }) => fixtureIds.has(id))) {
      if (
        scene.httpRules.some(
          (rule) =>
            rule.enabled &&
            (!rule.mock || rule.dynamic || rule.redirect || rule.request || rule.response || rule.breakpoint),
        )
      )
        throw new TestError(
          'UNSUPPORTED_FIXTURE',
          '独立 HTTP 仅支持直接 Mock 响应，不支持外发、重定向或断点。',
        );
    }
    const validated = new Set<string>();
    for (const used of cases) {
      const item = casesById.get(used.testId)!;
      for (const { selector } of [
        ...(item.expect.ui ?? []),
        ...(item.outcomes ?? []).flatMap(({ ui }) => ui ?? []),
      ])
        if (selector.source !== 'flutter' || selector.key === undefined)
          throw new TestError('INVALID_SELECTOR', `用例 ${item.id} 的 UI 断言须使用明确的 Flutter Key。`);
      const layers = [
        ...new Set([...config.commonScenes, ...used.commonScenes, ...(item.sceneId ? [item.sceneId] : [])]),
      ];
      const activeScenes = snapshot.scenes.filter(({ id }) => layers.includes(id));
      const wsRules = activeScenes.flatMap(({ wsRules }) => wsRules).filter(({ enabled }) => enabled);
      if (
        ['host_reset', 'reuse'].includes(used.betweenCases) &&
        (offline ||
          used.systemPermission ||
          Object.keys(used.permissions).length ||
          item.steps?.some((step) => 'runtime' in step))
      )
        throw new TestError(
          'ISOLATION_UNSUPPORTED',
          'host_reset 和 reuse 需要严格 Mock，权限及重启专项用例使用 hot_restart。',
        );
      if (
        offline &&
        (config.network ||
          used.delayMs ||
          used.systemPermission ||
          Object.keys(used.permissions).length ||
          item.mock ||
          item.events?.length ||
          item.expect.http?.length ||
          item.expect.ws?.length ||
          item.outcomes?.length ||
          item.steps?.some((step) => 'runtime' in step) ||
          wsRules.length ||
          activeScenes.some(({ httpRules }) => httpRules.some(({ enabled }) => enabled)))
      )
        throw new TestError('OFFLINE_UI_REQUIRED', `用例 ${item.id} 需要严格 Mock 或宿主运行能力。`);
      if ((offline || used.betweenCases === 'reuse') && used.isolation && used.betweenCases !== 'hot_restart')
        validateIsolation(used.isolation);

      if (
        (wsRules.length ||
          item.expect.ws?.length ||
          item.events?.length ||
          item.outcomes?.some(({ when }) => !('match' in when))) &&
        !config.network?.wsEndpoints.length
      )
        throw new TestError(
          'CHANNEL_MISSING',
          `用例 ${item.id} 需要在 network.wsEndpoints 声明 WS 业务地址。`,
        );
      if (
        attached &&
        (config.network?.wsReplyRules?.length ||
          config.network?.channels?.length ||
          used.systemPermission ||
          Object.keys(used.permissions).length ||
          used.delayMs ||
          item.steps?.some((step) => 'runtime' in step) ||
          item.events?.some((event) => event.connectionKey))
      )
        throw new TestError('VM_HOST_ONLY', `用例 ${item.id} 仍依赖严格宿主能力，普通 VM 不支持。`);
      debugWsReplies(new Set(config.network?.wsEndpoints ?? []), wsRules, config.network?.wsReplyRules ?? []);
      for (const [index, rule] of wsRules.entries())
        if (
          wsRules
            .slice(index + 1)
            .some(
              (candidate) =>
                candidate.priority === rule.priority && isDeepStrictEqual(candidate.match, rule.match),
            )
        )
          throw new TestError(
            'MOCK_CONFLICT',
            `用例 ${item.id} 含相同匹配条件与优先级的 WS 规则：${rule.id}。`,
          );
      const rules = activeScenes.flatMap(({ httpRules }) => httpRules).filter(({ enabled }) => enabled);
      for (const [index, rule] of rules.entries())
        if (
          rules
            .slice(index + 1)
            .some(
              (candidate) =>
                candidate.priority === rule.priority &&
                isDeepStrictEqual(candidate.match, rule.match) &&
                !(
                  candidate.scenario &&
                  rule.scenario &&
                  candidate.scenario.id === rule.scenario.id &&
                  candidate.scenario.when !== rule.scenario.when
                ),
            )
        )
          throw new TestError(
            'MOCK_CONFLICT',
            `用例 ${item.id} 含相同匹配条件与优先级的 HTTP 规则：${rule.id}。`,
          );
      if (!validated.has(item.id)) {
        await controller.validate(item.id, 'flutter');
        validated.add(item.id);
      }
    }
    batch.startup = { validationMs: Date.now() - batch.startedAt };
    const deviceStart = performance.now();
    if (config.isolatedHost) {
      isolated = await createIsolatedHost();
      const suiteIds = new Set(cases.flatMap((item) => (item.suiteId ? [item.suiteId] : [])));
      flutterRoot = await prepareIsolatedHost(
        isolated.root,
        definition,
        config.isolatedHost,
        suiteIds,
        flutter,
        signal,
      );
      await assertOwnership();
    }
    machine = new FlutterMachine(
      flutterRoot,
      flutter,
      watchRuntime
        ? (event, text) => {
            if (event === 'app.stop') {
              unexpectedAppStop = true;
              return;
            }
            runtimeDiagnostic(text, 'machine');
          }
        : undefined,
    );
    const environment = await probeDevice(flutter, flutterRoot, device, signal);
    const platform =
      environment.platform === 'ios'
        ? 'ios'
        : environment.platform.startsWith('android')
          ? 'android'
          : undefined;
    const appId = platform === 'android' ? (config.androidAppId ?? config.appId) : config.appId;
    bridgeHost = config.bridgeHost ?? (platform === 'android' ? '10.0.2.2' : '127.0.0.1');
    if (platform === 'android' && (!environment.emulator || bridgeHost !== '10.0.2.2'))
      throw new TestError('BRIDGE_UNREACHABLE', 'Android 当前仅支持模拟器回环 10.0.2.2。');
    if (platform === 'ios' && !environment.emulator)
      throw new TestError('BRIDGE_UNREACHABLE', 'iOS 真机的独立 Mock 传输尚未接入。');
    if (platform === 'ios') {
      try {
        await requireTestSimulator(environment.deviceId, signal);
      } catch (error) {
        signal.throwIfAborted();
        throw new TestError('TEST_SIMULATOR_REQUIRED', (error as Error).message);
      }
    }
    if (platform === 'ios' && appId && (await simulatorPid(environment.deviceId, appId)))
      throw new TestError('APP_ALREADY_RUNNING', '指定模拟器上已有该 App 会话；独立 runner 不接管。');
    if (
      platform === 'android' &&
      appId &&
      (await automationRuntime.androidAppProcess(environment.deviceId, appId, signal)).length
    )
      throw new TestError('APP_ALREADY_RUNNING', '指定 Android 设备上已有该 App 会话；独立 runner 不接管。');
    const systemPlans = cases.flatMap(({ systemPermission }) => (systemPermission ? [systemPermission] : []));
    const nativeMonkey = !!options.monkey?.config.flutterDeviceLifecycle;
    if (nativeMonkey && (!appId || !platform || !environment.emulator))
      throw new TestError('NATIVE_MONKEY_UNAVAILABLE', '原生 Monkey 操作需要已确认 App ID 和专用模拟器。');
    if (systemPlans.length || nativeMonkey) {
      if (!environment.emulator || !appId || !platform || systemPlans.some((plan) => !plan[platform]))
        throw new TestError(
          'PERMISSION_PLATFORM',
          '真实权限用例需要配置 appId、当前 iOS/Android 模拟器及本平台的弹窗选择器。',
        );
      if (!(await automationRuntime.inspect(false)).installed)
        throw new TestError(
          'PERMISSION_UNAVAILABLE',
          '请先运行 pilot-debug prepare-permissions 准备私有 Appium 驱动。',
        );
      await automationRuntime.checkPlatform(platform);
    }
    const gitCommit = await sdkCommand('git', ['rev-parse', '--verify', 'HEAD'], {
      cwd: root,
      timeout: 3000,
      maxBuffer: 4096,
      env: flutterProcessEnv(),
    }).then(
      ({ stdout }) => (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(stdout.trim()) ? stdout.trim() : undefined),
      () => undefined,
    );
    batch.environment = {
      ...environment,
      gitCommit,
      appId,
      entryDigest: createHash('sha256')
        .update(await readFile(join(flutterRoot, entry)))
        .digest('hex'),
    };
    await save(
      join(dir, 'definition.json'),
      text({
        version: 1,
        recoveryVersion: 1,
        configHash: batch.configHash,
        sourceRevision: gitCommit,
        testDocumentVersion: tests.version,
        suiteId: suite?.id,
        suiteIds: options.suiteIds,
        subset: options.subset,
        testId: options.testId,
        entry: config.entry,
        commonScenes: config.commonScenes,
        caseOrder: cases.map(({ testId, delayMs, permissions, systemPermission }) => ({
          testId,
          delayMs,
          permissions,
          systemPermission: systemPermission && {
            id: systemPermission.id,
            choice: systemPermission.choice,
            trigger: systemPermission.trigger,
            initial: systemPermission.initial,
          },
        })),
        // Do not serialize launch environment, body fixtures or literal parameter defaults into reports.
        redaction: 'structure-only: omitted literals, headers and bodies',
        reportScreenshots,
        tests: selected.map((test) => ({
          id: test.id,
          sceneId: test.sceneId,
          actions: testActionReferences(test),
          steps: test.steps?.map((step) =>
            'inputs' in step ? { ...step, inputs: Object.keys(step.inputs ?? {}) } : step,
          ),
          expectations: Object.fromEntries(
            Object.entries(test.expect).map(([kind, assertions]) => [
              kind,
              Array.isArray(assertions) ? assertions.map(({ id }) => id) : ['no-runtime-errors'],
            ]),
          ),
          outcomes: test.outcomes?.map(({ id }) => id),
        })),
        scenes: snapshot.scenes.map(({ id, actions, httpRules, wsRules }) => ({
          id,
          digest: hash(text({ actions, httpRules, wsRules })),
          actions: actions?.map(({ id }) => id),
          http: httpRules.map(({ id }) => id),
          ws: wsRules.map(({ id }) => id),
        })),
      }),
    );
    if (reportScreenshots) {
      const disk = await statfs(dir);
      const uiCheckpoints = (checks: { ui?: readonly unknown[]; uiGroups?: readonly unknown[] }) =>
        (checks.ui?.length ?? 0) + (checks.uiGroups?.length ?? 0);
      const maxImages = cases.reduce((sum, { testId }) => {
        const test = casesById.get(testId)!;
        return (
          sum +
          1 +
          (reportScreenshots === true
            ? uiCheckpoints(test.expect) + Math.max(0, ...(test.outcomes ?? []).map(uiCheckpoints))
            : 0)
        );
      }, 0);
      if (disk.bavail * disk.bsize < maxImages * 2 * 1024 * 1024)
        throw new TestError('REPORT_DISK_SPACE', '报告磁盘空间不足以保存本批次截图。');
    }
    if (!offline && !attached) port = await http.start();
    signal.throwIfAborted();
    batch.coldStarts++;
    await persist();
    notify();
    batch.startup.deviceMs = Math.round(performance.now() - deviceStart);
    const launchStart = performance.now();
    const endpoint = await machine.start(
      entry,
      environment.deviceId,
      AbortSignal.any([signal, AbortSignal.timeout(config.startupTimeoutMs)]),
      { flavor: config.flavor, dartDefines: config.dartDefines },
    );
    batch.startup.launchMs = Math.round(performance.now() - launchStart);
    const connectStart = performance.now();
    await vm.connect(endpoint);
    attachEndpoint = endpoint;
    if (watchRuntime) {
      vm.on('notification', (notification) => {
        const stream = notification.params?.streamId;
        const event = notification.params?.event;
        if (ui.isRuntimeDiagnostic(notification)) {
          const kind = event.extensionData?.type,
            source = event.extensionData?.source;
          const frames: string[] = Array.isArray(event.extensionData?.frames)
            ? event.extensionData.frames
                .filter(
                  (frame: unknown) =>
                    typeof frame === 'string' && /^[A-Za-z_][A-Za-z0-9_.$<>-]{0,119}$/.test(frame),
                )
                .slice(0, 4)
            : [];
          if (typeof kind === 'string' && kind.length < 128 && ['framework', 'unhandled'].includes(source)) {
            runtimeErrorCount++;
            monkeyDiagnostic({
              kind: 'FLUTTER_ERROR',
              severity: 'error',
              source,
              fingerprint: diagnosticHash([source, kind, ...frames].join(':')),
              summary: /^[A-Za-z0-9 _]+$/.test(kind) ? kind : undefined,
              frames: frames.length ? frames : undefined,
            });
          }
        }
        if (
          notification.method === 'streamNotify' &&
          ['Stdout', 'Stderr'].includes(stream) &&
          typeof event?.bytes === 'string' &&
          event.bytes.length < 65536
        )
          runtimeDiagnostic(Buffer.from(event.bytes, 'base64').toString('utf8'), stream);
      });
      const streams = await Promise.allSettled(
        ['Stdout', 'Stderr'].map((streamId) => vm.call('streamListen', { streamId })),
      );
      if (streams.every((result) => result.status === 'rejected'))
        throw new TestError('RUNTIME_MONITOR_UNAVAILABLE', '无法订阅 Flutter 异常输出通道。');
    }
    await Promise.all([
      vm.call('streamListen', { streamId: 'Extension' }),
      vm.call('streamListen', { streamId: 'Isolate' }),
    ]);
    batch.startup.connectMs = Math.round(performance.now() - connectStart);
    const setupStart = performance.now();
    if (environment.platform === 'ios' && environment.emulator && appId) {
      const pid = await simulatorPid(environment.deviceId, appId);
      if (!pid || pid !== (await vm.call<{ pid?: number }>('getVM')).pid)
        throw new TestError('APP_ID_MISMATCH', '配置的 App Bundle ID 与本轮 VM 进程不一致。');
      simulatorOwner = { device: environment.deviceId, appId: appId, pid };
    }
    if (platform === 'android' && appId) {
      const pid = (await vm.call<{ pid?: number }>('getVM')).pid;
      if (
        !pid ||
        !(await automationRuntime.androidAppProcess(environment.deviceId, appId, signal)).includes(pid)
      )
        throw new TestError('APP_ID_MISMATCH', '配置的 Android App 与本轮 VM 进程不一致。');
      androidOwner = { device: environment.deviceId, appId, pid };
    }
    if (appId && (simulatorOwner || androidOwner)) {
      batch.environment.installedBuild = await captureInstalledBuild(
        platform!,
        environment.deviceId,
        appId,
        signal,
      ).catch(() => ({ status: 'unavailable' as const }));
      await persist();
    }
    if ((systemPlans.length || nativeMonkey) && platform) {
      const pid = (await vm.call<{ pid?: number }>('getVM')).pid;
      try {
        permissionSession = new NativeSession(
          { deviceId: environment.deviceId, appId: appId!, platform, kind: 'simulator' },
          new WebDriverClient(await automationRuntime.start(signal)).request,
        );
        await permissionSession.connect(signal);
        if (!(await permissionSession.foreground(signal, pid)))
          throw new TestError('APP_NOT_FOREGROUND', '无法确认本批次 App 位于指定设备前台。');
        if (systemPlans.length && platform === 'ios')
          await permissionSession.call(
            'POST',
            '/appium/settings',
            { settings: { respectSystemAlerts: true } },
            signal,
          );
        if (nativeMonkey) {
          if (!pid || (simulatorOwner?.pid !== pid && androidOwner?.pid !== pid))
            throw new TestError('APP_ID_MISMATCH', '未确认本轮 Flutter App 进程，不启用原生生命周期操作。');
          monkeyLifecycle = deviceLifecycle(
            permissionSession,
            pid,
            async (until) => {
              if (simulatorOwner)
                return (await simulatorPid(simulatorOwner.device, simulatorOwner.appId)) === pid;
              if (!androidOwner) return false;
              const running = await automationRuntime.androidAppProcess(
                androidOwner.device,
                androidOwner.appId,
                until,
              );
              return running.length === 1 && running[0] === pid;
            },
            async (until) => {
              const state = await ui.execute('get_interactive_elements', { monkey: true }, until);
              return {
                canPop: state.ok && state.canGoBack === true,
                route: state.ok && typeof state.route === 'string' ? state.route : undefined,
              };
            },
            async (until) => {
              const state = await ui.execute('get_ui_geometry', {}, until);
              if (!state.ok || typeof state.width !== 'number' || typeof state.height !== 'number')
                return undefined;
              if (state.width !== state.height) return state.width > state.height ? 'LANDSCAPE' : 'PORTRAIT';
            },
          );
        }
      } catch (error) {
        if (error instanceof TestError) throw error;
        throw new TestError('PERMISSION_UNAVAILABLE', '无法附着本批次 App；检查 Appium 及设备自动化诊断。');
      }
    }
    batch.startup.setupMs = Math.round(performance.now() - setupStart);
    options.onControl?.({
      next: async (position, occurrence) => {
        if (
          signal.aborted ||
          batch.status !== 'running' ||
          !Number.isInteger(position) ||
          cases.some(({ isolation, betweenCases }) => (offline && isolation) || betweenCases === 'reuse') ||
          position <= index ||
          position >= cases.length ||
          (occurrence !== undefined && batch.cases[position]?.occurrence !== occurrence)
        )
          return false;
        const next = cases[position];
        const report = batch.cases[position];
        if (!next || !report) return false;
        cases.splice(position, 1);
        batch.cases.splice(position, 1);
        cases.splice(index + 1, 0, next);
        batch.cases.splice(index + 1, 0, report);
        // Persist the same queue snapshot readers use after an interruption.
        await persist();
        notify();
        return true;
      },
    });
    for (index = 0; index < cases.length; index++) {
      signal.throwIfAborted();
      batch.activeIndex = index;
      currentReport().performance = {};
      if (!compactReports || performance.now() - lastPersist >= 1000) await persist();
      const result = await controller.start(currentCase().testId, {}, 'flutter');
      activeRun = result.runId;
      if (signal.aborted) stopping();
      changed();
      await controller.waitForIdle();
      changed();
      activeRun = undefined;
      await assertOwnership();
      await writes;
      if (saveError) throw saveError;
      await save(join(dir, `${index + 1}.html`), renderDebugReport(batch, index));
      const item = currentReport();
      lastReceipt.delete(index);
      if (compactReports) batch.cases[index] = summarizeDebugCaseForHtml(item);
      const recoverable =
        !blocked && (item.status === 'failed' || (options.continueOnError && item.status === 'error'));
      if (blocked || (item.status !== 'passed' && !(recoverable && item.run?.cleanup.status === 'completed')))
        break;
    }
    const statuses = batch.cases.map(({ status }) => status);
    batch.status = statuses.includes('uncertain')
      ? 'uncertain'
      : signal.aborted
        ? 'cancelled'
        : statuses.includes('error') || statuses.includes('skipped')
          ? 'error'
          : statuses.includes('failed')
            ? 'failed'
            : 'passed';
  } catch (error) {
    batch.status =
      error instanceof TestError && error.uncertain ? 'uncertain' : signal.aborted ? 'cancelled' : 'error';
    batch.failure = safeMessage(error);
  } finally {
    options.onControl?.(undefined);
    delete batch.activeIndex;
    signal.removeEventListener('abort', stopping);
    const cleanupFailure = (message: string) => {
      locksSafe = false;
      batch.status = 'uncertain';
      batch.cleanup = 'unconfirmed';
      (batch.cleanupFailures ??= []).push(message);
      batch.failure ??= message;
    };
    const close = async (name: string, operation: () => void | Promise<void>) => {
      try {
        await operation();
      } catch {
        cleanupFailure(`${name}清理未确认。`);
      }
    };
    // Even if one teardown fails, attempt all remaining owned resources. Do
    // not release the leases until both the App and the environment are safe.
    await close('用例控制器', () => controller.dispose());
    if (lease) await close('Fixture', releaseFixture);
    if (attached) await close('VM Mock', () => attached.close());
    await writes;
    if (suspended)
      await close('保留的业务会话', async () => {
        const state = await bootstrapCall('finish', suspended);
        if (!suspended || state.runId !== suspended.runId || state.generation !== suspended.generation)
          throw new Error('清理代次不匹配');
        if (state.state !== 'closed' || state.blockedEgress) throw new Error();
      });
    if (monkeyLifecycle)
      await close('模拟器方向', () => monkeyLifecycle!.restoreOrientation(AbortSignal.timeout(8000)));
    await close('原生权限会话', () => permissionSession?.disconnect());
    await close('设备自动化', () => automation.dispose());
    await close('Flutter UI', () => ui.dispose());
    try {
      await machine?.stop();
      if (simulatorOwner) await confirmSimulatorStop(simulatorOwner);
      if (androidOwner) await confirmAndroidStop(androidOwner);
      if (batch.coldStarts && batch.cleanup !== 'unconfirmed')
        batch.cleanup = simulatorOwner || androidOwner ? 'simulator_confirmed' : 'machine_confirmed';
    } catch (error) {
      try {
        if (simulatorOwner) await confirmSimulatorStop(simulatorOwner);
        else if (androidOwner) await confirmAndroidStop(androidOwner);
        else throw error;
        if (batch.cleanup !== 'unconfirmed') batch.cleanup = 'simulator_confirmed';
      } catch (failure) {
        cleanupFailure(
          failure instanceof TestError ? safeMessage(failure) : 'App 停止或设备进程状态未确认。',
        );
      }
    }
    if (isolated) await close('隔离宿主副本', isolated.dispose);
    await close('VM Service', () => vm.dispose());
    await close('测试网络桥接', () => http.close());
    if (locksSafe) {
      await appLock.release();
      await deviceLock.release();
    }
    batch.finishedAt = Date.now();
    for (const [i, item] of batch.cases.entries()) {
      if (item.status !== 'skipped') continue;
      item.skippedReason =
        batch.failure ??
        (batch.status === 'cancelled' ? '批次已取消。' : '此前的运行或清理未确认，不执行后续项。');
      await save(join(dir, `${i + 1}.json`), text(item));
      await save(join(dir, `${i + 1}.html`), renderDebugReport(batch, i));
      await appendFile(
        join(dir, `${i + 1}.jsonl`),
        `${JSON.stringify({ at: batch.finishedAt, status: 'skipped', reason: item.skippedReason })}\n`,
        { mode: 0o600 },
      );
    }

    await save(
      join(dir, 'report.html'),
      renderDebugReport({ ...batch, cases: batch.cases.map(summarizeDebugCaseForHtml) }),
    );
    await persist();
    notify();
  }
  return batch;
}
