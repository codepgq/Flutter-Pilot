import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DeviceLease } from '../../automation/lease';
import { diagnosticHash } from '../../browser/monkey-isolation';
import type { HistoryEntry } from '../../model';
import type { SceneDocument } from '../../scene-model';
import { VmServiceClient } from '../../vm/client';
import { DioVmInjector } from '../../vm/injection';
import { VmNetworkProfiler } from '../../vm/profiler';
import { VmUiController } from '../../vm/ui';
import { composeScreenshot } from '../../screenshot';
import type { DebugBatchReport } from '../debug-runner';
import { TestError } from '../model';
import { guardRuleId, liveGuardRules, restrictObservation, wireRequestAllowed } from './live-policy';
import type { MonkeyLivePolicy, NetworkLimits } from './live-policy';
import type { Diagnostic, Observation } from './model';
import {
  adapt,
  httpReceipt,
  monkeyIgnoreArgs,
  networkBuffer,
  networkMonitor,
  sceneRecovery,
  focusScene,
  flutterBoundary,
  guardScene,
} from './runtime';
import type { MonkeyRuntime } from './runtime';

type VmInfo = {
  pid?: number;
  operatingSystem?: string;
  isolates?: { id: string; isSystemIsolate?: boolean }[];
};
type ProfileRequest = { id: string | number; method?: string; uri?: string };
const profiling = 'ext.dart.io.httpEnableTimelineLogging';

/** Used only when the host sets network limits. Blocks undeclared traffic inside the App and independently audits what still reached dart:io. */
class LiveGuard {
  private readonly injector: DioVmInjector;
  private readonly seen = new Set<string>();
  private readonly restore: string[] = [];
  private timer?: ReturnType<typeof setInterval>;
  private failure?: Error;
  private installed = false;
  /** The engine reports a generic failure, so keep the reason the guard stopped the run. */
  stopped?: TestError;
  constructor(
    private readonly vm: VmServiceClient,
    private readonly policy: NetworkLimits,
    resources: string,
    record: (entry: HistoryEntry) => void,
  ) {
    this.injector = new DioVmInjector(vm, { templatePath: join(resources, 'vm', 'interceptor.dart.txt') });
    this.injector.on('history', record);
  }

  private async isolates() {
    const { isolates = [] } = await this.vm.call<VmInfo>('getVM');
    return isolates.filter((item) => !item.isSystemIsolate).map((item) => item.id);
  }

  private async cover() {
    let instances = 0;
    for (const id of await this.isolates())
      instances += (await this.injector.sync(id, liveGuardRules(this.policy))).instances;
    if (!instances) throw new TestError('LIVE_GUARD_UNAVAILABLE', '没有可拦截的 Dio 实例，未执行探索。');
  }

  private async audit(baseline = false) {
    let audited = 0;
    for (const isolateId of await this.isolates()) {
      const { extensionRPCs = [] } = await this.vm.call<{ extensionRPCs?: string[] }>('getIsolate', {
        isolateId,
      });
      if (!extensionRPCs.includes('ext.dart.io.getHttpProfile')) continue;
      audited++;
      // Another tool may switch profiling off. Re-enable it rather than audit nothing.
      const { enabled } = await this.vm.call<{ enabled?: boolean }>(profiling, { isolateId });
      if (enabled !== true) {
        if (!baseline && this.restore.includes(isolateId))
          throw new TestError('LIVE_GUARD_LOST', '网络审计被其他工具关闭，已停止。');
        await this.vm.call(profiling, { isolateId, enabled: true });
        this.restore.push(isolateId);
      }
      const { requests = [] } = await this.vm.call<{ requests?: ProfileRequest[] }>(
        'ext.dart.io.getHttpProfile',
        { isolateId },
      );
      for (const request of requests) {
        const id = isolateId + ':' + request.id;
        if (this.seen.has(id)) continue;
        this.seen.add(id);
        if (baseline || wireRequestAllowed(this.policy, request.method ?? '', request.uri ?? '')) continue;
        // The request may already have changed test data, so its result is not presented as a clean failure.
        throw new TestError(
          'LIVE_WRITE_ESCAPED',
          '发现未经白名单放行的写请求离开 App，已停止。请核对业务数据，再检查非 Dio 客户端。',
          true,
        );
      }
    }
    if (!audited) throw new TestError('LIVE_GUARD_UNAVAILABLE', '无法读取 HTTP Profile，不能审计真实请求。');
  }

  async install(signal: AbortSignal) {
    // Set first: a partially confirmed installation still needs to be detached.
    this.installed = true;
    await this.cover();
    // Requests that passed the interceptor chain before installation belong to the user's session.
    await delay(500, undefined, { signal });
    await this.audit(true);
    this.timer = setInterval(() => {
      this.injector.heartbeat().catch((error) => (this.failure ??= error));
    }, 4000);
  }

  /** Called before each input. New Dio instances are covered before the next control is touched. */
  async verify() {
    try {
      if (this.failure || !this.vm.connected)
        throw new TestError('LIVE_GUARD_LOST', '请求拦截已失去续约，未继续操作。');
      await this.audit();
      await this.cover();
    } catch (error) {
      this.stopped =
        error instanceof TestError
          ? error
          : new TestError('LIVE_GUARD_LOST', '无法确认请求拦截仍覆盖全部 Dio 实例，未继续操作。');
      throw this.stopped;
    }
  }

  async close() {
    if (!this.installed) return;
    let problem: unknown;
    try {
      if (this.vm.connected) {
        // Debounced submissions caused by the last input must still meet the guard.
        await delay(3000);
        await this.audit();
      }
    } catch (error) {
      problem = error;
    }
    if (this.timer) clearInterval(this.timer);
    try {
      await this.injector.dispose();
    } catch {
      // The injected rules disable themselves when the lease is no longer renewed.
      await delay(16000);
    }
    for (const isolateId of this.restore)
      await this.vm.call(profiling, { isolateId, enabled: false }).catch(() => {});
    if (problem) throw problem;
  }
}

export interface LiveSessionOptions {
  id: string;
  vmUri: string;
  device: string;
  /** Host-chosen limits. Without them every control and request is available. */
  policy?: MonkeyLivePolicy;
  /** Where issue screenshots of this attempt are stored. */
  directory: string;
  snapshot: SceneDocument;
  resources: string;
  configHash: string;
  signal: AbortSignal;
  monkey: MonkeyRuntime;
  blocked(count: number): void;
  excluded(count: number): void;
}

/** Attach to an App the user already runs. This never launches, restarts or stops it. */
export async function runLiveSession(options: LiveSessionOptions): Promise<DebugBatchReport> {
  const { monkey, policy, signal } = options;
  const hosts = policy?.allowedHosts;
  const { config } = monkey;
  const batch: DebugBatchReport = {
    id: options.id,
    status: 'running',
    startedAt: Date.now(),
    device: options.device,
    coldStarts: 0,
    configHash: options.configHash,
    projectKey: '',
    cases: [],
  };
  const vm = new VmServiceClient({ timeoutMs: 10000 });
  const ui = new VmUiController(vm, {
    templatePath: join(options.resources, 'vm', 'ui.dart.txt'),
    observeIsolateExit: true,
  });
  const lease = new DeviceLease(join(homedir(), '.flutter-pilot', 'automation', 'leases'));
  const leaseId = /^[a-f0-9-]{36}$/i.test(options.device) ? options.device.toLowerCase() : options.device;
  const diagnostics: Diagnostic[] = [];
  const diagnose = (item: Diagnostic) => {
    if (diagnostics.length >= 256) diagnostics.shift();
    diagnostics.push(item);
  };
  const receipts = networkBuffer(config.evidence.network);
  const requestLoop = networkMonitor(config);
  let blocked = 0;
  const record = (entry: HistoryEntry) => {
    receipts.offer(httpReceipt(entry));
    for (const item of requestLoop(entry)) diagnose(item);
    if (entry.requestRuleId !== guardRuleId) return;
    options.blocked(++blocked);
    if (!hosts?.includes(entry.host.toLowerCase()))
      diagnose({
        kind: 'LIVE_HOST_NOT_ALLOWED',
        severity: 'environment',
        fingerprint: diagnosticHash(entry.host),
        summary: '已拦截未声明的域名 ' + entry.host,
      });
  };
  const guard = hosts
    ? new LiveGuard(
        vm,
        { allowedHosts: hosts, allowedWrites: policy?.allowedWrites },
        options.resources,
        record,
      )
    : undefined;
  // Without limits, requests are only observed. A profiling gap never stops the run.
  const profiler = guard
    ? undefined
    : new VmNetworkProfiler(vm, { maxDetailsPerPoll: 2000, maxBodyBytes: 1024 });
  let isolate: string | undefined;
  const fail = (error: unknown) => {
    const known = error instanceof TestError ? error : undefined;
    batch.status = known?.uncertain ? 'uncertain' : signal.aborted ? 'cancelled' : 'error';
    batch.failureCode = known?.code ?? (error as { code?: string })?.code ?? 'LIVE_SESSION_FAILED';
    batch.failure = known?.message ?? '接入会话失败。';
  };
  try {
    signal.throwIfAborted();
    await lease.acquire(leaseId);
    try {
      await vm.connect(options.vmUri);
    } catch {
      throw new TestError('VM_DISCONNECTED', '无法连接正在运行的 Debug App，请核对 VM 地址后重新开始。');
    }
    await vm.call('streamListen', { streamId: 'Extension' });
    await vm.call('streamListen', { streamId: 'Isolate' });
    const { operatingSystem } = await vm.call<VmInfo>('getVM');
    vm.on('notification', (notification) => {
      if (!ui.isRuntimeDiagnostic(notification)) return;
      const { type, source, frames } = notification.params.event.extensionData ?? {};
      if (typeof type !== 'string' || type.length > 127 || !['framework', 'unhandled'].includes(source))
        return;
      const stack = (Array.isArray(frames) ? frames : [])
        .filter((frame) => typeof frame === 'string' && /^[A-Za-z_][A-Za-z0-9_.$<>-]{0,119}$/.test(frame))
        .slice(0, 4);
      diagnose({
        kind: 'FLUTTER_ERROR',
        severity: 'error',
        source,
        fingerprint: diagnosticHash([source, type, ...stack].join(':')),
        summary: /^[A-Za-z0-9 _]+$/.test(type) ? type : undefined,
        frames: stack.length ? stack : undefined,
      });
    });
    if (config.manualLogin) {
      if (!monkey.handoff) throw new TestError('HANDOFF_UNAVAILABLE', '没有人工接续通道。');
      // Nothing is injected or observed while the user signs in.
      await monkey.handoff(
        'login',
        signal,
        async () => {
          if (!vm.connected) throw new TestError('VM_DISCONNECTED', '等待登录期间 Debug App 已断开。');
        },
        operatingSystem,
      );
    }
    await guard?.install(signal);
    if (profiler) {
      // The first poll returns requests that happened before this run.
      await profiler.start();
      profiler.on('history', record);
    }
    isolate = (await ui.probe()).isolateId;
    if (!isolate) throw new TestError('UI_UNAVAILABLE', '无法读取当前 Flutter 界面。');
    const assertSession = async () => {
      if (!vm.connected) throw new TestError('VM_DISCONNECTED', 'Debug App 已断开，未继续操作。');
      if ((await ui.probe()).isolateId !== isolate)
        throw new TestError('LIVE_SESSION_CHANGED', 'App 已重启，请重新登录并新建任务。');
    };
    const monitor = await ui.execute('monkey_runtime_monitor', {}, signal);
    if (!monitor.ok) throw new TestError('RUNTIME_MONITOR_UNAVAILABLE', '无法监听 Flutter 运行时异常。');
    const execute = (tool: string, args: Record<string, unknown>, until: AbortSignal) =>
      ['drag', 'pinch', 'rotate_gesture', 'press_key'].includes(tool) && args.selector
        ? ui.execute('monkey_target_input', { ...args, action: tool }, until)
        : ui.execute(
            tool,
            tool === 'press_key'
              ? { ...args, keys: [...((args.modifiers as string[]) ?? []), args.keyName] }
              : args,
            until,
          );
    const checkedExecute: typeof execute = async (tool, args, until) => {
      until.throwIfAborted();
      await assertSession();
      await guard?.verify();
      until.throwIfAborted();
      return execute(tool, args, until);
    };
    const boundary = flutterBoundary(async (until) => {
      if (!vm.connected || (await ui.probe()).isolateId !== isolate) return { ok: false };
      return execute('monkey_app_lifecycle', {}, until);
    });
    const checkedScene = guardScene(checkedExecute, boundary);
    const start = config.setup ?? config.verify;
    if (start)
      await sceneRecovery(
        { ...config, reset: start, verify: config.setup && config.verify },
        options.snapshot,
        checkedScene,
      )!(signal);
    const adapter = adapt(config, {
      boundary,
      deviceId: options.device,
      healthCheck: (until) => ui.heartbeat(until),
      execute: checkedExecute,
      inspect: async (until) => {
        const raw = await execute(
          'get_interactive_elements',
          { source: 'flutter', maxNodes: 300, monkey: true, ...monkeyIgnoreArgs(config) },
          until,
        );
        if (!raw.ok) throw new TestError(raw.code ?? 'DISCOVERY_FAILED', '无法采集当前 Flutter 控件。');
        const { observation, excluded } = restrictObservation(
          raw as unknown as Observation,
          policy?.denyActions,
        );
        options.excluded(excluded);
        return observation;
      },
      recover: sceneRecovery(config, options.snapshot, checkedScene),
      focus: focusScene(config, options.snapshot, checkedScene),
      heap: async () =>
        (await vm.call<{ heapUsage?: number }>('getMemoryUsage', { isolateId: isolate })).heapUsage,
      capture: async (id, until) => {
        const png = composeScreenshot(
          await execute('take_screenshot', { mode: 'screen', rawParts: true }, until),
        );
        if (png.length > 2 * 1024 * 1024) throw new Error('REPORT_LIMIT');
        await mkdir(options.directory, { recursive: true, mode: 0o700 });
        await writeFile(join(options.directory, id + '.png'), png, { mode: 0o600, flag: 'wx' });
        return id + '.png';
      },
      network: receipts.rows,
      networkOmitted: receipts.omitted,
      diagnostics: () => diagnostics.splice(0),
      flushDiagnostics: async () => {
        if (!vm.connected) diagnose({ kind: 'VM_DISCONNECTED', severity: 'environment' });
        // Read the latest requests now, so a short run or a fresh issue keeps its network evidence.
        await profiler?.pollNow();
      },
    });
    await monkey.run(adapter, options.snapshot, batch, signal);
    batch.status = 'passed';
  } catch (error) {
    fail(guard?.stopped ?? error);
  } finally {
    batch.cleanup = 'session_detached';
    try {
      await guard?.close();
      await profiler?.stop();
    } catch (error) {
      fail(error);
    }
    await ui.dispose().catch(() => {});
    try {
      try {
        vm.dispose();
      } finally {
        await lease.release();
      }
    } catch {
      batch.cleanup = 'unconfirmed';
    }
    batch.finishedAt = Date.now();
  }
  return batch;
}
