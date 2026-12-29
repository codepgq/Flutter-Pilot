import { z } from 'zod';
import { uiSelectorSchema } from '../automation/tools';
import { validateTestMock, type TestMock } from './mock-model';

const name = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/);
const variable = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const text = z.string().max(16384);
const pointer = z
  .string()
  .max(1024)
  .refine((v) => v === '' || /^\/(?:[^~]|~[01])*$/.test(v));
const duration = z.number().int().min(100).max(300000).optional();
const json: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string().max(16384),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(json).max(1000),
    z.record(z.string().max(1024), json),
  ]),
);
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
const fields = z.record(pointer, json).refine((v) => Object.keys(v).length <= 100);
const stableSelector = uiSelectorSchema.superRefine((value, ctx) => {
  if (value.ref !== undefined || value.ancestor?.ref !== undefined)
    ctx.addIssue({ code: 'custom', message: '测试必须使用稳定选择器。' });
});
const http = z
  .object({
    id: name,
    match: z
      .object({
        method: z
          .string()
          .regex(/^[A-Za-z]+$/)
          .optional(),
        host: text.min(1).optional(),
        path: text.min(1).optional(),
      })
      .strict()
      .refine((v) => Object.values(v).some((x) => x !== undefined)),
    requestJson: fields.optional(),
    responseJson: fields.optional(),
    status: z.number().int().min(100).max(599).optional(),
    mocked: z.boolean().optional(),
    ruleId: z.string().min(1).max(256).optional(),
    extract: z.record(variable, pointer).optional(),
    timeoutMs: duration,
    count: z
      .object({
        exactly: z.number().int().min(0).max(10000).optional(),
        min: z.number().int().min(0).max(10000).optional(),
        max: z.number().int().min(0).max(10000).optional(),
        settleMs: z.number().int().min(100).max(30000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.count && [v.count.exactly, v.count.min, v.count.max].every((value) => value === undefined))
      ctx.addIssue({ code: 'custom', message: '请求次数断言至少需要 exactly、min 或 max。' });
    if (v.count?.exactly !== undefined && (v.count.min !== undefined || v.count.max !== undefined))
      ctx.addIssue({ code: 'custom', message: '请求次数断言不能同时使用 exactly 与 min/max。' });
    if (v.count?.min !== undefined && v.count.max !== undefined && v.count.min > v.count.max)
      ctx.addIssue({ code: 'custom', message: '请求次数 min 不能大于 max。' });
    if (
      v.count &&
      (v.count.exactly ?? v.count.min ?? 0) === 0 &&
      (v.status !== undefined ||
        v.responseJson ||
        v.requestJson ||
        v.extract ||
        v.mocked !== undefined ||
        v.ruleId !== undefined)
    )
      ctx.addIssue({ code: 'custom', message: '可能零匹配的请求计数不能同时验证或提取一条回执。' });
  });
const ws = z
  .object({
    id: name,
    url: text.optional(),
    direction: z.enum(['inbound', 'outbound']).optional(),
    json: fields.optional(),
    contains: text.optional(),
    outcome: z.enum(['original', 'replaced', 'dropped', 'synthetic']).optional(),
    timeoutMs: duration,
  })
  .strict()
  .refine(
    (v) => v.url !== undefined || v.json !== undefined || v.contains !== undefined,
    'WS 断言须指定 URL、JSON 或文字条件。',
  );
const ui = z
  .object({
    id: name,
    selector: stableSelector,
    state: z.enum(['present', 'absent', 'visible', 'enabled', 'actionable', 'text_equals', 'text_contains']),
    text: text.optional(),
    timeoutMs: duration,
    stableForMs: z.number().int().min(100).max(30000).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.state.startsWith('text_') && v.text === undefined)
      ctx.addIssue({ code: 'custom', message: '文字断言需要 text。' });
    if (v.stableForMs !== undefined && v.stableForMs > (v.timeoutMs ?? 30000))
      ctx.addIssue({ code: 'custom', message: '稳定观察时间不能超过断言超时。' });
  });
const uiGroup = z
  .object({
    id: name,
    ancestor: z
      .object({
        source: z.literal('flutter').optional(),
        key: z.union([z.string().min(1).max(512), z.number().int().safe()]),
      })
      .strict(),
    all: z
      .array(
        z
          .object({
            key: z.union([z.string().min(1).max(512), z.number().int().safe()]),
            textEquals: text.optional(),
            decimalEquals: z
              .string()
              .max(512)
              .refine((value) => /\$\{/.test(value) || /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value))
              .optional(),
          })
          .strict()
          .refine(
            (v) => (v.textEquals === undefined) !== (v.decimalEquals === undefined),
            '每个 UI 条件必须且只能指定一种比较方式。',
          ),
      )
      .min(1)
      .max(50),
    timeoutMs: duration,
    stableForMs: z.number().int().min(100).max(30000).optional(),
  })
  .strict();
const actionReference = z
  .object({
    sceneId: z
      .string()
      .min(1)
      .max(128)
      .refine((value) => value.trim().length > 0 && !value.includes('${')),
    actionId: name,
  })
  .strict();
const outcome = z
  .object({
    id: name,
    when: z.union([http, ws]),
    action: actionReference.optional(),
    inputs: z.record(variable, text).optional(),
    ui: z.array(ui).max(20).optional(),
    uiGroups: z.array(uiGroup).max(20).optional(),
  })
  .strict()
  .refine(
    (value) =>
      !('count' in value.when || 'extract' in value.when) && !!(value.ui?.length || value.uiGroups?.length),
    '结果分支需要唯一网络证据及至少一条 UI 断言。',
  );
const test = z
  .object({
    id: name,
    name: z.string().trim().min(1).max(256),
    tags: z.array(z.string().trim().min(1).max(64)).max(64).optional(),
    mode: z.enum(['mock_scene', 'real_api']).optional(),
    requiresLogin: z.boolean().optional(),
    groupId: z.string().trim().min(1).max(128).optional(),
    action: actionReference.optional(),
    steps: z
      .array(
        z.union([
          z
            .object({ id: name, action: actionReference, inputs: z.record(variable, text).optional() })
            .strict(),
          z.object({ await: name, since: name.optional(), timeoutMs: duration }).strict(),
          z.object({ id: name, selectOutcome: z.literal(true), since: name, timeoutMs: duration }).strict(),
          z
            .object({ id: name, runtime: z.enum(['hot_reload', 'hot_restart']), timeoutMs: duration })
            .strict(),
        ]),
      )
      .min(1)
      .max(200)
      .optional(),
    inputs: z.record(variable, text).optional(),
    setup: z
      .array(z.object({ action: actionReference, inputs: z.record(variable, text).optional() }).strict())
      .max(20)
      .optional(),
    sceneId: z
      .string()
      .min(1)
      .max(128)
      .refine((value) => value.trim().length > 0)
      .optional(),
    mock: z.unknown().optional(),
    timeoutMs: duration,
    expect: z
      .object({
        http: z.array(http).max(100).optional(),
        ws: z.array(ws).max(100).optional(),
        ui: z.array(ui).max(100).optional(),
        uiGroups: z.array(uiGroup).max(100).optional(),
        noRuntimeErrors: z.literal(true).optional(),
        noVisualStall: z
          .object({
            kind: z.enum(['blank', 'loading']),
            durationMs: z.number().int().min(250).max(120000),
          })
          .strict()
          .optional(),
      })
      .strict(),
    outcomes: z.array(outcome).min(2).max(10).optional(),
    events: z
      .array(
        z
          .object({
            id: name,
            after: name,
            url: text,
            connectionKey: name.optional(),
            outboundContains: z.string().trim().min(1).max(512).optional(),
            text: z.string().max(256 * 1024),
          })
          .strict(),
      )
      .max(100)
      .optional(),
  })
  .strict();
export type HttpExpectation = z.infer<typeof http>;
export type WsExpectation = z.infer<typeof ws>;
export type UiExpectation = z.infer<typeof ui>;
export type UiGroupExpectation = z.infer<typeof uiGroup>;
export type ActionReference = z.infer<typeof actionReference>;
export type TestStep = NonNullable<z.infer<typeof test>['steps']>[number];
export type TestCase = Omit<z.infer<typeof test>, 'mock' | 'action'> & {
  action: ActionReference;
  mock?: TestMock;
};
export interface TestDocument {
  version: 2 | 3;
  tests: TestCase[];
}
export class TestError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly uncertain = false,
  ) {
    super(message);
  }
}
const invalid = (message: string): never => {
  throw new TestError('INVALID_TEST', message);
};
const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

/** Deliberately small template language: no evaluation, expressions, or recursive expansion. */
export function validateTemplates(
  value: unknown,
  inputs: Set<string>,
  vars: Set<string>,
  allowVars = true,
): void {
  if (typeof value === 'string') {
    if (value.replace(/\$\{[^}]*\}/g, '').includes('${')) invalid('测试模板缺少结束符。');
    for (const match of value.matchAll(/\$\{([^}]*)\}/g)) {
      const expression = match[1] ?? '';
      if (expression === 'run.id') continue;
      const part = /^(inputs|vars)\.([A-Za-z][A-Za-z0-9_]{0,63})$/.exec(expression);
      if (!part?.[2] || (part[1] === 'inputs' ? !inputs.has(part[2]) : !allowVars || !vars.has(part[2])))
        invalid('测试模板引用了未知变量或不支持的表达式。');
    }
  } else if (value && typeof value === 'object')
    for (const [key, item] of Object.entries(value)) {
      if (key.includes('${')) invalid('测试模板只能用于字段值，不能用于字段名称或 JSON Pointer。');
      validateTemplates(item, inputs, vars, allowVars);
    }
}
export function bindTemplates<T>(
  value: T,
  inputs: Record<string, string>,
  runId: string,
  vars: Record<string, JsonValue> = {},
): T {
  if (typeof value === 'string')
    return value.replace(/\$\{([^}]*)\}/g, (_whole, expression: string) => {
      if (expression === 'run.id') return runId;
      const part = /^(inputs|vars)\.([A-Za-z][A-Za-z0-9_]{0,63})$/.exec(expression);
      const source = part?.[1] === 'inputs' ? inputs : vars;
      if (!part?.[2] || !own(source, part[2]))
        throw new TestError('TEST_VARIABLE_UNAVAILABLE', '测试依赖的变量尚不可用。');
      const item = source[part[2]];
      return typeof item === 'string' ? item : JSON.stringify(item);
    }) as T;
  if (Array.isArray(value)) return value.map((v) => bindTemplates(v, inputs, runId, vars)) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => {
        if (key.includes('${')) invalid('测试模板只能用于字段值。');
        return [key, bindTemplates(item, inputs, runId, vars)];
      }),
    ) as T;
  return value;
}
export function parseJsonTemplate(text: string): JsonValue {
  try {
    return JSON.parse(text) as JsonValue;
  } catch {
    return invalid('Mock 正文及事件模板必须为有效 JSON，模板应放在 JSON 字符串值内。');
  }
}
/** Parse before substitution so quotes and backslashes in input stay JSON data. */
export function bindJsonTemplate(
  text: string,
  inputs: Record<string, string>,
  runId: string,
  vars: Record<string, JsonValue> = {},
): string {
  return JSON.stringify(bindTemplates(parseJsonTemplate(text), inputs, runId, vars));
}
export function bindTestMock(
  mock: TestMock | undefined,
  inputs: Record<string, string>,
  runId: string,
): TestMock | undefined {
  if (!mock) return undefined;
  const copy = structuredClone(mock);
  const bodies = copy.states.map((state) =>
    state.httpRules.map((rule) => {
      const body = rule.mock!.body;
      rule.mock!.body = '';
      return body;
    }),
  );
  const bound = bindTemplates(copy, inputs, runId);
  bound.states.forEach((state, stateIndex) =>
    state.httpRules.forEach((rule, ruleIndex) => {
      const original = bodies[stateIndex]?.[ruleIndex];
      if (original === undefined) throw new TestError('INVALID_TEST', '测试规则缺少对应的响应正文。');
      rule.mock!.body = original.includes('${') ? bindJsonTemplate(original, inputs, runId) : original;
    }),
  );
  return validateTestMock(bound);
}
export function validateTestDocument(value: unknown): TestDocument {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const document = value as { version?: unknown; tests?: unknown };
    if (
      document.version === 1 ||
      (Array.isArray(document.tests) &&
        document.tests.some(
          (item) =>
            item &&
            typeof item === 'object' &&
            ('workflowId' in item ||
              (Array.isArray(item.setup) &&
                item.setup.some(
                  (entry: unknown) => entry && typeof entry === 'object' && 'workflowId' in entry,
                ))),
        ))
    )
      return invalid(
        '旧版测试配置不受支持；version: 2 请使用 action: { sceneId, actionId }，或迁移到支持有序步骤的 version: 3。',
      );
  }
  const parsed = z
    .object({ version: z.union([z.literal(2), z.literal(3)]), tests: z.array(test) })
    .strict()
    .safeParse(value);
  if (!parsed.success)
    return invalid(`测试配置格式无效（${parsed.error.issues[0]?.path.join('.') || 'document'}）。`);
  const { version } = parsed.data;
  const ids = new Set<string>();
  const tests = parsed.data.tests.map((item): TestCase => {
    if (ids.has(item.id)) invalid(`测试 ID 重复：${item.id}`);
    ids.add(item.id);
    if (item.mode === 'real_api') {
      if (
        item.sceneId !== undefined ||
        item.mock !== undefined ||
        item.events?.length ||
        item.steps?.some((step) => 'runtime' in step)
      )
        invalid('real_api 仅复用 Scene 操作，不能指定 Mock 场景、临时 Mock、注入事件或重启步骤。');
      for (const check of [
        ...(item.expect.http ?? []),
        ...(item.expect.ws ?? []),
        ...(item.outcomes ?? []).map((branch) => branch.when),
      ]) {
        if (
          'match' in check
            ? check.mocked === true || check.ruleId !== undefined
            : check.outcome !== undefined && check.outcome !== 'original'
        )
          invalid('real_api 只能断言未修改的真实 HTTP 和 WS 消息。');
      }
    }
    const steps = item.steps;
    let action = item.action;
    if (version === 2 && (!action || steps || item.outcomes))
      invalid('version: 2 必须保留 action 字段，不能包含 version: 3 steps。');
    if (version === 3 && !steps && !action) invalid('version: 3 需要 action 或 steps。');
    if (!action && steps) action = steps.find((step) => 'action' in step)?.action;
    if (!action) invalid('测试至少需要一个 action 步骤。');
    if (version === 3 && steps && item.action)
      invalid('version: 3 请在 steps 中声明 action，避免流程顺序不明确。');
    if (version === 2 && (item.expect.uiGroups || item.expect.http?.some((entry) => entry.count)))
      invalid('组合 UI 和请求次数断言需要 version: 3。');
    if ((steps?.filter((step) => 'selectOutcome' in step).length ?? 0) !== (item.outcomes ? 1 : 0))
      invalid('outcomes 必须有且只有一个 selectOutcome 步骤。');
    const outcomeIds = item.outcomes?.map(({ id }) => id) ?? [];
    if (new Set(outcomeIds).size !== outcomeIds.length) invalid('结果分支 ID 重复。');
    if (steps) {
      const stepIds = new Set<string>();
      const checkpoints = new Set<string>();
      const awaited = new Set<string>();
      const network = [...(item.expect.http ?? []), ...(item.expect.ws ?? [])].map(({ id }) => id);
      for (const step of steps) {
        if ('await' in step) {
          if (awaited.has(step.await)) invalid(`重复等待同一断言：${step.await}`);
          if (
            ![
              ...network,
              ...(item.expect.ui ?? []).map(({ id }) => id),
              ...(item.expect.uiGroups ?? []).map(({ id }) => id),
            ].includes(step.await)
          )
            invalid(`await 引用了不存在的断言：${step.await}`);
          if (step.since && !checkpoints.has(step.since))
            invalid(`await since 必须引用此前的检查点：${step.since}`);
          const netIndex = network.indexOf(step.await);
          if (netIndex >= 0 && network.slice(0, netIndex).some((id) => !awaited.has(id)))
            invalid('有序网络断言必须按 HTTP、WS 配置顺序等待。');
          awaited.add(step.await);
          checkpoints.add(`${step.await}.passed`);
          continue;
        }
        if (stepIds.has(step.id)) invalid('测试步骤 ID 重复。');
        stepIds.add(step.id);
        if ('action' in step) checkpoints.add(`${step.id}.dispatch`);
        if ('runtime' in step) checkpoints.add(`${step.id}.ready`);
        if ('selectOutcome' in step && !checkpoints.has(step.since))
          invalid('selectOutcome 须引用此前的检查点。');
      }
    }
    const result = {
      ...item,
      action,
      mock: item.mock === undefined ? undefined : validateTestMock(item.mock),
    } as TestCase;
    const assertions = [
      ...(item.expect.http ?? []),
      ...(item.expect.ws ?? []),
      ...(item.expect.ui ?? []),
      ...(item.expect.uiGroups ?? []),
      ...(item.expect.noRuntimeErrors ? [{ id: 'no-runtime-errors' }] : []),
      ...(item.expect.noVisualStall ? [{ id: 'no-visual-stall' }] : []),
    ];
    if (!assertions.length && !item.outcomes?.length) invalid('Test Case 至少需要一项业务断言。');
    const assertionIds = new Set<string>();
    for (const assertion of [
      ...assertions,
      ...(item.outcomes ?? []).flatMap(({ when, ui, uiGroups }) => [
        when,
        ...(ui ?? []),
        ...(uiGroups ?? []),
      ]),
    ]) {
      if (assertionIds.has(assertion.id)) invalid('测试断言 ID 重复。');
      assertionIds.add(assertion.id);
    }
    const variables = new Set<string>();
    for (const expectation of item.expect.http ?? [])
      for (const key of Object.keys(expectation.extract ?? {})) {
        if (variables.has(key)) invalid('提取变量名称重复。');
        variables.add(key);
      }
    const eventIds = new Set<string>();
    for (const event of item.events ?? []) {
      if (eventIds.has(event.id)) invalid('事件 ID 重复。');
      eventIds.add(event.id);
      const afterHttp = (item.expect.http ?? []).some(({ id }) => id === event.after);
      const afterUI =
        version === 3 &&
        [...(item.expect.ui ?? []), ...(item.expect.uiGroups ?? [])].some(({ id }) => id === event.after) &&
        item.steps?.some((step) => 'await' in step && step.await === event.after);
      if (!afterHttp && !afterUI) invalid('事件须关联 HTTP 断言，或 v3 steps 中显式等待的 UI 检查点。');
      parseJsonTemplate(event.text);
    }
    return result;
  });
  return { version, tests };
}

/** Scene snapshot dependencies, including cross-scene action steps. */
export function testActionReferences(test: TestCase): ActionReference[] {
  const refs = [
    ...(test.steps?.length === 0 ? [] : [test.action]),
    ...(test.setup ?? []).map(({ action }) => action),
    ...(test.steps ?? []).flatMap((step) => ('action' in step ? [step.action] : [])),
    ...(test.outcomes ?? []).flatMap(({ action }) => (action ? [action] : [])),
  ];
  return [...new Map(refs.map((ref) => [JSON.stringify([ref.sceneId, ref.actionId]), ref])).values()];
}
