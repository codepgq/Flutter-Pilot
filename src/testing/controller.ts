import { setTimeout as delay } from 'node:timers/promises';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Backend } from '../automation/model';
import { automationMcpTools } from '../automation/tools';
import { webUiTools } from '../browser/ui-schema';
import type { HistoryEntry, BodySnapshot } from '../model';
import type { WsMessage } from '../ws/model';
import { wsUrlMatches } from '../ws/model';
import {
  WorkflowController,
  type WorkflowHost,
  type WorkflowStepResult,
  type WorkflowFailure,
} from '../workflows/controller';
import {
  compileSceneAction,
  validateSceneActions,
  sceneActionsAreFrozen,
  type ActionReference,
} from '../workflows/model';
import type { SceneDocument } from '../scene-model';
import { TestStore } from './store';
import {
  TestError,
  bindTemplates,
  bindJsonTemplate,
  bindTestMock,
  parseJsonTemplate,
  validateTemplates,
  testActionReferences,
  type JsonValue,
  type TestCase,
  type HttpExpectation,
  type WsExpectation,
  type UiExpectation,
  type UiGroupExpectation,
  type TestStep,
} from './model';
import type { TestMock } from './mock-model';

export function testNetworkRequirements(test: TestCase) {
  return {
    ...(test.mode === 'real_api' ? { realApi: true } : {}),
    http: !!test.expect.http?.length || !!test.outcomes?.some(({ when }) => 'match' in when),
    ws: !!(
      test.expect.ws?.length ||
      test.events?.length ||
      test.outcomes?.some(({ when }) => !('match' in when))
    ),
  };
}

export interface NetworkBaseline {
  at: number;
  httpIds: string[];
  wsIds: string[];
}
export interface TestHost extends WorkflowHost {
  connectedFlutter?: boolean;
  uiSource?: 'web';
  omitUiEvidence?: boolean;
  screenshotEvidence?(run: TestRun, assertion?: TestAssertionResult, signal?: AbortSignal): Promise<void>;
  reportAssertionValues?: boolean;
  loadScenes(
    test?: TestCase,
    resolveMock?: (actions: SceneDocument) => string | undefined,
  ): Promise<SceneDocument>;
  prepare(
    runId: string,
    sceneId: string | undefined,
    mock: TestMock | undefined,
    requirements: { http: boolean; ws: boolean; realApi?: boolean },
    snapshot?: SceneDocument,
    signal?: AbortSignal,
  ): Promise<void>;
  loginSetup?(execute: () => Promise<void>, signal: AbortSignal): Promise<void>;
  /** Resolve connections created by setup before the main observation window. */
  ready?(runId: string, signal: AbortSignal): Promise<void>;
  cleanup(runId: string, status?: TestRun['status']): Promise<void>;
  runtimeErrors?(signal: AbortSignal): Promise<number>;
  visualState?(signal: AbortSignal): Promise<{ blank: boolean; loading: boolean }>;
  /** In-memory case whose entry is verified by the independent Runner. */
  runtimeEntry?: TestCase;
  beforeSetup?(runId: string, signal: AbortSignal): Promise<void>;
  afterVerified?(runId: string, signal: AbortSignal): Promise<void>;
  aroundAction?(stepId: string, execute: () => Promise<void>, signal: AbortSignal): Promise<void>;
  baseline(): Promise<NetworkBaseline>;
  http(baseline: NetworkBaseline): Promise<HistoryEntry[]>;
  ws(baseline: NetworkBaseline): Promise<Array<WsMessage & { url?: string }>>;
  supportsWsConnectionKey?: boolean;
  supportsWsOutboundSelector?: boolean;
  injectWs(
    url: string,
    text: string,
    signal: AbortSignal,
    connectionKey?: string,
    outboundContains?: string,
    observation?: NetworkBaseline,
  ): Promise<{ connectionId: string }>;
  clock?(): Promise<number>;
  runtime?(
    action: 'hot_reload' | 'hot_restart',
    signal: AbortSignal,
    timeoutMs: number,
  ): Promise<void | { commandMs: number; readyMs: number }>;
}
export interface TestAssertionResult {
  finishedAt?: number;
  id: string;
  kind: 'http' | 'ws' | 'ui' | 'uiGroup' | 'runtime';
  status: 'pending' | 'passed' | 'failed';
  message?: string;
  observation?: { comparison: string; expected: string; actual: string };
  evidence?: {
    httpId?: string;
    wsId?: string;
    connectionId?: string;
    ruleId?: string;
    mocked?: boolean;
    snapshotId?: string;
    widgets?: Array<{ key: string | number }>;
    count?: number;
    durationMs?: number;
    ancestorKey?: string | number;
  };
}
export interface TestRun {
  kind: 'test';
  mode?: 'mock_scene' | 'real_api';
  waitingForLogin?: boolean;
  testId: string;
  action: ActionReference;
  sceneId?: string;
  mockSceneId: string | null;
  runId: string;
  name: string;
  status: 'running' | 'passed' | 'failed' | 'error' | 'cancelled' | 'uncertain';
  steps: WorkflowStepResult[];
  assertions: TestAssertionResult[];
  events: Array<{
    finishedAt?: number;
    id: string;
    status: 'pending' | 'dispatching' | 'sent' | 'failed' | 'uncertain' | 'skipped';
    connectionId?: string;
  }>;
  outcome?: { id: string; evidence: TestAssertionResult['evidence'] };
  inputs: Record<string, string>;
  vars: Record<string, JsonValue>;
  definitionHash: string;
  startedAt: number;
  finishedAt?: number;
  durationMs?: number;
  cancelRequested: boolean;
  cleanup: { status: 'pending' | 'completed' | 'failed' | 'skipped'; message?: string };
  failure?: WorkflowFailure;
  message: string;
  evidence?: { ui: Array<Record<string, unknown>> };
}
interface Prepared {
  test: TestCase;
  scenes: SceneDocument;
  inputs: Record<string, string>;
  secrets: string[];
  mock?: TestMock;
  backend: Backend;
  hash: string;
  awaitByAssertion: Map<string, Extract<TestStep, { await: string }>>;
}
interface Active {
  run: TestRun;
  controller: AbortController;
  completion: Promise<void>;
  resumeLogin?: () => void;
  inner?: WorkflowController;
  mutationDispatched: boolean;
  actionUncertain: boolean;
  flowFinished: boolean;
  assertionsFinished: boolean;
  baseline?: NetworkBaseline;
  checkpoints: Map<string, { monotonic: number; source?: number }>;
  assertionDeadlines: Map<string, number>;
  countStarted: Map<string, number>;
  vars: Record<string, JsonValue>;
  clean: (value: string) => string;
}
const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const sensitive = (key: string) => /password|secret|token|authorization|cookie/i.test(key);
function immutable<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) immutable(child);
  }
  return value;
}
const errorMessage = (value: unknown) =>
  typeof (value as { message?: unknown })?.message === 'string'
    ? (value as { message: string }).message
    : '测试执行异常，请检查连接与当前状态。';
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
function check(active: Active) {
  if (active.controller.signal.aborted) throw active.controller.signal.reason;
}
function sanitize(value: JsonValue, clean: (value: string) => string): JsonValue {
  if (typeof value === 'string') return clean(value);
  if (Array.isArray(value)) {
    if (value.length === 2 && value[1] !== undefined && typeof value[0] === 'string' && sensitive(value[0]))
      return [clean(value[0]), '[REDACTED]'];
    return value.map((item) => sanitize(item, clean));
  }
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        sensitive(key) ? '[REDACTED]' : sanitize(item, clean),
      ]),
    );
  return value;
}
function collectSecrets(value: JsonValue, secrets: string[], isSecret = false): void {
  if (typeof value === 'string') {
    if (isSecret && value) secrets.push(value);
  } else if (Array.isArray(value)) {
    if (value.length === 2 && value[1] !== undefined && typeof value[0] === 'string' && sensitive(value[0]))
      collectSecrets(value[1], secrets, true);
    else for (const item of value) collectSecrets(item, secrets, isSecret);
  } else if (value && typeof value === 'object')
    for (const [key, item] of Object.entries(value))
      collectSecrets(item, secrets, isSecret || sensitive(key));
  else if (isSecret && typeof value === 'number') secrets.push(String(value));
}
function pointer(value: unknown, path: string): unknown {
  if (path === '') return value;
  let current = value;
  for (const key of path
    .slice(1)
    .split('/')
    .map((v) => v.replace(/~1/g, '/').replace(/~0/g, '~'))) {
    if (!current || typeof current !== 'object' || !own(current, key)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}
function body(snapshot: BodySnapshot | undefined): JsonValue | undefined {
  if (!snapshot || snapshot.truncated || snapshot.bodyEncoding !== 'text') return undefined;
  try {
    return JSON.parse(snapshot.body) as JsonValue;
  } catch {
    return undefined;
  }
}
function assertJson(actual: unknown, expected: Record<string, JsonValue> | undefined, label: string) {
  for (const [path, value] of Object.entries(expected ?? {}))
    if (!isDeepStrictEqual(pointer(actual, path), value))
      throw new TestError('ASSERTION_FAILED', `${label} JSON 字段 ${path || '/'} 不符合预期。`);
}
function decimalEquals(actual: unknown, expected: string): boolean {
  const parse = (value: unknown) => {
    if (typeof value !== 'string' && typeof value !== 'number') return;
    const raw = String(value).trim();
    if (raw.length > 1024 || (raw.includes(',') && !/^-?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(raw)))
      return;
    const text = raw.replaceAll(',', '');
    const match = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?$/.exec(text);
    if (!match) return;
    const fraction = match[3] ?? '';
    const digits = BigInt(`${match[2]}${fraction}`) * (match[1] ? -1n : 1n);
    return { digits, scale: fraction.length };
  };
  const left = parse(actual),
    right = parse(expected);
  if (!left || !right) return false;
  const scale = Math.max(left.scale, right.scale);
  return (
    left.digits * 10n ** BigInt(scale - left.scale) === right.digits * 10n ** BigInt(scale - right.scale)
  );
}
function matchesHttp(entry: HistoryEntry, expectation: HttpExpectation) {
  let url: URL;
  try {
    url = new URL(entry.originalRequest.url);
  } catch {
    return false;
  }
  const match = expectation.match;
  return (
    (!match.method || entry.originalRequest.method.toUpperCase() === match.method.toUpperCase()) &&
    (!match.host || wsUrlMatches(match.host, url.host)) &&
    (!match.path || wsUrlMatches(match.path, url.pathname))
  );
}
function matchesWs(entry: WsMessage & { url?: string }, expectation: WsExpectation) {
  if (
    (expectation.url && !wsUrlMatches(expectation.url, entry.url)) ||
    (expectation.direction && entry.direction !== expectation.direction) ||
    (expectation.outcome && entry.outcome !== expectation.outcome) ||
    entry.truncated ||
    entry.encoding !== 'text'
  )
    return false;
  const text = entry.effective ?? entry.original;
  if (expectation.contains !== undefined && !text.includes(expectation.contains)) return false;
  if (expectation.json) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return false;
    }
    try {
      assertJson(parsed, expectation.json, 'WS');
    } catch {
      return false;
    }
  }
  return true;
}

/** Test runs own their complete lifetime, including observation and temporary Mock cleanup. */
export class TestController {
  private active?: Active;
  private starting = false;
  private disposed = false;
  private readonly runs = new Map<string, TestRun>();
  constructor(
    readonly store: TestStore,
    private readonly host: TestHost,
  ) {}
  private changed() {
    try {
      this.host.changed();
    } catch {
      /* Observers cannot interrupt test cleanup. */
    }
  }
  get loginRunId() {
    return this.active?.resumeLogin ? this.active.run.runId : undefined;
  }
  get snapshot() {
    return {
      ...(this.active ? { activeRunId: this.active.run.runId } : {}),
      recentRuns: [...this.runs.values()]
        .reverse()
        .map(({ runId, testId, name, status, startedAt, finishedAt, durationMs }) => ({
          runId,
          testId,
          name,
          status: this.active?.run.runId === runId ? ('running' as const) : status,
          startedAt,
          finishedAt,
          durationMs,
        })),
    };
  }
  async list(offset?: number, limit?: number) {
    const doc = await this.store.page(
      offset ?? 0,
      offset === undefined && limit === undefined ? undefined : (limit ?? 100),
    );
    return {
      ok: true,
      files: { tests: this.store.file },
      version: doc.version,
      totalTests: doc.totalTests,
      tests: doc.tests.map((test, i) => ({
        revision: doc.revisions[i],
        id: test.id,
        name: test.name,
        groupId: test.groupId,
        mode: test.mode ?? 'mock_scene',
        requiresLogin: !!test.requiresLogin,
        tags: test.tags,
        action: structuredClone(test.action),
        ...(test.steps ? { actions: testActionReferences(test) } : {}),
        sceneId: test.sceneId,
        assertionCount:
          (test.expect.http?.length ?? 0) +
          (test.expect.ws?.length ?? 0) +
          (test.expect.ui?.length ?? 0) +
          (test.expect.uiGroups?.length ?? 0),
      })),
      ...this.snapshot,
    };
  }
  get(runId: string) {
    const run = this.runs.get(runId);
    if (!run) throw new TestError('TEST_RUN_NOT_FOUND', '测试运行不存在或已过期。');
    const copy = structuredClone(run);
    if (this.active?.run === run) copy.status = 'running';
    return { ok: true, run: copy };
  }
  resumeLogin(runId: string) {
    const active = this.active;
    if (!active || active.run.runId !== runId || !active.resumeLogin || active.controller.signal.aborted)
      throw new TestError('TEST_NOT_WAITING', '该运行未等待登录，不能继续或重复确认。');
    active.resumeLogin();
    return { ok: true, runId, status: 'running' as const };
  }
  private async waitForLogin(active: Active) {
    const {
      run,
      controller: { signal },
    } = active;
    const step: WorkflowStepResult = {
      ...run.action,
      id: 'login',
      path: '等待人工登录',
      tool: 'wait_for_login',
      status: 'running',
      startedAt: Date.now(),
    };
    run.steps.push(step);
    run.waitingForLogin = true;
    run.message = '请在当前 App 完成登录，已登录可直接继续。';
    try {
      await new Promise<void>((resolve, reject) => {
        const finish = () => {
          signal.removeEventListener('abort', finish);
          delete active.resumeLogin;
          delete run.waitingForLogin;
          if (signal.aborted) reject(signal.reason);
          else resolve();
        };
        active.resumeLogin = finish;
        signal.addEventListener('abort', finish, { once: true });
        this.changed();
      });
      check(active);
      step.status = 'completed';
      run.message = '正在执行操作与业务断言。';
    } catch (error) {
      step.status = run.cancelRequested ? 'cancelled' : 'failed';
      throw error;
    } finally {
      step.finishedAt = Date.now();
      step.durationMs = step.finishedAt - step.startedAt!;
      this.changed();
    }
  }
  cancel(runId: string) {
    const run = this.get(runId).run;
    if (this.active?.run.runId === runId) {
      this.active.run.cancelRequested = true;
      this.abort(this.active, new TestError('CANCELLED', '测试已取消，已执行的业务操作不会自动回滚。'));
      this.changed();
      return { ok: true, runId, status: 'running', cancelRequested: true };
    }
    return { ok: true, runId, status: run.status, cancelRequested: run.cancelRequested };
  }
  private abort(active: Active, error: unknown) {
    if (!active.controller.signal.aborted) active.controller.abort(error);
    const id = active.inner?.snapshot.activeRunId;
    if (id) active.inner!.cancel(id);
  }
  private async preflight(
    testId: string,
    overrides: Record<string, string>,
    runId: string,
    backend: Backend,
    frozen?: { test: TestCase; scenes: SceneDocument },
  ): Promise<Prepared> {
    const runtimeEntry =
      !frozen && this.host.runtimeEntry?.id === testId ? this.host.runtimeEntry : undefined;
    const test =
      frozen?.test ?? runtimeEntry ?? (await this.store.read()).tests.find((item) => item.id === testId);
    if (!test) throw new TestError('TEST_NOT_FOUND', '指定测试不存在，请先调用 list_tests。');
    if ((test.mode === 'real_api' || test.requiresLogin) && !this.host.connectedFlutter)
      throw new TestError('TEST_VM_REQUIRED', '真实请求和人工登录需要使用已连接的 Flutter App 运行。');
    const bindMain = (scenes: SceneDocument) => {
      const root = scenes.scenes
        .find((scene) => scene.id === test.action.sceneId)
        ?.actions?.find((item) => item.id === test.action.actionId);
      if (!root) throw new TestError('INVALID_TEST', '测试引用的 Scene 操作不存在。');
      const inputNames = new Set(Object.keys(root.inputs ?? {}));
      for (const value of Object.values(overrides))
        if (typeof value !== 'string' || value.length > 16384)
          throw new TestError('INVALID_TEST', '测试参数必须为字符串。');
      validateTemplates(test.inputs, inputNames, new Set(), false);
      const resolved: Record<string, string> = Object.create(null),
        resolving = new Set<string>();
      const resolveInput = (key: string): string => {
        if (resolved[key] !== undefined) return resolved[key];
        if (own(overrides, key) && overrides[key] !== undefined) return (resolved[key] = overrides[key]);
        if (resolving.has(key) || resolving.size >= 64)
          throw new TestError('INVALID_TEST', '测试输入模板存在循环或依赖层数过多。');
        if (!own(test.inputs ?? {}, key)) {
          const value = root.inputs?.[key]?.default;
          if (value === undefined) throw new TestError('INVALID_TEST', '测试输入模板引用了未提供值的参数。');
          return (resolved[key] = value);
        }
        resolving.add(key);
        const template = test.inputs?.[key];
        if (typeof template !== 'string') throw new TestError('INVALID_TEST', '测试输入必须是字符串。');
        const value = template.replace(/\$\{([^}]*)\}/g, (_whole, expression: string) =>
          expression === 'run.id' ? runId : resolveInput(expression.slice('inputs.'.length)),
        );
        resolving.delete(key);
        return (resolved[key] = value);
      };
      const bound = Object.fromEntries(Object.keys(test.inputs ?? {}).map((key) => [key, resolveInput(key)]));
      return compileSceneAction(
        scenes,
        test.action.sceneId,
        test.action.actionId,
        { ...bound, ...overrides },
        backend,
      );
    };
    const scenes =
      frozen?.scenes ??
      (await this.host.loadScenes(test, (actions) =>
        bindTemplates(test.sceneId, runtimeEntry ? {} : bindMain(actions).inputs, runId),
      ));
    validateSceneActions(scenes);
    const main = runtimeEntry ? undefined : bindMain(scenes);
    if (main) this.host.preflight?.(main);
    const inputs = main?.inputs ?? {},
      secrets = [...(main?.secrets ?? [])];
    const actionSteps = (test.steps ?? []).filter(
      (step): step is Extract<TestStep, { action: ActionReference }> => 'action' in step,
    );
    for (const step of actionSteps) {
      validateTemplates(step.inputs, new Set(Object.keys(inputs)), new Set(), false);
      const compiled = compileSceneAction(
        scenes,
        step.action.sceneId,
        step.action.actionId,
        step.action.sceneId === test.action.sceneId &&
          step.action.actionId === test.action.actionId &&
          !step.inputs
          ? inputs
          : bindTemplates(step.inputs ?? {}, inputs, runId),
        backend,
      );
      secrets.push(...compiled.secrets);
      if (
        test.steps?.some((candidate) => 'await' in candidate && candidate.since === `${step.id}.dispatch`) &&
        compiled.steps.filter(({ tool }) => tool !== 'wait_for_widget').length !== 1
      )
        throw new TestError('INVALID_TEST', '作为 .dispatch 起点的操作必须恰好派发一个非等待动作。');
      this.host.preflight?.(compiled);
    }
    const awaitByAssertion = new Map<string, Extract<TestStep, { await: string }>>();
    if (test.expect.noRuntimeErrors && !this.host.runtimeErrors)
      throw new TestError('INVALID_TEST', '此环境没有运行时异常观察通道，请使用独立 Debug 测试。');
    if (test.expect.noVisualStall && !this.host.visualState)
      throw new TestError('INVALID_TEST', '此环境没有页面状态观察通道，请使用独立 Debug 测试。');
    for (const step of test.steps ?? [])
      if ('await' in step) {
        awaitByAssertion.set(step.await, step);
        if (
          step.since &&
          !this.host.clock &&
          [...(test.expect.http ?? []), ...(test.expect.ws ?? [])].some(({ id }) => id === step.await)
        )
          throw new TestError('INVALID_TEST', '当前环境不能为有序网络断言读取同源时钟。');
      }
    for (const step of test.steps ?? [])
      if ('runtime' in step && !this.host.runtime)
        throw new TestError('INVALID_TEST', '当前测试运行环境不支持独立的 Flutter 热更新控制。');
    for (const [key, value] of Object.entries(inputs)) if (sensitive(key) && value) secrets.push(value);
    const availableInputs = new Set(Object.keys(inputs));
    const vars = new Set<string>();
    validateTemplates(test.setup, availableInputs, vars, false);
    validateTemplates(test.steps, availableInputs, vars, false);
    validateTemplates(test.sceneId, availableInputs, vars, false);
    validateTemplates(test.mock, availableInputs, vars, false);
    for (const setup of test.setup ?? []) {
      const child = compileSceneAction(
        scenes,
        setup.action.sceneId,
        setup.action.actionId,
        bindTemplates(setup.inputs ?? {}, inputs, runId),
        backend,
      );
      secrets.push(...child.secrets);
      this.host.preflight?.(child);
    }
    for (const expectation of test.expect.http ?? []) {
      validateTemplates(expectation, availableInputs, vars);
      for (const key of Object.keys(expectation.extract ?? {})) vars.add(key);
    }
    for (const event of test.events ?? []) {
      // HTTP events fire in assertion order. UI events can only use values
      // whose await step has explicitly preceded their own checkpoint.
      const afterHttp = (test.expect.http ?? []).findIndex(({ id }) => id === event.after);
      const available = new Set<string>();
      if (afterHttp >= 0) {
        for (const expectation of test.expect.http!.slice(0, afterHttp + 1))
          for (const key of Object.keys(expectation.extract ?? {})) available.add(key);
      } else {
        for (const step of test.steps ?? []) {
          if (!('await' in step)) continue;
          if (step.await === event.after) break;
          for (const key of Object.keys(test.expect.http?.find(({ id }) => id === step.await)?.extract ?? {}))
            available.add(key);
        }
      }
      if (event.outboundContains && (!this.host.supportsWsOutboundSelector || event.connectionKey))
        throw new TestError('INVALID_TEST', 'outboundContains 仅支持普通 VM，不能与 connectionKey 同用。');
      if (event.connectionKey && !this.host.supportsWsConnectionKey)
        throw new TestError('INVALID_TEST', 'connectionKey 仅支持独立严格 Mock WS。');
      validateTemplates(event.url, availableInputs, available);
      validateTemplates(parseJsonTemplate(event.text), availableInputs, available);
      const url = bindTemplates(
        event.url,
        inputs,
        runId,
        Object.fromEntries([...available].map((key) => [key, 'preflight'])),
      );
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        throw new TestError('INVALID_TEST', '测试事件需要有效 WS URL。');
      }
      if (
        !['ws:', 'wss:'].includes(parsed.protocol) ||
        /\s/.test(url) ||
        parsed.username ||
        parsed.password ||
        parsed.hash
      )
        throw new TestError('INVALID_TEST', '测试事件需要有效 WS URL。');
    }
    validateTemplates(test.expect.ws, availableInputs, vars);
    validateTemplates(test.expect.ui, availableInputs, vars);
    const beforeOutcome = new Set<string>();
    for (const step of test.steps ?? []) {
      if ('selectOutcome' in step) break;
      if ('await' in step)
        for (const key of Object.keys(test.expect.http?.find(({ id }) => id === step.await)?.extract ?? {}))
          beforeOutcome.add(key);
    }
    for (const branch of test.outcomes ?? []) {
      if (!this.host.clock) throw new TestError('INVALID_TEST', '结果分支要求网络证据源时钟。');
      validateTemplates(branch, availableInputs, beforeOutcome);
      validateTemplates(branch.inputs, availableInputs, beforeOutcome, false);
      if (branch.action) {
        const child = compileSceneAction(
          scenes,
          branch.action.sceneId,
          branch.action.actionId,
          bindTemplates(branch.inputs ?? {}, inputs, runId),
          backend,
        );
        this.host.preflight?.(child);
        secrets.push(...child.secrets);
      }
    }
    validateTemplates(test.expect.uiGroups, availableInputs, vars);
    const dummyVars = Object.fromEntries([...vars].map((key) => [key, 'preflight']));
    for (const assertion of [
      ...(test.expect.ui ?? []),
      ...(test.outcomes ?? []).flatMap(({ ui }) => ui ?? []),
    ]) {
      const value = bindTemplates(assertion, inputs, runId, dummyVars);
      if (
        !(value.selector.source === 'web' ? webUiTools : automationMcpTools).wait_for_widget.schema.safeParse(
          {
            sessionId: 'test',
            ...(value.selector.source === 'web'
              ? { target: { runtimeId: 'preflight', generation: 1, pageId: 'preflight' } }
              : {}),
            backend,
            selector: value.selector,
            state: value.state,
            text: value.text,
            timeoutMs: 100,
          },
        ).success
      )
        throw new TestError('INVALID_TEST', 'UI 断言选择器与后端不兼容。');
    }
    for (const group of [
      ...(test.expect.uiGroups ?? []),
      ...(test.outcomes ?? []).flatMap(({ uiGroups }) => uiGroups ?? []),
    ]) {
      const bound = bindTemplates(
        group,
        inputs,
        runId,
        Object.fromEntries([...vars].map((key) => [key, 'preflight'])),
      );
      if (
        !automationMcpTools.get_ui_snapshot.schema.safeParse({
          sessionId: 'test',
          source: 'flutter',
          maxNodes: 1000,
        }).success ||
        bound.ancestor.key === undefined ||
        bound.ancestor.key === '' ||
        this.host.uiSource === 'web'
      )
        throw new TestError('INVALID_TEST', '组合 UI 断言配置无效。');
    }
    let mock: TestMock | undefined;
    try {
      mock = bindTestMock(test.mock, inputs, runId);
    } catch (error) {
      const message = secrets
        .filter(Boolean)
        .sort((a, b) => b.length - a.length)
        .reduce((text, secret) => text.split(secret).join('[REDACTED]'), errorMessage(error));
      throw new TestError('INVALID_TEST', message);
    }
    return {
      test: structuredClone(test),
      scenes: sceneActionsAreFrozen(scenes) ? scenes : immutable(structuredClone(scenes)),
      inputs,
      secrets,
      mock,
      backend,
      hash: createHash('sha256').update(JSON.stringify({ test, scenes })).digest('hex'),
      awaitByAssertion,
    };
  }
  async validate(testId: string, backend: Backend = 'auto') {
    await this.preflight(testId, {}, randomUUID(), backend);
  }
  failActive(error: TestError) {
    if (this.active) this.abort(this.active, error);
  }
  async prepareRealCase(test: TestCase, scenes: SceneDocument) {
    if (test.mode !== 'real_api') throw new TestError('INVALID_TEST', '请分开运行真实请求和 Mock 套件。');
    const runId = randomUUID();
    const prepared = await this.preflight(test.id, {}, runId, 'flutter', { test, scenes });
    let consumed = false;
    return () => {
      if (consumed || this.starting || this.active || this.disposed)
        throw new TestError('TEST_BUSY', '运行不可用或已经启动。');
      consumed = true;
      return this.startPrepared(runId, prepared);
    };
  }
  async start(testId: string, overrides: Record<string, string> = {}, backend: Backend = 'auto') {
    if (this.disposed) throw new TestError('SESSION_INVALIDATED', '测试会话已关闭。');
    if (this.starting || this.active) throw new TestError('TEST_BUSY', '已有测试正在执行。');
    this.starting = true;
    try {
      const runId = randomUUID(),
        prepared = await this.preflight(testId, overrides, runId, backend);
      if (this.disposed) throw new TestError('SESSION_INVALIDATED', '测试会话已关闭。');
      return this.startPrepared(runId, prepared);
    } finally {
      this.starting = false;
    }
  }
  private startPrepared(runId: string, prepared: Prepared) {
    const { test, inputs, secrets } = prepared;
    const testId = test.id;
    const clean = (value: string) =>
      [...new Set(secrets)]
        .filter(Boolean)
        .sort((a, b) => b.length - a.length)
        .reduce((text, secret) => text.split(secret).join('[REDACTED]'), value);
    const run: TestRun = {
      kind: 'test',
      mode: test.mode ?? 'mock_scene',
      testId,
      action: structuredClone(test.action),
      mockSceneId: null,
      ...(test.sceneId ? { sceneId: test.sceneId } : {}),
      runId,
      name: clean(test.name),
      status: 'running',
      steps: [],
      assertions: [
        ...(test.expect.noVisualStall
          ? [{ id: 'no-visual-stall', kind: 'runtime' as const, status: 'pending' as const }]
          : []),
        ...(test.expect.noRuntimeErrors
          ? [{ id: 'no-runtime-errors', kind: 'runtime' as const, status: 'pending' as const }]
          : []),
        ...(test.expect.http ?? []).map((v) => ({
          id: v.id,
          kind: 'http' as const,
          status: 'pending' as const,
        })),
        ...(test.expect.ws ?? []).map((v) => ({
          id: v.id,
          kind: 'ws' as const,
          status: 'pending' as const,
        })),
        ...(test.expect.ui ?? []).map((v) => ({
          id: v.id,
          kind: 'ui' as const,
          status: 'pending' as const,
        })),
        ...(test.expect.uiGroups ?? []).map(({ id }) => ({
          id,
          kind: 'uiGroup' as const,
          status: 'pending' as const,
        })),
      ],
      events: (test.events ?? []).map((v) => ({ id: v.id, status: 'pending' })),
      inputs: Object.fromEntries(
        Object.entries(inputs).map(([key, value]) => [key, sensitive(key) ? '[REDACTED]' : clean(value)]),
      ),
      vars: {},
      definitionHash: prepared.hash,
      startedAt: Date.now(),
      cancelRequested: false,
      cleanup: { status: 'pending' },
      message: '正在执行操作与业务断言。',
    };
    const active: Active = {
      run,
      controller: new AbortController(),
      completion: Promise.resolve(),
      mutationDispatched: false,
      actionUncertain: false,
      flowFinished: false,
      assertionsFinished: false,
      checkpoints: new Map(),
      assertionDeadlines: new Map(),
      countStarted: new Map(),
      vars: Object.create(null),
      clean,
    };
    this.runs.set(runId, run);
    while (this.runs.size > 50) this.runs.delete(this.runs.keys().next().value!);
    this.active = active;
    let acquisition: Promise<void>;
    try {
      acquisition = this.host.acquire(runId);
    } catch (error) {
      acquisition = Promise.reject(error);
    }
    active.completion = this.perform(active, prepared, acquisition);
    this.changed();
    return { ok: true, runId, status: run.status };
  }
  private async workflow(
    active: Active,
    prepared: Prepared,
    action: ActionReference,
    inputs: Record<string, string>,
    prefix: string,
  ) {
    check(active);
    const offset = active.run.steps.length;
    const checkpoint = `${prefix}.dispatch`;
    const needsDispatch = [
      ...prepared.awaitByAssertion.values(),
      ...(prepared.test.steps ?? []).filter((step) => 'selectOutcome' in step),
    ].some(({ since }) => since === checkpoint);
    const inner = new WorkflowController(
      { read: async () => prepared.scenes },
      {
        acquire: async () => {},
        release: async () => {},
        vmTap: this.host.vmTap,
        mockSceneId: () => active.run.mockSceneId,
        onDispatch: needsDispatch
          ? async (item) => {
              if (item.tool === 'wait_for_widget' || active.checkpoints.has(checkpoint)) return;
              const source = await this.host.clock?.();
              active.checkpoints.set(checkpoint, {
                monotonic: performance.now(),
                ...(source === undefined ? {} : { source }),
              });
              this.changed();
            }
          : undefined,
        execute: async (_owner, tool, args, signal) => {
          check(active);
          if (tool !== 'wait_for_widget') active.mutationDispatched = true;
          return this.host.execute(
            active.run.runId,
            tool,
            args,
            AbortSignal.any([signal, active.controller.signal]),
          );
        },
        changed: () => {
          const id = inner.snapshot.activeRunId ?? inner.snapshot.recentRuns[0]?.runId;
          if (id) {
            const run = inner.get(id).run;
            active.run.steps.splice(
              offset,
              active.run.steps.length - offset,
              ...run.steps.map((step) => ({
                ...step,
                path: `${prefix}/${active.clean(step.path)}`,
                ...(step.failure
                  ? {
                      failure: sanitize(
                        step.failure as unknown as JsonValue,
                        active.clean,
                      ) as unknown as WorkflowFailure,
                    }
                  : {}),
              })),
            );
          }
          this.changed();
        },
      },
    );
    active.inner = inner;
    try {
      const result = await inner.start(action.sceneId, action.actionId, inputs, prepared.backend);
      if (active.controller.signal.aborted) inner.cancel(result.runId);
      await inner.waitForIdle();
      const run = inner.get(result.runId).run;
      active.actionUncertain ||= run.status === 'uncertain';
      check(active);
      if (run.status !== 'completed')
        throw new TestError(
          run.failure?.code ?? 'WORKFLOW_FAILED',
          run.failure?.message ?? '测试操作未完成。',
          run.status === 'uncertain',
        );
    } finally {
      await inner.dispose();
      if (active.inner === inner) active.inner = undefined;
    }
  }
  private assertion(active: Active, id: string) {
    return active.run.assertions.find((item) => item.id === id)!;
  }
  private compare(
    record: TestAssertionResult,
    active: Active,
    comparison: string,
    expected: unknown,
    actual: unknown,
    sensitiveField = false,
  ) {
    const printable = (value: unknown) => {
      if (sensitiveField) return '[REDACTED]';
      if (value === undefined) return '未观测';
      if (!this.host.reportAssertionValues) return '已省略';
      if (value !== null && typeof value === 'object') return '结构化值已省略';
      return active.clean(String(value)).slice(0, 192);
    };
    record.observation = {
      comparison: active.clean(comparison),
      expected: printable(expected),
      actual: printable(actual),
    };
  }
  private compareJson(
    record: TestAssertionResult,
    active: Active,
    actual: unknown,
    expected: Record<string, JsonValue> | undefined,
    label: string,
  ) {
    for (const [path, value] of Object.entries(expected ?? {})) {
      const observed = pointer(actual, path);
      this.compare(
        record,
        active,
        `${label} ${path || '/'}`,
        value,
        observed,
        sensitive(path) || path === '',
      );
      if (!isDeepStrictEqual(observed, value))
        throw new TestError('ASSERTION_FAILED', `${label} JSON 字段 ${path || '/'} 不符合预期。`);
    }
  }
  private async dispatchEvents(active: Active, prepared: Prepared, after: string) {
    for (const event of prepared.test.events ?? []) {
      if (event.after !== after) continue;
      check(active);
      const result = active.run.events.find(({ id }) => id === event.id)!;
      if (result.status !== 'pending') continue;
      const url = bindTemplates(event.url, prepared.inputs, active.run.runId, active.vars);
      const text = bindJsonTemplate(event.text, prepared.inputs, active.run.runId, active.vars);
      result.status = 'dispatching';
      active.mutationDispatched = true;
      this.changed();
      try {
        const { connectionId } = await this.host.injectWs(
          url,
          text,
          active.controller.signal,
          event.connectionKey,
          event.outboundContains,
          active.baseline,
        );
        check(active);
        result.status = 'sent';
        result.connectionId = active.clean(connectionId);
      } catch (error) {
        if (error instanceof TestError && !error.uncertain) {
          result.status = 'failed';
          throw error;
        }
        result.status = 'uncertain';
        const detail = error instanceof Error ? error.message.replace(/\s+/g, ' ').trim().slice(0, 240) : '';
        throw new TestError(
          'WS_INJECTION_UNCONFIRMED',
          detail ? `WS 事件投递结果未确认：${detail}` : 'WS 事件投递结果未确认，不自动重试。',
          true,
        );
      } finally {
        result.finishedAt = Date.now();
        this.changed();
      }
    }
  }

  private verifyRealTraffic(test: TestCase, http: HistoryEntry[], ws: WsMessage[]) {
    if (
      test.mode === 'real_api' &&
      (http.some((entry) => entry.mocked || entry.requestRuleId || entry.responseRuleId) ||
        ws.some((entry) => entry.outcome !== 'original' || entry.ruleId))
    )
      throw new TestError('TEST_MOCK_DETECTED', '真实请求测试检测到 Mock 或修改过的网络记录。');
  }
  private async observe(active: Active, prepared: Prepared, getBaseline: () => NetworkBaseline) {
    const { test, inputs } = prepared;
    let baseline = getBaseline();
    const started = performance.now();
    const httpSeen = new Map<string, string>();
    for (;;) {
      baseline = getBaseline();
      const httpIds = new Set(baseline.httpIds),
        wsIds = new Set(baseline.wsIds);
      check(active);
      const [http, ws] = await Promise.all([
        test.expect.http?.length ? this.host.http(baseline) : [],
        test.expect.ws?.length ? this.host.ws(baseline) : [],
      ]);
      check(active);
      const freshHttp = http.filter((entry) => !httpIds.has(entry.id) && entry.startedAt >= baseline.at);
      const freshWs = ws.filter((entry) => !wsIds.has(entry.id) && entry.timestamp >= baseline.at);
      this.verifyRealTraffic(test, freshHttp, freshWs);
      let previousDone = true;
      for (const raw of test.expect.http ?? []) {
        if (!previousDone) break;
        const expectation = bindTemplates(raw, inputs, active.run.runId, active.vars);
        const awaited = prepared.awaitByAssertion.get(raw.id);
        if (awaited && !active.assertionDeadlines.has(raw.id)) {
          previousDone = false;
          break;
        }
        const checkpoint = awaited?.since ? active.checkpoints.get(awaited.since) : undefined;
        const candidates =
          checkpoint?.source === undefined
            ? freshHttp
            : freshHttp.filter((entry) => entry.startedAt >= checkpoint.source!);
        const record = this.assertion(active, raw.id),
          matches = candidates.filter((entry) => matchesHttp(entry, expectation));
        try {
          if (matches.length > 1 && !expectation.count)
            throw new TestError('AMBIGUOUS_HTTP', '本轮有多个请求符合 HTTP 观察条件，请缩小匹配范围。');
          if (record.status === 'passed') {
            if (!expectation.count && matches[0] && matches[0].id !== httpSeen.get(raw.id))
              throw new TestError('AMBIGUOUS_HTTP', 'HTTP 观察记录发生歧义。');
            continue;
          }
          if (
            raw.count &&
            (raw.count.exactly ?? raw.count.min ?? 0) === 0 &&
            !raw.extract &&
            raw.status === undefined &&
            raw.mocked === undefined &&
            raw.ruleId === undefined &&
            !raw.requestJson &&
            !raw.responseJson
          ) {
            active.countStarted.set(raw.id, performance.now());
            record.status = 'passed';
            record.finishedAt = Date.now();
            continue;
          }
          const entry = matches[0];
          if (!entry) {
            if (
              performance.now() >=
              (active.assertionDeadlines.get(raw.id) ?? started + (raw.timeoutMs ?? 30000))
            )
              throw new TestError('ASSERTION_TIMEOUT', '未在超时前观察到本轮 HTTP 请求。');
            this.compare(record, active, 'HTTP 请求', '本轮请求', undefined);
            previousDone = false;
            break;
          }
          if (raw.count && !active.countStarted.has(raw.id))
            active.countStarted.set(raw.id, performance.now());
          record.evidence = {
            httpId: active.clean(entry.id),
            ruleId: active.clean(entry.requestRuleId ?? entry.responseRuleId ?? ''),
            mocked: entry.mocked,
          };
          this.compareJson(record, active, body(entry.originalRequest), expectation.requestJson, '原始请求');
          if (!entry.response) {
            if (entry.error) throw new TestError('ASSERTION_FAILED', '本轮 HTTP 请求未取得响应。');
            if (
              performance.now() >=
              (active.assertionDeadlines.get(raw.id) ?? started + (raw.timeoutMs ?? 30000))
            )
              throw new TestError(
                'ASSERTION_TIMEOUT',
                '本轮 HTTP 响应未确认。',
                active.mutationDispatched &&
                  !['GET', 'HEAD', 'OPTIONS'].includes(entry.originalRequest.method),
              );
            this.compare(record, active, 'HTTP 回执', '响应已完成', undefined);
            previousDone = false;
            break;
          }
          const deadline = active.assertionDeadlines.get(raw.id);
          if (
            deadline !== undefined &&
            checkpoint?.source !== undefined &&
            entry.startedAt + entry.duration > checkpoint.source + deadline - checkpoint.monotonic
          )
            throw new TestError('ASSERTION_TIMEOUT', 'HTTP 回执在观察窗口截止后到达。');
          if (expectation.status !== undefined) {
            this.compare(record, active, 'HTTP status', expectation.status, entry.response.status);
            if (entry.response.status !== expectation.status)
              throw new TestError('ASSERTION_FAILED', 'HTTP 响应状态码不符合预期。');
          }
          if (expectation.mocked !== undefined && entry.mocked !== expectation.mocked)
            throw new TestError('ASSERTION_FAILED', 'HTTP Mock 来源不符合预期。');
          if (
            expectation.ruleId !== undefined &&
            ![entry.requestRuleId, entry.responseRuleId].includes(expectation.ruleId)
          )
            throw new TestError('ASSERTION_FAILED', 'HTTP ruleId mismatch');
          this.compareJson(record, active, body(entry.response), expectation.responseJson, '响应');
          const unified = {
            request: { ...entry.originalRequest, body: body(entry.originalRequest) },
            response: { status: entry.response.status, body: body(entry.response) },
            mocked: entry.mocked,
            requestRuleId: entry.requestRuleId,
          };
          for (const [key, path] of Object.entries(expectation.extract ?? {})) {
            const value = pointer(unified, path);
            if (value === undefined)
              throw new TestError('EXTRACTION_FAILED', 'HTTP 响应缺少需要提取的变量。');
            if (JSON.stringify(value).length > 16384)
              throw new TestError('EXTRACTION_FAILED', 'HTTP 提取变量超过大小限制。');
            active.vars[key] = value as JsonValue;
            collectSecrets(value as JsonValue, prepared.secrets, sensitive(key));
          }
          active.run.vars = Object.fromEntries(
            Object.entries(active.vars).map(([key, value]) => [
              key,
              sensitive(key) ? '[REDACTED]' : sanitize(value, active.clean),
            ]),
          );
          record.status = 'passed';
          record.finishedAt = Date.now();
          record.evidence = {
            httpId: active.clean(entry.id),
            ruleId: active.clean(entry.requestRuleId ?? entry.responseRuleId ?? ''),
            mocked: entry.mocked,
            durationMs: entry.duration,
          };
          record.evidence.durationMs = entry.duration;
          httpSeen.set(raw.id, entry.id);
          await this.dispatchEvents(active, prepared, raw.id);
          this.changed();
        } catch (error) {
          record.status = 'failed';
          record.finishedAt = Date.now();
          record.message = active.clean(errorMessage(error)).slice(0, 1024);
          throw error;
        }
      }
      if (previousDone) {
        for (const raw of test.expect.ws ?? []) {
          const record = this.assertion(active, raw.id);
          const awaited = prepared.awaitByAssertion.get(raw.id);
          if (awaited && !active.assertionDeadlines.has(raw.id)) {
            previousDone = false;
            break;
          }
          const expectation = bindTemplates(raw, inputs, active.run.runId, active.vars);
          const checkpoint = awaited?.since ? active.checkpoints.get(awaited.since) : undefined;
          const deadline = active.assertionDeadlines.get(raw.id);
          const matches = freshWs.filter(
            (entry) =>
              (checkpoint?.source === undefined ||
                (entry.timestamp >= checkpoint.source &&
                  (deadline === undefined ||
                    entry.timestamp <= checkpoint.source + deadline - checkpoint.monotonic))) &&
              matchesWs(entry, expectation),
          );
          if (matches.length > 1) {
            record.status = 'failed';
            record.finishedAt = Date.now();
            throw new TestError('AMBIGUOUS_WS', '本轮有多条 WS 消息符合条件，请关联唯一订单标识。');
          }
          if (record.status === 'passed') continue;
          if (matches[0]) {
            record.status = 'passed';
            record.finishedAt = Date.now();
            record.evidence = {
              wsId: active.clean(matches[0].id),
              connectionId: active.clean(matches[0].connectionId),
            };
            this.changed();
          } else if (
            performance.now() >= (active.assertionDeadlines.get(raw.id) ?? started + (raw.timeoutMs ?? 30000))
          ) {
            record.status = 'failed';
            record.finishedAt = Date.now();
            const inbound = freshWs.filter((entry) => entry.direction === 'inbound');
            const synthetic = inbound.filter((entry) => entry.outcome === 'synthetic');
            const text = (entry: (typeof freshWs)[number]) => entry.effective ?? entry.original ?? '';
            const contained = expectation.contains
              ? synthetic.filter((entry) => text(entry).includes(expectation.contains!))
              : synthetic;
            const missingUrl = contained.filter((entry) => !entry.url).length;
            const urlMismatch = contained.filter(
              (entry) => !!entry.url && !!expectation.url && !wsUrlMatches(expectation.url, entry.url),
            ).length;
            throw new TestError(
              'ASSERTION_TIMEOUT',
              `未观察到本轮关联的 WS 消息。入站 ${inbound.length}，synthetic ${synthetic.length}，正文匹配 ${contained.length}，URL 缺失 ${missingUrl}，URL 不符 ${urlMismatch}。`,
            );
          }
        }
      }
      let countsSettled = true;
      if (active.flowFinished && active.assertionsFinished) {
        for (const raw of test.expect.http ?? []) {
          if (!raw.count) continue;
          const expectation = bindTemplates(raw, inputs, active.run.runId, active.vars);
          const awaited = prepared.awaitByAssertion.get(raw.id);
          const checkpoint = awaited?.since ? active.checkpoints.get(awaited.since) : undefined;
          const candidates =
            checkpoint?.source === undefined
              ? freshHttp
              : freshHttp.filter((entry) => entry.startedAt >= checkpoint.source!);
          const matches = candidates.filter((entry) => matchesHttp(entry, expectation));
          const countStarted =
            active.countStarted.get(raw.id) ?? (matches.length ? performance.now() : undefined);
          if (countStarted !== undefined && !active.countStarted.has(raw.id))
            active.countStarted.set(raw.id, countStarted);
          if (countStarted === undefined || performance.now() - countStarted < (raw.count.settleMs ?? 500)) {
            countsSettled = false;
            continue;
          }
          const count = matches.length;
          const valid =
            raw.count.exactly !== undefined
              ? count === raw.count.exactly
              : (raw.count.min === undefined || count >= raw.count.min) &&
                (raw.count.max === undefined || count <= raw.count.max);
          const record = this.assertion(active, raw.id);
          record.evidence = { ...record.evidence, count };
          if (!valid) {
            record.status = 'failed';
            record.finishedAt = Date.now();
            record.message = `HTTP 请求次数不符合预期（实际 ${count}）。`;
            throw new TestError('ASSERTION_FAILED', record.message);
          }
        }
      }
      if (
        active.flowFinished &&
        active.assertionsFinished &&
        countsSettled &&
        active.run.assertions
          .filter((item) => item.kind === 'http' || item.kind === 'ws')
          .every((item) => item.status === 'passed')
      )
        return;
      await sleep(40, active.controller.signal);
    }
  }
  private async selectOutcome(
    active: Active,
    prepared: Prepared,
    step: Extract<TestStep, { selectOutcome: true }>,
  ) {
    const checkpoint = active.checkpoints.get(step.since),
      baseline = active.baseline;
    if (!checkpoint || checkpoint.source === undefined || !baseline)
      throw new TestError('CHECKPOINT_MISSING', `缺少分支证据观察点：${step.since}`);
    const timeout = step.timeoutMs ?? 30000;
    const deadline = checkpoint.monotonic + timeout,
      startAt = checkpoint.source,
      endAt = startAt + timeout;
    const candidates = bindTemplates(prepared.test.outcomes!, prepared.inputs, active.run.runId, active.vars);
    const probe = async () => {
      const [http, ws] = await Promise.all([this.host.http(baseline), this.host.ws(baseline)]);
      this.verifyRealTraffic(prepared.test, http, ws);
      const results: Array<{
        branch: (typeof candidates)[number];
        evidence: NonNullable<TestAssertionResult['evidence']>;
      }> = [];
      for (const branch of candidates) {
        const when = branch.when;
        if ('match' in when) {
          const records = http.filter(
            (entry) =>
              !baseline.httpIds.includes(entry.id) &&
              entry.startedAt >= startAt &&
              entry.duration !== undefined &&
              entry.startedAt + entry.duration <= endAt &&
              matchesHttp(entry, when),
          );
          for (const record of records) {
            if (
              !record.response ||
              record.originalRequest.truncated ||
              record.response.truncated ||
              (when.status !== undefined && when.status !== record.response.status) ||
              (when.mocked !== undefined && when.mocked !== record.mocked) ||
              (when.ruleId !== undefined &&
                ![record.requestRuleId, record.responseRuleId].includes(when.ruleId))
            )
              continue;
            try {
              assertJson(body(record.originalRequest), when.requestJson, '请求');
              assertJson(body(record.response), when.responseJson, '响应');
            } catch {
              continue;
            }
            results.push({
              branch,
              evidence: {
                httpId: active.clean(record.id),
                ruleId: active.clean(record.requestRuleId ?? record.responseRuleId ?? ''),
                mocked: record.mocked,
                durationMs: record.duration,
              },
            });
          }
        } else
          for (const record of ws)
            if (
              !baseline.wsIds.includes(record.id) &&
              record.timestamp >= startAt &&
              record.timestamp <= endAt &&
              matchesWs(record, when)
            )
              results.push({
                branch,
                evidence: { wsId: active.clean(record.id), connectionId: active.clean(record.connectionId) },
              });
      }
      if (results.length > 1) throw new TestError('AMBIGUOUS_OUTCOME', '观察窗口内的结果分支或证据不唯一。');
      return results[0];
    };
    let selected;
    do {
      check(active);
      selected = await probe();
      if (selected || performance.now() >= deadline) break;
      await sleep(Math.max(1, Math.min(40, deadline - performance.now())), active.controller.signal);
    } while (true);
    check(active);
    if (!selected) throw new TestError('ASSERTION_TIMEOUT', '未观测到本轮任何允许的业务结果。');
    const { branch, evidence } = selected;
    const original = prepared.test.outcomes!.find(({ id }) => id === branch.id)!;
    active.run.outcome = { id: branch.id, evidence };
    for (const [kind, definitions] of [
      ['ui', original.ui ?? []],
      ['uiGroup', original.uiGroups ?? []],
    ] as const)
      for (const { id } of definitions) active.run.assertions.push({ id, kind, status: 'pending' });
    this.changed();
    if (original.action)
      await this.workflow(active, prepared, original.action, branch.inputs ?? {}, `outcome/${branch.id}`);
    for (const assertion of original.ui ?? []) await this.ui(active, prepared, assertion);
    for (const assertion of original.uiGroups ?? []) await this.uiGroup(active, prepared, assertion);
    await probe(); // Reject a second incompatible result already captured while navigating/verifying.
  }
  private async ui(active: Active, prepared: Prepared, raw: UiExpectation) {
    const record = this.assertion(active, raw.id);
    const expectation = bindTemplates(raw, prepared.inputs, active.run.runId, active.vars);
    const deadline =
      active.assertionDeadlines.get(raw.id) ?? performance.now() + (expectation.timeoutMs ?? 30000);
    const stable = expectation.stableForMs ?? (expectation.state === 'absent' ? 500 : 0);
    let stableSince: number | undefined;
    try {
      while (performance.now() < deadline) {
        check(active);
        const result = await this.host.execute(
          active.run.runId,
          'wait_for_widget',
          {
            selector: expectation.selector,
            state: expectation.state,
            text: expectation.text,
            backend: prepared.backend,
            timeoutMs: Math.max(100, Math.min(stable ? 250 : 30000, deadline - performance.now())),
          },
          active.controller.signal,
        );
        check(active);
        if (performance.now() >= deadline) break;
        this.compare(record, active, 'UI 状态', expectation.state, result.ok ? expectation.state : undefined);
        if (result.ok) {
          stableSince ??= performance.now();
          if (performance.now() - stableSince >= stable) {
            record.status = 'passed';
            record.finishedAt = Date.now();
            this.changed();
            await this.screenshotEvidence(active.run, record, active.controller.signal);
            return;
          }
        } else {
          stableSince = undefined;
          if (result.code !== 'TIMEOUT' && result.code !== 'WAIT_TIMEOUT')
            throw new TestError('ASSERTION_FAILED', 'UI 断言定位失败或目标不唯一。');
        }
        await sleep(Math.min(50, Math.max(1, deadline - performance.now())), active.controller.signal);
      }
      throw new TestError('ASSERTION_TIMEOUT', 'UI 状态未在观察窗口内满足预期。');
    } catch (error) {
      record.status = 'failed';
      record.finishedAt = Date.now();
      record.message = active.clean(errorMessage(error)).slice(0, 1024);
      throw error;
    }
  }
  private async uiGroup(active: Active, prepared: Prepared, raw: UiGroupExpectation) {
    const record = this.assertion(active, raw.id);
    const expectation = bindTemplates(raw, prepared.inputs, active.run.runId, active.vars);
    const deadline =
      active.assertionDeadlines.get(raw.id) ?? performance.now() + (expectation.timeoutMs ?? 30000);
    const stableForMs = expectation.stableForMs ?? 0;
    let stableSince: number | undefined;
    let lastObservation = '尚未读取 Flutter Widget 树';
    try {
      while (performance.now() < deadline) {
        check(active);
        const result = await this.host.execute(
          active.run.runId,
          'get_ui_snapshot',
          // Internal scope, evaluated atomically on the current Flutter tree.
          { source: 'flutter', maxNodes: 1000, scopeKey: expectation.ancestor.key },
          active.controller.signal,
        );
        check(active);
        if (!result.ok)
          throw new TestError(result.code ?? 'UI_SNAPSHOT_FAILED', result.message ?? '无法读取 Flutter UI。');
        const widgets = Array.isArray(result.widgets) ? (result.widgets as Array<Record<string, any>>) : [];
        if (result.truncated === true)
          throw new TestError('UI_SNAPSHOT_TRUNCATED', 'Flutter Widget 快照已截断，无法证明组合断言完整。');
        const keyValue = (value: unknown) =>
          value && typeof value === 'object' ? (value as { value?: unknown }).value : undefined;
        const ancestors = widgets.filter((widget) => keyValue(widget.key) === expectation.ancestor.key);
        if (ancestors.length > 1)
          throw new TestError('AMBIGUOUS_SELECTOR', '组合 UI 断言的祖先 Key 不唯一。');
        const ancestor = ancestors[0];
        let matched: Array<{ key: string | number }> = [];
        if (ancestor) {
          const descendants = widgets.filter((widget) => {
            const keys = Array.isArray(widget.ancestorKeys) ? widget.ancestorKeys.map(keyValue) : [];
            return widget === ancestor || keys.includes(expectation.ancestor.key);
          });
          const values: Array<{ key: string | number }> = [];
          let valid = true;
          for (const condition of expectation.all) {
            const candidates = descendants.filter((widget) => keyValue(widget.key) === condition.key);
            if (candidates.length > 1)
              throw new TestError('AMBIGUOUS_SELECTOR', `订单行内 Key 不唯一：${condition.key}`);
            const candidate = candidates[0];
            if (!candidate || candidate.visible !== true || candidate.obscured === true) {
              this.compare(
                record,
                active,
                `UI ${condition.key}`,
                '可见字段',
                candidate ? '不可见或遮挡' : undefined,
              );
              valid = false;
              break;
            }
            const observed = typeof candidate.text === 'string' ? candidate.text : undefined;
            this.compare(
              record,
              active,
              `UI ${condition.key}`,
              condition.textEquals ?? condition.decimalEquals,
              observed,
              sensitive(String(condition.key)),
            );
            if (condition.textEquals !== undefined && observed !== condition.textEquals) {
              valid = false;
              break;
            }
            if (condition.decimalEquals !== undefined && !decimalEquals(observed, condition.decimalEquals)) {
              valid = false;
              break;
            }
            values.push({
              key: typeof condition.key === 'string' ? active.clean(condition.key) : condition.key,
            });
          }
          if (valid) matched = values;
        }
        if (!ancestor) this.compare(record, active, 'UI 祖先', expectation.ancestor.key, undefined);
        lastObservation = ancestor
          ? matched.length
            ? '订单行字段均满足'
            : '订单行存在，但字段尚未同时满足'
          : '尚未找到本轮订单行';
        if (performance.now() < deadline && matched.length === expectation.all.length) {
          stableSince ??= performance.now();
          if (performance.now() - stableSince >= stableForMs) {
            record.status = 'passed';
            record.finishedAt = Date.now();
            record.evidence = {
              snapshotId: active.clean(String(result.snapshotId ?? '')),
              ancestorKey:
                typeof expectation.ancestor.key === 'string'
                  ? active.clean(expectation.ancestor.key)
                  : expectation.ancestor.key,
              widgets: matched,
            };
            this.changed();
            await this.screenshotEvidence(active.run, record, active.controller.signal);
            return;
          }
        } else stableSince = undefined;
        await sleep(Math.min(100, Math.max(1, deadline - performance.now())), active.controller.signal);
      }
      throw new TestError('ASSERTION_TIMEOUT', `组合 UI 断言超时；最后状态：${lastObservation}。`);
    } catch (error) {
      record.status = 'failed';
      record.finishedAt = Date.now();
      record.message = active.clean(errorMessage(error)).slice(0, 1024);
      throw error;
    }
  }
  private async screenshotEvidence(run: TestRun, assertion?: TestAssertionResult, signal?: AbortSignal) {
    try {
      await this.host.screenshotEvidence?.(run, assertion, signal);
    } catch {
      // Diagnostics must never replace an assertion or its original failure.
    }
  }
  private async captureFailure(active: Active, prepared: Prepared) {
    if (!active.run.steps.length || this.host.omitUiEvidence) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    try {
      const result = await this.host.execute(
        active.run.runId,
        'get_ui_snapshot',
        {
          source: this.host.uiSource ?? (prepared.backend === 'device' ? 'device' : 'flutter'),
          maxNodes: 20,
        },
        controller.signal,
      );
      if (result.ok && Array.isArray(result.widgets)) {
        const fields = [
          'ref',
          'type',
          'text',
          'semantics',
          'key',
          'testId',
          'enabled',
          'visible',
          'actionable',
        ];
        active.run.evidence = {
          ui: result.widgets.slice(0, 20).flatMap((widget: unknown) => {
            if (!widget || typeof widget !== 'object') return [];
            return [
              Object.fromEntries(
                fields.flatMap<[string, string | number | boolean]>((key) => {
                  const value = (widget as Record<string, unknown>)[key];
                  if (typeof value === 'string') return [[key, active.clean(value).slice(0, 512)]];
                  return typeof value === 'boolean' || typeof value === 'number' ? [[key, value]] : [];
                }),
              ),
            ];
          }),
        };
      }
    } catch {
      /* Evidence collection cannot replace the primary failure. */
    } finally {
      clearTimeout(timeout);
    }
  }
  private async perform(active: Active, prepared: Prepared, acquisition: Promise<void>) {
    let acquired = false,
      preparedAttempted = false;
    let observation: Promise<unknown> | undefined;
    const budget = prepared.test.timeoutMs ?? 120000;
    const started = performance.now();
    const arm = (ms: number) =>
      setTimeout(
        () => this.abort(active, new TestError('TEST_TIMEOUT', '测试超过总超时时间，操作结果需要检查。')),
        ms,
      );
    let timeout = arm(budget);
    const { run } = active;
    try {
      await acquisition;
      acquired = true;
      check(active);
      preparedAttempted = true;
      await this.host.prepare(
        run.runId,
        bindTemplates(prepared.test.sceneId, prepared.inputs, run.runId),
        prepared.mock,
        testNetworkRequirements(prepared.test),
        prepared.scenes,
        active.controller.signal,
      );
      run.mockSceneId =
        prepared.test.mode === 'real_api'
          ? null
          : (this.host.mockSceneId?.() ??
            bindTemplates(prepared.test.sceneId, prepared.inputs, run.runId) ??
            null);
      check(active);
      if (this.host.beforeSetup) {
        clearTimeout(timeout);
        const remaining = budget - (performance.now() - started);
        if (remaining <= 0) throw new TestError('TEST_TIMEOUT', '测试准备超时。');
        await this.host.beforeSetup(run.runId, active.controller.signal);
        check(active);
        timeout = arm(remaining);
      }
      if (prepared.test.requiresLogin) {
        clearTimeout(timeout);
        const remaining = budget - (performance.now() - started);
        if (remaining <= 0) throw new TestError('TEST_TIMEOUT', '测试准备超时。');
        await this.waitForLogin(active);
        check(active);
        timeout = arm(remaining);
      }
      for (const [index, setup] of (prepared.test.setup ?? []).entries()) {
        const execute = async () => {
          await this.workflow(
            active,
            prepared,
            setup.action,
            bindTemplates(setup.inputs ?? {}, prepared.inputs, run.runId),
            `setup${index + 1}`,
          );
        };
        if (index === 0 && this.host.loginSetup)
          await this.host.loginSetup(execute, active.controller.signal);
        else await execute();
      }
      check(active);
      await this.host.ready?.(run.runId, active.controller.signal);
      check(active);
      const runtimeErrorsAtStart = prepared.test.expect.noRuntimeErrors
        ? await this.host.runtimeErrors!(active.controller.signal)
        : 0;
      const baseline = structuredClone(await this.host.baseline());
      active.baseline = baseline;
      check(active);
      observation = this.observe(active, prepared, () => baseline).then(
        () => undefined,
        (error: unknown) => {
          this.abort(active, error);
          return error;
        },
      );
      if (prepared.test.steps) {
        for (const step of prepared.test.steps) {
          check(active);
          if ('action' in step) {
            const execute = () =>
              this.workflow(
                active,
                prepared,
                step.action,
                step.action.sceneId === prepared.test.action.sceneId &&
                  step.action.actionId === prepared.test.action.actionId &&
                  !step.inputs
                  ? prepared.inputs
                  : bindTemplates(step.inputs ?? {}, prepared.inputs, run.runId),
                step.id,
              );
            if (this.host.aroundAction)
              await this.host.aroundAction(step.id, execute, active.controller.signal);
            else await execute();
          } else if ('selectOutcome' in step) {
            await this.selectOutcome(active, prepared, step);
          } else if ('runtime' in step) {
            if (!this.host.runtime)
              throw new TestError('RUNTIME_UNAVAILABLE', '此运行器无法控制 Flutter 热更新。');
            const timeoutMs = step.timeoutMs ?? 30000;
            const startedAt = Date.now();
            const checkpointStep: WorkflowStepResult = {
              id: step.id,
              path: step.id,
              sceneId: prepared.test.action.sceneId,
              actionId: prepared.test.action.actionId,
              tool: step.runtime,
              status: 'running',
              startedAt,
            };
            run.steps.push(checkpointStep);
            this.changed();
            try {
              const timings = await this.host.runtime(step.runtime, active.controller.signal, timeoutMs);
              if (timings) checkpointStep.timings = timings;
              checkpointStep.status = 'completed';
            } catch (error) {
              checkpointStep.status = 'uncertain';
              throw new TestError('RUNTIME_UNCONFIRMED', active.clean(errorMessage(error)), true);
            } finally {
              checkpointStep.finishedAt = Date.now();
              checkpointStep.durationMs = checkpointStep.finishedAt - startedAt;
              this.changed();
            }
            const source = await this.host.clock?.();
            active.checkpoints.set(`${step.id}.ready`, {
              monotonic: performance.now(),
              ...(source === undefined ? {} : { source }),
            });
          } else {
            const checkpoint = step.since ? active.checkpoints.get(step.since) : undefined;
            if (step.since && !checkpoint)
              throw new TestError('CHECKPOINT_MISSING', `等待步骤的起点尚未发生：${step.since}`);
            const expectation = [
              ...(prepared.test.expect.http ?? []),
              ...(prepared.test.expect.ws ?? []),
              ...(prepared.test.expect.ui ?? []),
              ...(prepared.test.expect.uiGroups ?? []),
            ].find(({ id }) => id === step.await)!;
            const timeoutMs =
              step.timeoutMs ?? ('timeoutMs' in expectation ? expectation.timeoutMs : undefined) ?? 30000;
            active.assertionDeadlines.set(
              step.await,
              (checkpoint?.monotonic ?? performance.now()) + timeoutMs,
            );
            const waiting: WorkflowStepResult = {
              id: step.await,
              path: `await/${step.await}${step.since ? ` <- ${step.since}` : ''}`,
              sceneId: prepared.test.action.sceneId,
              actionId: prepared.test.action.actionId,
              tool: 'await',
              status: 'running',
              startedAt: Date.now(),
              wait: {
                since: step.since,
                budgetMs: timeoutMs,
                remainingAtStartMs: Math.max(
                  0,
                  (active.assertionDeadlines.get(step.await) ?? 0) - performance.now(),
                ),
              },
            };
            run.steps.push(waiting);
            this.changed();
            try {
              if (expectation && (prepared.test.expect.ui ?? []).some(({ id }) => id === step.await))
                await this.ui(active, prepared, expectation as UiExpectation);
              else if ((prepared.test.expect.uiGroups ?? []).some(({ id }) => id === step.await))
                await this.uiGroup(
                  active,
                  prepared,
                  (prepared.test.expect.uiGroups ?? []).find(({ id }) => id === step.await)!,
                );
              else {
                let observation = '',
                  publishAt = 0;
                while (this.assertion(active, step.await).status === 'pending') {
                  check(active);
                  if (performance.now() >= publishAt) {
                    const current = JSON.stringify(this.assertion(active, step.await).observation);
                    if (current && current !== observation) {
                      observation = current;
                      this.changed();
                    }
                    publishAt = performance.now() + 250;
                  }
                  await sleep(20, active.controller.signal);
                }
                check(active);
                if (this.assertion(active, step.await).status !== 'passed')
                  throw new TestError('ASSERTION_FAILED', `等待断言失败：${step.await}`);
              }
              active.checkpoints.set(`${step.await}.passed`, {
                monotonic: performance.now(),
                source: await this.host.clock?.(),
              });
              if (
                [...(prepared.test.expect.ui ?? []), ...(prepared.test.expect.uiGroups ?? [])].some(
                  ({ id }) => id === step.await,
                )
              )
                await this.dispatchEvents(active, prepared, step.await);
              waiting.status = 'completed';
            } catch (error) {
              waiting.status = 'failed';
              throw error;
            } finally {
              waiting.finishedAt = Date.now();
              waiting.durationMs = waiting.finishedAt - waiting.startedAt!;
              this.changed();
            }
          }
        }
      } else {
        await this.workflow(active, prepared, prepared.test.action, prepared.inputs, 'main');
      }
      active.flowFinished = true;
      while (
        !run.assertions
          .filter((item) => item.kind === 'http' || item.kind === 'ws')
          .every((item) => item.status === 'passed')
      ) {
        check(active);
        await sleep(40, active.controller.signal);
      }
      for (const expectation of prepared.test.expect.ui ?? [])
        if (this.assertion(active, expectation.id).status !== 'passed')
          await this.ui(active, prepared, expectation);
      for (const expectation of prepared.test.expect.uiGroups ?? [])
        if (this.assertion(active, expectation.id).status !== 'passed')
          await this.uiGroup(active, prepared, expectation);
      if (prepared.test.expect.noRuntimeErrors) {
        const assertion = this.assertion(active, 'no-runtime-errors');
        const count = (await this.host.runtimeErrors!(active.controller.signal)) - runtimeErrorsAtStart;
        assertion.finishedAt = Date.now();
        assertion.status = count > 0 ? 'failed' : 'passed';
        assertion.message = count > 0 ? `观察到 ${count} 次运行时异常。` : '观察窗口内未捕获运行时异常。';
        if (count > 0) throw new TestError('ASSERTION_RUNTIME_ERROR', assertion.message);
      }
      if (prepared.test.expect.noVisualStall) {
        const { kind, durationMs } = prepared.test.expect.noVisualStall;
        const assertion = this.assertion(active, 'no-visual-stall');
        const start = performance.now();
        let first: number | undefined;
        let stalled = false;
        const interval = Math.min(200, Math.floor(durationMs / 3));
        do {
          check(active);
          const signal = AbortSignal.any([active.controller.signal, AbortSignal.timeout(2000)]);
          const observed = await this.host.visualState!(signal);
          signal.throwIfAborted();
          const now = performance.now();
          first = observed[kind] ? (first ?? now) : undefined;
          if (first !== undefined && now - first >= durationMs) {
            stalled = true;
            break;
          }
          if (now - start >= durationMs + 1000) break;
          await delay(interval, undefined, { signal: active.controller.signal });
        } while (true);
        assertion.finishedAt = Date.now();
        assertion.status = stalled ? 'failed' : 'passed';
        assertion.evidence = { durationMs: Math.round(performance.now() - start) };
        const stateName = kind === 'blank' ? '空白' : 'Loading';
        assertion.message = stalled
          ? `观察到持续至少 ${durationMs} 毫秒的${stateName}。`
          : `观察窗口内未检测到持续 ${durationMs} 毫秒的${stateName}。`;
        if (stalled) throw new TestError('ASSERTION_VISUAL_STALL', assertion.message);
      }
      active.assertionsFinished = true;
      const error = await observation;
      if (error) throw error;
      check(active);
      if (this.host.afterVerified) {
        clearTimeout(timeout);
        active.mutationDispatched = false;
        try {
          await this.host.afterVerified(run.runId, active.controller.signal);
        } catch (error) {
          if ((error as { uncertain?: boolean })?.uncertain) active.actionUncertain = true;
          throw error;
        }
        check(active);
      }
      run.status = 'passed';
    } catch (error) {
      this.abort(active, error);
      await active.inner?.waitForIdle();
      await observation;
      const primary = active.controller.signal.reason ?? error;
      const value = primary as { code?: unknown; message?: unknown; uncertain?: unknown };
      const code = typeof value?.code === 'string' ? value.code : 'TEST_FAILED';
      const uncertain =
        active.actionUncertain ||
        value?.uncertain === true ||
        (['CANCELLED', 'TEST_TIMEOUT', 'SESSION_INVALIDATED'].includes(code) && active.mutationDispatched);
      run.status = uncertain
        ? 'uncertain'
        : code === 'CANCELLED'
          ? 'cancelled'
          : code.startsWith('ASSERTION') || code.startsWith('AMBIGUOUS') || code === 'EXTRACTION_FAILED'
            ? 'failed'
            : 'error';
      run.failure = {
        code: code.slice(0, 128),
        message: active
          .clean(typeof value?.message === 'string' ? value.message : '测试执行失败。')
          .slice(0, 2048),
        uncertain,
      };
      if (!prepared.test.requiresLogin || run.steps[0]?.status === 'completed')
        await this.captureFailure(active, prepared);
    } finally {
      clearTimeout(timeout);
      if (run.status === 'passed') await this.captureFailure(active, prepared);
      let terminal = run.status;
      run.status = 'running';
      if (preparedAttempted && this.host.screenshotEvidence)
        await this.screenshotEvidence({ ...run, status: terminal });
      for (const event of run.events) if (event.status === 'pending') event.status = 'skipped';
      try {
        if (preparedAttempted) {
          await this.host.cleanup(run.runId, terminal);
          run.cleanup.status = 'completed';
        } else run.cleanup.status = 'skipped';
      } catch (error) {
        const detail =
          error instanceof TestError ? active.clean(error.message) : '测试临时 Mock 状态清理失败。';
        run.cleanup = { status: 'failed', message: detail };
        terminal =
          terminal === 'uncertain' || (error instanceof TestError && error.uncertain) ? 'uncertain' : 'error';
        run.failure ??= {
          code: error instanceof TestError ? error.code : 'TEST_CLEANUP_FAILED',
          message: detail,
          uncertain: terminal === 'uncertain',
        };
        if (run.failure.code !== 'TEST_CLEANUP_FAILED') run.failure.message += '；临时 Mock 清理失败。';
      }
      try {
        if (acquired) await this.host.release(run.runId);
      } catch {
        terminal = 'uncertain';
        run.failure = { code: 'TEST_RELEASE_FAILED', message: '测试运行资源释放未确认。', uncertain: true };
      }
      run.status = terminal;
      run.finishedAt = Date.now();
      run.durationMs = run.finishedAt - run.startedAt;
      run.message =
        terminal === 'passed'
          ? '测试通过，操作与全部业务断言已完成。'
          : terminal === 'uncertain'
            ? '操作结果未确认，不自动重试。'
            : terminal === 'cancelled'
              ? '测试已取消，已执行的业务操作不会自动回滚。'
              : '测试未通过，请检查失败步骤与断言。';
      if (this.active === active) this.active = undefined;
      this.changed();
    }
  }
  async waitForIdle() {
    await this.active?.completion;
  }
  async dispose() {
    this.disposed = true;
    const active = this.active;
    if (active) {
      active.run.cancelRequested = true;
      this.abort(active, new TestError('CANCELLED', '测试会话已关闭。'));
      await active.completion;
    }
  }
}
