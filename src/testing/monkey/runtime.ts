import type { DebugBatchReport } from '../debug-runner';
import type { SceneDocument } from '../../scene-model';
import type { UiResult } from '../../vm/ui';
import { WorkflowController } from '../../workflows/controller';
import { TestError } from '../model';
import type { Adapter } from './engine';
import type { Diagnostic, MonkeyConfig, NetworkReceipt, Observation } from './model';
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

export function sceneRecovery(config: MonkeyConfig, snapshot: SceneDocument, execute: Execute) {
  return config.reset
    ? async (signal: AbortSignal) => {
        const controller = new WorkflowController(
          { read: async () => snapshot },
          {
            vmTap: config.runtime === 'flutter',
            acquire: async () => signal.throwIfAborted(),
            release: async () => {},
            execute: (_owner, tool, args, actionSignal) =>
              execute(
                tool,
                { ...args, ...monkeyIgnoreArgs(config) },
                AbortSignal.any([signal, actionSignal]),
              ),
            changed: () => {},
          },
        );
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
    diagnostics?: () => Diagnostic[];
    flushDiagnostics?: Adapter['flushDiagnostics'];
    network?: Adapter['network'];
    networkOmitted?: Adapter['networkOmitted'];
    heap?: Adapter['heap'];
  },
): Adapter {
  return {
    capabilities: new Set(actionsFor(config, options.deviceId)),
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
    async perform(action, selector, text, signal) {
      const target = {
        selector,
        monkey: true,
        timeoutMs: Math.min(8000, config.detectors.actionMs),
        ...monkeyIgnoreArgs(config),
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
