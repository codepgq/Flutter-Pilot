import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { VmRpcError, type VmRpc } from './client';
import { dartLiteral } from './injection';
import { routePath, routeFramework, uiSelectorSchema, jumpFields, validJump } from '../automation/tools';
import { validateTracks } from '../automation/gestures';

export interface UiResult {
  ok: boolean;
  code?: string;
  message?: string;
  [key: string]: unknown;
}
export interface UiKey {
  type: 'string' | 'int';
  value: string | number;
}
export interface VmUiOptions {
  templatePath?: string;
  /** Caller subscribes to Isolate events and invalidates before any restart. */
  observeIsolateExit?: boolean;
  timeoutMs?: number;
}
type EventRpc = VmRpc & {
  on?: (name: string, listener: (event: any) => void) => void;
  off?: (name: string, listener: (event: any) => void) => void;
};
const tools = new Set([
  'probe',
  'get_ui_geometry',
  'get_scroll_state',
  'perform_gesture',
  'edit_text',
  'press_key',
  'get_keyboard_state',
  'hide_keyboard',
  'editor_action',
  'get_router_info',
  'list_routes',
  'navigate',
  'get_interactive_elements',
  'monkey_runtime_monitor',
  'monkey_target_input',
  'monkey_app_lifecycle',
  'get_ui_snapshot',
  'find_widget',
  'tap',
  'enter_text',
  'scroll',
  'wait_for_widget',
  'inspect_key_issues',
  'screenshot_targets',
  'take_screenshot',
]);
const failure = (code: string, message: string): UiResult => ({ ok: false, code, message });

// Only a rejected launch (not a timeout, transport loss or Dart operation result) can be retried.
class EvaluateRejected extends Error {}
const rejectedLaunch = failure('UI_UNAVAILABLE', 'Flutter UI 调用失败，请重新检查当前界面。');

/** Trusted, bounded Flutter UI operations over the existing Debug VM connection. */
export class VmUiController {
  private readonly tag = randomUUID();
  private generation = 0;
  private disposed = false;
  private queue: Promise<unknown> = Promise.resolve();
  private anchor?: { isolateId: string; libraryId: string; stateId: string; zoneId: string; monitor?: true };
  private monitorRequested = false;
  private readonly pending = new Map<
    string,
    { resolve: (value: UiResult) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private template?: string;
  private readonly listener = (notification: any) => {
    const event = notification?.params?.event;
    if (event?.kind === 'IsolateExit' && event?.isolate?.id === this.anchor?.isolateId) {
      this.invalidate();
      return;
    }
    const data = event?.extensionData;
    if (event?.extensionKind !== 'flutter_pilot.vm.ui' || data?.session !== this.tag) return;
    const item = this.pending.get(data.operationId);
    if (!item) return;
    this.pending.delete(data.operationId);
    clearTimeout(item.timer);
    item.resolve(
      data.result && typeof data.result.ok === 'boolean'
        ? data.result
        : failure('INVALID_RESULT', 'Flutter UI 返回无效结果。'),
    );
  };

  constructor(
    private readonly rpc: EventRpc,
    private readonly options: VmUiOptions = {},
  ) {
    rpc.on?.('notification', this.listener);
  }

  async probe(): Promise<{ supported: boolean; reason?: string; isolateId?: string }> {
    const result = await this.execute('probe', {});
    return result.ok
      ? { supported: true, isolateId: this.anchor?.isolateId }
      : { supported: false, reason: result.message };
  }

  get runtimeMonitorActive(): boolean {
    return this.anchor?.monitor === true;
  }

  isRuntimeDiagnostic(notification: any): boolean {
    const event = notification?.params?.event;
    return (
      this.monitorRequested &&
      this.anchor !== undefined &&
      notification?.method === 'streamNotify' &&
      notification.params?.streamId === 'Extension' &&
      event?.extensionKind === 'flutter_pilot.monkey.error' &&
      event.isolate?.id === this.anchor.isolateId &&
      event.extensionData?.session === this.runtimeMonitorSession(this.generation)
    );
  }

  private runtimeMonitorSession(generation: number): string {
    return `${this.tag}:${generation}`;
  }

  /** Check the UI isolate itself, bypassing the input queue without dispatching UI work. */
  async heartbeat(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const anchor = this.anchor;
    if (!anchor || this.disposed) throw new Error('Flutter UI anchor unavailable');
    // A VM evaluate response can arrive while the Flutter isolate's normal
    // event loop is blocked. Wait for the injected Future to actually run.
    const result = await this.dispatch('probe', {}, this.generation, signal);
    if (!result.ok || this.anchor !== anchor) throw new Error('Flutter UI heartbeat unconfirmed');
  }

  execute(tool: string, args: Record<string, unknown> = {}, signal?: AbortSignal): Promise<UiResult> {
    const generation = this.generation;
    const cancelled = () => failure('CANCELLED', 'UI 读取已取消或超过时限。');
    const captureSignal =
      tool === 'take_screenshot' ||
      tool === 'monkey_app_lifecycle' ||
      (tool === 'get_interactive_elements' && args.monkey === true)
        ? signal
        : undefined;
    const operation = this.queue.then(async () => {
      if (captureSignal?.aborted) return cancelled();
      if (this.disposed || generation !== this.generation)
        return failure('SESSION_INVALIDATED', 'UI 会话已失效，请重新定位后再操作。');
      const invalid = this.validate(tool, args);
      if (invalid) return invalid;
      const cached = this.anchor;
      const readOnly =
        tool === 'get_interactive_elements' ||
        tool === 'get_ui_snapshot' ||
        tool === 'monkey_app_lifecycle' ||
        (tool === 'take_screenshot' && args.mode === 'screen');
      const invalidated = () => failure('SESSION_INVALIDATED', 'UI 会话已失效，请重新定位后再操作。');
      let current = generation;
      try {
        await this.ensureAnchor(current);
        if (current !== this.generation || this.disposed) return invalidated();
        if (captureSignal?.aborted) return cancelled();
        const result = await this.dispatchWithMonitor(tool, args, current, captureSignal);
        if (result !== rejectedLaunch || current !== this.generation) return result;
        // Retire stale refs and queued input. Never replay writes or a scrolling capture.
        this.invalidate();
        if (!cached || !readOnly || captureSignal?.aborted) return result;
        current = this.generation;
        await this.ensureAnchor(current, cached.isolateId);
        if (current !== this.generation || this.disposed) return invalidated();
        if (captureSignal?.aborted) return cancelled();
        const retry = await this.dispatchWithMonitor(tool, args, current, captureSignal);
        if (retry === rejectedLaunch && current === this.generation) this.invalidate();
        return retry;
      } catch {
        if (current !== this.generation || this.disposed) return invalidated();
        // VM exceptions may contain expressions, authentication URLs or input text.
        return failure('UI_UNAVAILABLE', '无法建立 Flutter UI 通道，请检查 Debug VM 和 Flutter 兼容性。');
      }
    });
    this.queue = operation.catch(() => undefined);
    if (!captureSignal) return operation;
    if (captureSignal.aborted) return Promise.resolve(cancelled());
    return new Promise((resolve) => {
      const abort = () => resolve(cancelled());
      captureSignal.addEventListener('abort', abort, { once: true });
      void operation.then((result) => {
        captureSignal.removeEventListener('abort', abort);
        resolve(result);
      });
    });
  }

  private validate(tool: string, args: Record<string, unknown>): UiResult | undefined {
    if (!tools.has(tool)) return failure('UNKNOWN_TOOL', '不支持此 UI 工具。');
    if (
      tool === 'take_screenshot' &&
      ((args.mode !== 'screen' && args.mode !== 'long') ||
        (args.mode === 'long' && typeof args.targetId !== 'string'))
    )
      return failure('INVALID_ARGUMENT', '请选择截图模式和长图滚动区域。');
    if (
      tool === 'navigate' &&
      (!routePath.safeParse(args.path).success || !routeFramework.safeParse(args.router ?? 'auto').success)
    )
      return failure('INVALID_ARGUMENT', '请指定有效的 Flutter 路由和应用内路径。');
    const validKey = (key: unknown): key is UiKey => {
      if (!key || typeof key !== 'object') return false;
      const item = key as UiKey;
      return (
        (item.type === 'string' && typeof item.value === 'string' && item.value.length <= 512) ||
        (item.type === 'int' && typeof item.value === 'number' && Number.isSafeInteger(item.value))
      );
    };
    if (
      ([
        'find_widget',
        'get_scroll_state',
        'tap',
        'enter_text',
        'edit_text',
        'scroll',
        'wait_for_widget',
        'monkey_target_input',
      ].includes(tool) &&
        !(validKey(args.key) || uiSelectorSchema.safeParse(args.selector).success)) ||
      (args.ancestor !== undefined && !validKey(args.ancestor))
    )
      return failure('INVALID_ARGUMENT', '请提供有效的组合选择器或字符串／安全整数 ValueKey。');
    if (args.selector !== undefined && !uiSelectorSchema.safeParse(args.selector).success)
      return failure('INVALID_ARGUMENT', '选择器无效。');
    if (args.scopeSelector !== undefined && !uiSelectorSchema.safeParse(args.scopeSelector).success)
      return failure('INVALID_ARGUMENT', '查找范围无效。');
    if (tool === 'perform_gesture') {
      try {
        validateTracks(args.tracks as any, { x: 0, y: 0, width: 100000, height: 100000 });
      } catch {
        return failure('INVALID_ARGUMENT', '手势轨迹无效。');
      }
    }
    if (tool === 'enter_text' && (typeof args.text !== 'string' || args.text.length > 16384))
      return failure('INVALID_ARGUMENT', '输入文本必须为字符串，且不超过 16384 个字符。');
    if (tool === 'scroll' && (args.offset !== undefined || args.pageIndex !== undefined)) {
      if (
        !validJump(args) ||
        !jumpFields.offset.safeParse(args.offset).success ||
        !jumpFields.pageIndex.safeParse(args.pageIndex).success ||
        (!validKey(args.key) && (args.selector as { key?: unknown } | undefined)?.key === undefined)
      )
        return failure('INVALID_ARGUMENT', '无动画定位需要有效 Key 和唯一的 offset 或 pageIndex。');
    }
    if (
      tool === 'scroll' &&
      (!['up', 'down', 'left', 'right'].includes(String(args.direction ?? 'down')) ||
        (args.distance !== undefined &&
          (typeof args.distance !== 'number' ||
            !Number.isFinite(args.distance) ||
            args.distance <= 0 ||
            args.distance > 2000)))
    )
      return failure('INVALID_ARGUMENT', '滚动方向或距离无效。');
    if (
      args.timeoutMs !== undefined &&
      (typeof args.timeoutMs !== 'number' ||
        !Number.isFinite(args.timeoutMs) ||
        args.timeoutMs < 1 ||
        args.timeoutMs > 30000)
    )
      return failure('INVALID_ARGUMENT', '等待时间需介于 1 与 30000 毫秒。');
    if (
      tool === 'wait_for_widget' &&
      !['present', 'absent', 'visible', 'enabled', 'actionable'].includes(
        String(args.condition ?? args.state ?? 'present'),
      )
    )
      return failure('INVALID_ARGUMENT', '不支持此等待条件。');
    if (
      args.limit !== undefined &&
      (typeof args.limit !== 'number' || !Number.isInteger(args.limit) || args.limit < 1 || args.limit > 500)
    )
      return failure('INVALID_ARGUMENT', '结果数量需介于 1 与 500。');
    if (args.targetKey !== undefined && !validKey(args.targetKey))
      return failure('INVALID_ARGUMENT', '滚动目标必须提供稳定 ValueKey。');
    if (
      args.maxSteps !== undefined &&
      (typeof args.maxSteps !== 'number' ||
        !Number.isInteger(args.maxSteps) ||
        args.maxSteps < 1 ||
        args.maxSteps > 30)
    )
      return failure('INVALID_ARGUMENT', '滚动步数需介于 1 与 30。');
    if (
      args.maxNodes !== undefined &&
      (typeof args.maxNodes !== 'number' ||
        !Number.isInteger(args.maxNodes) ||
        args.maxNodes < 1 ||
        args.maxNodes > 1000)
    )
      return failure('INVALID_ARGUMENT', '快照节点数需介于 1 与 1000。');
    return undefined;
  }

  private async evaluate(
    isolateId: string,
    libraryId: string,
    expression: string,
    scope: Record<string, string> = {},
    zoneId?: string,
  ) {
    const result = await this.rpc.call<any>('evaluate', {
      isolateId,
      targetId: libraryId,
      expression,
      scope,
      disableBreakpoints: true,
      ...(zoneId ? { idZoneId: zoneId } : {}),
    });
    if (result.type === 'Error' || result.type === '@Error' || result.type === 'Sentinel')
      throw new EvaluateRejected();
    return result;
  }

  private async ensureAnchor(generation: number, expectedIsolate?: string) {
    if (this.anchor && this.options.observeIsolateExit) return;
    const vm = await this.rpc.call<any>('getVM');
    const isolates = (vm.isolates ?? []).filter((item: any) => !item.isSystemIsolate);
    if (this.anchor && isolates.some((item: any) => item.id === this.anchor!.isolateId)) return;
    if (this.anchor) this.invalidate();
    if (generation !== this.generation) throw new Error('generation changed');
    for (const isolate of isolates) {
      if (expectedIsolate && isolate.id !== expectedIsolate) continue;
      const info = await this.rpc.call<any>('getIsolate', { isolateId: isolate.id });
      const library = info.libraries?.find(
        (item: any) => item.uri === 'package:flutter/src/widgets/editable_text.dart',
      );
      const developer = info.libraries?.find((item: any) => item.uri === 'dart:developer');
      const convert = info.libraries?.find((item: any) => item.uri === 'dart:convert');
      if (!library || !developer || !convert) continue;
      const inspector = info.libraries?.find(
        (item: any) => item.uri === 'package:flutter/src/widgets/widget_inspector.dart',
      );
      const [emitter, decoder, encoder, location] = await Promise.all([
        this.evaluate(isolate.id, developer.id, 'postEvent'),
        this.evaluate(isolate.id, convert.id, 'jsonDecode'),
        this.evaluate(isolate.id, convert.id, 'base64Encode'),
        inspector
          ? this.evaluate(
              isolate.id,
              inspector.id,
              '((dynamic element) { try { return _getCreationLocation(element)?.toJsonMap(); } catch (_) { return null; } })',
            ).catch(() => undefined)
          : undefined,
      ]);
      const zone = await this.rpc.call<any>('createIdZone', {
        isolateId: isolate.id,
        backingBufferKind: 'Ring',
        idAssignmentPolicy: 'AlwaysAllocate',
        capacity: 1,
      });
      try {
        if (!this.template) {
          const path = this.options.templatePath ?? join(__dirname, '../../resources/vm/ui.dart.txt');
          const [ui, screenshot] = await Promise.all([
            readFile(path, 'utf8'),
            readFile(join(dirname(path), 'screenshot.dart.txt'), 'utf8'),
          ]);
          this.template = ui
            .replace('__SCREENSHOT__', screenshot)
            .split(/\r?\n/)
            .filter((line) => !line.trimStart().startsWith('//'))
            .join(' ');
        }
        const template = this.template
          .replaceAll('__SESSION__', dartLiteral(this.tag))
          .replaceAll('__REF_SESSION__', dartLiteral(this.runtimeMonitorSession(generation)))
          .replaceAll('__LOCATION__', location ? 'creationLocation' : '((dynamic e) => null)');
        const result = await this.evaluate(
          isolate.id,
          library.id,
          template,
          {
            emitEvent: emitter.id,
            decodeArgs: decoder.id,
            encodeBytes: encoder.id,
            ...(location ? { creationLocation: location.id } : {}),
          },
          zone.id,
        );
        if (generation !== this.generation || this.disposed) throw new Error('generation changed');
        this.anchor = {
          isolateId: isolate.id,
          libraryId: library.id,
          stateId: result.id,
          zoneId: zone.id,
        };
        return;
      } catch (error) {
        await this.rpc.call('deleteIdZone', { isolateId: isolate.id, idZoneId: zone.id }).catch(() => {});
        throw error;
      }
    }
    throw new Error('No supported Flutter UI isolate');
  }

  private async dispatchWithMonitor(
    tool: string,
    args: Record<string, unknown>,
    generation: number,
    signal?: AbortSignal,
  ): Promise<UiResult> {
    if (signal?.aborted) return failure('CANCELLED', 'UI 读取已取消或超过时限。');
    const anchor = this.anchor!;
    if (tool === 'monkey_runtime_monitor') this.monitorRequested = true;
    if (this.monitorRequested && !anchor.monitor) {
      const installed = await this.dispatch('monkey_runtime_monitor', {}, generation, signal);
      if (!installed.ok) return installed;
      if (anchor !== this.anchor)
        return failure('SESSION_INVALIDATED', 'UI 会话已失效，请重新定位后再操作。');
      anchor.monitor = true;
    }
    if (signal?.aborted) return failure('CANCELLED', 'UI 读取已取消或超过时限。');
    if (tool === 'monkey_runtime_monitor') return { ok: true };
    return this.dispatch(tool, args, generation, signal);
  }

  private async dispatch(
    tool: string,
    args: Record<string, unknown>,
    generation: number,
    signal?: AbortSignal,
  ): Promise<UiResult> {
    const anchor = this.anchor!;
    const operationId = randomUUID();
    const timeout =
      this.options.timeoutMs ??
      (tool === 'take_screenshot' ? 65000 : Math.max(20000, Number(args.timeoutMs ?? 0) + 2000));
    const result = new Promise<UiResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(operationId);
        // A timed-out click may already have executed. Never retry it automatically.
        this.invalidate();
        resolve(failure('TIMEOUT', 'UI 操作超时，结果未知；请先检查界面，避免重复操作。'));
      }, timeout);
      this.pending.set(operationId, { resolve, timer });
    });
    const complete = (value: UiResult) => {
      const pending = this.pending.get(operationId);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(operationId);
      pending.resolve(value);
    };
    const abort = () => complete(failure('CANCELLED', 'UI 读取已取消或超过时限。'));
    signal?.addEventListener('abort', abort, { once: true });
    const evaluation = this.evaluate(
      anchor.isolateId,
      anchor.libraryId,
      `state['launch'](${dartLiteral(operationId)}, ${dartLiteral(tool)}, ${dartLiteral(JSON.stringify(args))})`,
      { state: anchor.stateId },
    ).catch((error) =>
      complete(
        error instanceof EvaluateRejected || error instanceof VmRpcError
          ? rejectedLaunch
          : failure('UI_UNAVAILABLE', 'Flutter UI 操作未能确认完成。'),
      ),
    );
    if (!signal) await evaluation;
    const value = await result.finally(() => signal?.removeEventListener('abort', abort));
    return generation === this.generation || value.code === 'TIMEOUT'
      ? value
      : failure('SESSION_INVALIDATED', 'UI 会话已失效，请重新定位后再操作。');
  }

  invalidate(): void {
    ++this.generation;
    const anchor = this.anchor;
    this.anchor = undefined;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.resolve(failure('SESSION_INVALIDATED', 'UI 会话已失效，请重新定位后再操作。'));
    }
    this.pending.clear();
    if (anchor)
      void this.evaluate(
        anchor.isolateId,
        anchor.libraryId,
        "(() { state['stopMonkeyMonitor']?.call(); state['active'] = false; })()",
        {
          state: anchor.stateId,
        },
      )
        .catch(() => {})
        .finally(() =>
          this.rpc
            .call('deleteIdZone', { isolateId: anchor.isolateId, idZoneId: anchor.zoneId })
            .catch(() => {}),
        );
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.invalidate();
    this.rpc.off?.('notification', this.listener);
  }
}
