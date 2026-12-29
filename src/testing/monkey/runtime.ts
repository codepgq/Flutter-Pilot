import type { DebugBatchReport } from '../debug-runner';
import type { SceneDocument } from '../../scene-model';
import type { UiResult } from '../../vm/ui';
import { WorkflowController } from '../../workflows/controller';
import { compileSceneAction } from '../../workflows/model';
import { confirmForeground, flutterForeground, type BoundaryAdapter } from './app-boundary';
import { TestError } from '../model';
import { outcome, safelySkippedInput, type Adapter } from './engine';
import {
  combineMonkeyIgnoreTargets,
  type Diagnostic,
  type MonkeyConfig,
  type NetworkReceipt,
  type Observation,
} from './model';
import { createHash } from 'node:crypto';
import type { HistoryEntry } from '../../model';
import type { WsMessage } from '../../ws/model';
import { diagnosticHash } from '../../browser/monkey-isolation';

export type Execute = (tool: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<UiResult>;
export interface MonkeyRuntime {
  config: MonkeyConfig;
  expectedHash: string;
  handoff?(
    phase: 'login' | 'release',
    signal: AbortSignal,
    check: () => Promise<void>,
    platform?: string,
  ): Promise<void>;
  startupErrors?(errors: Diagnostic[]): void;
  run(adapter: Adapter, snapshot: SceneDocument, batch: DebugBatchReport, signal: AbortSignal): Promise<void>;
}

export function monkeyIgnoreArgs(config: MonkeyConfig) {
  return config.runtime === 'flutter'
    ? { ignoreWidgetKeys: config.ignoreTargets?.widgetKeys }
    : { ignoreTestIds: config.ignoreTargets?.testIds };
}

export function monkeySceneArgs(config: MonkeyConfig) {
  const ignoreTargets = combineMonkeyIgnoreTargets(config.ignoreTargets, config.deferTargets);
  return {
    ...monkeyIgnoreArgs({ ...config, ignoreTargets }),
    ...(config.runtime === 'web' ? { deferExternal: true } : {}),
  };
}

function sceneController(
  config: MonkeyConfig,
  snapshot: SceneDocument,
  execute: Execute,
  signal: AbortSignal,
) {
  return new WorkflowController(
    { read: async () => snapshot },
    {
      vmTap: config.runtime === 'flutter',
      acquire: async () => signal.throwIfAborted(),
      release: async () => {},
      execute: (_owner, tool, args, actionSignal) =>
        execute(tool, { ...args, ...monkeySceneArgs(config) }, AbortSignal.any([signal, actionSignal])),
      changed: () => {},
    },
  );
}

export function sceneRecovery(config: MonkeyConfig, snapshot: SceneDocument, execute: Execute) {
  return config.reset
    ? async (signal: AbortSignal) => {
        const controller = sceneController(config, snapshot, execute, signal);
        try {
          for (const ref of [config.reset, config.verify]) {
            if (!ref) continue;
            const started = await controller.start(
              ref.sceneId,
              ref.actionId,
              {},
              config.runtime === 'flutter' ? 'flutter' : 'auto',
            );
            await controller.waitForIdle();
            const { run: receipt } = controller.get(started.runId);
            if (receipt.status !== 'completed')
              throw new TestError(
                receipt.failure?.code ?? 'RECOVERY_FAILED',
                '场景恢复或起点验证失败。',
                receipt.status === 'uncertain',
              );
          }
        } finally {
          await controller.dispose();
        }
      }
    : undefined;
}

export function focusScene(
  config: MonkeyConfig,
  snapshot: SceneDocument,
  execute: Execute,
): Adapter['focus'] {
  const focus = config.planning?.focus ?? [];
  if (config.mode !== 'planned' || !focus.some(({ entry }) => 'action' in entry)) return;
  const platform = config.runtime === 'flutter' ? 'flutter' : 'auto';
  return async (index, signal, maxSteps, journal) => {
    const entry = focus[index]?.entry;
    if (!entry || !('action' in entry)) return { result: 'unavailable', steps: 0 };
    const compile = ({ sceneId, actionId }: typeof entry.action) =>
      compileSceneAction(snapshot, sceneId, actionId, {}, platform);
    const action = compile(entry.action);
    const firstInput = action.steps.findIndex(({ tool }) => tool !== 'wait_for_widget');
    const start = entry.start ? compile(entry.start).steps : action.steps.slice(0, Math.max(0, firstInput));
    if (
      !start.some((step) => step.tool === 'wait_for_widget' && step.args.state !== 'absent') ||
      start.some((step) => step.tool !== 'wait_for_widget') ||
      firstInput < 0 ||
      action.steps.filter(({ tool }) => tool !== 'wait_for_widget').length > maxSteps
    )
      return { result: 'unavailable', steps: 0 };

    // Recheck inputs at the action boundary through the normal Scene runner.
    for (const step of start) {
      const result = await execute(
        step.tool,
        {
          ...step.args,
          ...monkeyIgnoreArgs(config),
          timeoutMs: Math.min(750, Number(step.args.timeoutMs ?? 750)),
        },
        signal,
      );
      if (!result.ok) return { result: 'unavailable', steps: 0 };
    }
    let steps = 0;
    const controller = sceneController(
      config,
      snapshot,
      async (tool, args, until) => {
        if (tool === 'wait_for_widget') return execute(tool, args, until);
        await journal.dispatch(tool);
        steps++;
        let result: UiResult;
        try {
          result = await execute(tool, args, until);
        } catch (error) {
          const failure = outcome(error, 'FOCUS_UNCONFIRMED');
          if (failure.uncertain || until.aborted || !safelySkippedInput(failure.code)) {
            await journal.confirm({ ok: false, code: failure.code, uncertain: true });
            throw new TestError(failure.code, '重点入口执行结果未确认。', true);
          }
          result = { ok: false, code: failure.code, dispatched: false };
        }
        const uncertain =
          result.uncertain === true || (!result.ok && result.dispatched === true) || until.aborted;
        await journal.confirm({ ok: result.ok, code: result.code, uncertain });
        if (uncertain)
          throw new TestError(result.code ?? 'FOCUS_UNCONFIRMED', '重点入口执行结果未确认。', true);
        return result;
      },
      signal,
    );
    try {
      const run = async (ref: typeof entry.action) => {
        const started = await controller.start(ref.sceneId, ref.actionId, {}, platform);
        await controller.waitForIdle();
        const { run } = controller.get(started.runId);
        if (run.status === 'uncertain')
          throw new TestError(run.failure?.code ?? 'FOCUS_UNCONFIRMED', '重点入口执行结果未确认。', true);
        return run.status === 'completed';
      };
      if (!(await run(entry.action))) return { result: steps ? 'blocked' : 'unavailable', steps };
      if (!(await run(entry.verify))) return { result: 'blocked', steps };
      return { result: 'entered', steps };
    } finally {
      await controller.dispose();
    }
  };
}

export function flutterBoundary(
  read: (signal: AbortSignal) => Promise<UiResult>,
  native?: BoundaryAdapter,
): BoundaryAdapter {
  return {
    async foreground(signal) {
      const lifecycle = await read(signal);
      if (!lifecycle.ok) return 'lost';
      const flutter = flutterForeground(lifecycle.lifecycle);
      const status = await native?.foreground?.(signal);
      if (status === 'lost') return 'lost';
      // Inactive can be a system dialog with the same App underneath.
      if (flutter === 'transient') return flutter;
      if (flutter === 'background' || status === 'background') return 'background';
      return flutter;
    },
    restoreForeground: native?.restoreForeground,
  };
}

export function guardScene(execute: Execute, boundary: BoundaryAdapter): Execute {
  return async (tool, args, signal) => {
    const before = await confirmForeground(boundary, signal, false);
    if (!before.ready || before.external)
      return { ok: false, code: 'APP_FOREGROUND_LOST', dispatched: false };
    const result = await execute(tool, args, signal);
    if (tool !== 'wait_for_widget' && result.ok) {
      const after = await confirmForeground(boundary, signal, false);
      if (!after.ready || after.external)
        return { ok: false, code: 'APP_FOREGROUND_LOST', uncertain: true, dispatched: true };
    }
    return result;
  };
}

export const platformActions = {
  flutter: [
    'tap',
    'double_tap',
    'long_press',
    'enter_text',
    'clear_text',
    'press_key',
    'scroll',
    'drag',
    'pinch',
    'rotate_gesture',
  ],
  web: [
    'tap',
    'double_tap',
    'long_press',
    'enter_text',
    'clear_text',
    'press_key',
    'scroll',
    'select_option',
    'drag',
    'back',
  ],
} as const;
export const actionsFor = (config: MonkeyConfig, device?: string): string[] =>
  config.runtime === 'web'
    ? [
        ...platformActions.web,
        ...(config.webRotateViewport ? ['rotate_viewport'] : []),
        ...(config.webCycleVisibility && !config.headless ? ['cycle_page_visibility'] : []),
      ]
    : config.runtime === 'flutter' && config.flutterDeviceLifecycle
      ? [
          ...platformActions.flutter,
          'rotate_device',
          'cycle_background',
          ...(device?.startsWith('emulator-') ? ['back'] : []),
        ]
      : [...platformActions[config.runtime]];

export function adapt(
  config: MonkeyConfig,
  options: {
    execute: Execute;
    healthCheck?: Adapter['healthCheck'];
    deviceId?: string;
    inspect?: (signal: AbortSignal) => Promise<Observation>;
    capture?: Adapter['capture'];
    recover?: Adapter['recover'];
    focus?: Adapter['focus'];
    boundary?: BoundaryAdapter;
    diagnostics?: () => Diagnostic[];
    flushDiagnostics?: Adapter['flushDiagnostics'];
    network?: Adapter['network'];
    networkOmitted?: Adapter['networkOmitted'];
    heap?: Adapter['heap'];
  },
): Adapter {
  return {
    capabilities: new Set(actionsFor(config, options.deviceId)),
    ...options.boundary,
    focus: options.focus,
    healthCheck: options.healthCheck,
    async observe(signal) {
      if (options.inspect) return options.inspect(signal);
      const result = await options.execute(
        'get_interactive_elements',
        { source: config.runtime, maxNodes: 300, monkey: true, ...monkeyIgnoreArgs(config) },
        signal,
      );
      if (!result.ok) throw new TestError(result.code ?? 'DISCOVERY_FAILED', '无法采集当前 Flutter 控件。');
      return result as unknown as Observation;
    },
    async perform(action, selector, text, signal, deferExternal) {
      const target = {
        selector,
        monkey: true,
        timeoutMs: Math.min(8000, config.detectors.actionMs),
        ...monkeyIgnoreArgs(config),
        ...(deferExternal ? { deferExternal } : {}),
      };
      if (action.tool === 'enter_text' || action.tool === 'clear_text') {
        const input = await options.execute(
          'enter_text',
          { ...target, text: action.tool === 'clear_text' ? '' : (text ?? ''), mode: 'replace' },
          signal,
        );
        if (!input.ok)
          return input.dispatched === true ||
            [
              'CANCELLED',
              'NO_FOCUS',
              'TIMEOUT',
              'UI_UNAVAILABLE',
              'UI_OPERATION_FAILED',
              'SESSION_INVALIDATED',
            ].includes(input.code ?? '')
            ? { ...input, uncertain: true }
            : input;
        if (config.runtime === 'flutter') {
          const hidden = await options.execute('hide_keyboard', { timeoutMs: 1500 }, signal);
          if (!hidden.ok) return { ...hidden, uncertain: true };
        }
        return input;
      }
      const result = await options.execute(
        action.tool,
        {
          ...target,
          keyName: action.keyName,
          ...(action.viewport ? { viewport: action.viewport } : {}),
          ...(action.orientation ? { orientation: action.orientation } : {}),
          ...(action.direction
            ? {
                direction: action.direction,
                ...(action.tool === 'scroll' ? { distance: 300 } : {}),
                ...(config.runtime === 'flutter' ? { durationMs: 192 } : {}),
              }
            : {}),
        },
        signal,
      );
      if (
        !result.ok &&
        (result.dispatched === true ||
          ['TIMEOUT', 'UI_UNAVAILABLE', 'SESSION_INVALIDATED', 'CANCELLED'].includes(result.code ?? ''))
      )
        return { ...result, uncertain: true };
      return result;
    },
    network: options.network,
    networkOmitted: options.networkOmitted,
    flushDiagnostics: options.flushDiagnostics,
    diagnostics: options.diagnostics ?? (() => []),
    capture: options.capture,
    recover: options.recover,
    heap: options.heap,
  };
}
const receiptId = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 24);
export function httpReceipt(entry: HistoryEntry): NetworkReceipt {
  return {
    domain: 'http',
    id: receiptId(entry.id),
    at: entry.startedAt,
    method: entry.method,
    request: diagnosticHash([entry.method, entry.host, entry.path].join(' ')),
    status: entry.response?.status,
    mocked: entry.mocked,
    rule: entry.requestRuleId ? receiptId(entry.requestRuleId) : undefined,
    durationMs: Number.isFinite(entry.duration) ? Math.max(0, Math.round(entry.duration)) : undefined,
  };
}
export function wsReceipt(message: WsMessage): NetworkReceipt {
  return {
    domain: 'ws',
    id: receiptId(message.id),
    at: message.timestamp,
    connection: receiptId(message.connectionId),
    direction: message.direction,
    bytes: message.bytes,
    outcome: message.outcome,
    rule: message.ruleId ? receiptId(message.ruleId) : undefined,
  };
}

/** Preserve bounded summaries when a single action triggers a burst of traffic. */
export function networkBuffer(enabled: boolean) {
  const rows: NetworkReceipt[] = [];
  let omitted = 0;
  return {
    offer(row: NetworkReceipt) {
      if (!enabled) return;
      if (rows.length < 1000) rows.push(row);
      else omitted++;
    },
    rows: () => rows.splice(0).sort((a, b) => a.at - b.at),
    omitted: () => {
      const count = omitted;
      omitted = 0;
      return count;
    },
  };
}

export function networkMonitor(config: MonkeyConfig) {
  const history = new Map<string, { timestamps: number[]; reported: boolean }>();
  return (entry: {
    method: string;
    host?: string;
    path: string;
    requestRuleId?: string;
    response?: { status: number };
    startedAt: number;
  }): Diagnostic[] => {
    if (config.expectedPolling.includes(entry.path)) return [];
    const key = diagnosticHash([entry.method, entry.host, entry.path].join(' '));
    if (!history.has(key) && history.size >= 500) history.delete(history.keys().next().value!);
    const window = history.get(key) ?? { timestamps: [], reported: false };
    window.timestamps = window.timestamps
      .filter((time) => entry.startedAt - time <= config.detectors.requestWindowMs)
      .slice(-(config.detectors.requestLimit - 1));
    if (window.timestamps.length < Math.floor(config.detectors.requestLimit / 2)) window.reported = false;
    window.timestamps.push(entry.startedAt);
    history.set(key, window);
    if (window.timestamps.length < config.detectors.requestLimit || window.reported) return [];
    window.reported = true;
    return [
      {
        kind: 'SUSPECTED_REQUEST_LOOP',
        severity: 'warning',
        fingerprint: key,
        ruleId: entry.requestRuleId ? receiptId(entry.requestRuleId) : undefined,
      },
    ];
  };
}
