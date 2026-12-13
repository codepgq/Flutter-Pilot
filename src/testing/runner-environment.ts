import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocketServer } from 'ws';
import { SceneStore } from '../scenes';
import type { Scene } from '../scene-model';
import { executeMcpScreenshot } from '../screenshot';
import { VmServiceClient } from '../vm/client';
import { VmSession } from '../vm/session';
import { VmUiController } from '../vm/ui';
import { compileTestMock } from './mock-model';
import { TestNetworkObserver, type NetworkBaseline } from './network';
import { readVmClock } from './vm-clock';

const defaultHttpPath = '/pilot-e2e-fixture/http';
const wsPath = '/pilot-e2e-fixture/ws';
const original = 'pilot-e2e-original';
const dartDefines = ['FLUTTER_E2E_PILOT', 'EXIO_E2E_PILOT'];
type FixtureCase = { name: string; sceneId: string; httpRules: string[]; httpPath?: string; wsRule?: string };

type Evidence = {
  sceneId: string;
  reset: 'pending' | 'completed' | 'failed';
  cleanup: 'pending' | 'completed' | 'failed';
  phase: 'preparing' | 'ready' | 'collecting' | 'completed' | 'failed';
  targetId: string;
  vmPid?: number;
  baselineAt?: number;
  closedAt?: number;
  http?: Array<{
    id: string;
    startedAt: number;
    method: string;
    path: string;
    ruleId?: string;
    status?: number;
    mocked: boolean;
  }>;
  ws?: Array<{ id: string; timestamp: number; connectionId: string; ruleId?: string; outcome: string }>;
  screenshot?: string;
  failure?: string;
  cleanupFailure?: string;
};
interface RunnerBatch {
  id: string;
  cases: Array<{ name: string; status: string; failure?: string; environment?: Evidence }>;
  pilot?: {
    targetId: string;
    sceneDigest: string;
    vmPid?: number;
    failure?: string;
    startup: 'building' | 'waiting-dds' | 'resuming' | 'waiting-handshake' | 'ready';
  };
}
interface ActiveCase {
  index: number;
  wsRule?: string;
  httpPath: string;
  evidence: Evidence;
  baseline?: NetworkBaseline;
  httpRules: ReturnType<typeof compileTestMock>;
  permitted: boolean;
  wsOpen: boolean;
  wsConnection?: string;
}

function vmAddress(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 512) throw new Error('Runner 未提供有效的 VM 地址。');
  const url = new URL(raw);
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/[\w=-]+\/$/.test(url.pathname)
  )
    throw new Error('Runner VM 必须使用带认证的本机端点。');
  url.protocol = 'ws:';
  url.pathname += 'ws';
  return url.toString();
}

export async function openRunnerEnvironment({
  workspace,
  batch,
  cases,
  reportDir,
  resources,
  signal,
}: {
  workspace: string;
  batch: RunnerBatch;
  cases: FixtureCase[];
  reportDir: string;
  resources: string;
  signal: AbortSignal;
}) {
  if (
    !cases.length ||
    batch.cases.some(({ name }, index) => name !== cases[index]?.name) ||
    batch.cases.length !== cases.length
  )
    throw new Error('Runner 目录与 Pilot 夹具用例不一致。');
  const temp = await mkdtemp(join(tmpdir(), 'pilot-runner-'));
  const vm = new VmSession(
    temp,
    { retentionDays: 1, maxRecords: 100 },
    join(resources, 'interceptor.dart.txt'),
  );
  const ui = new VmUiController(vm.client, { templatePath: join(resources, 'ui.dart.txt') });
  const observer = new TestNetworkObserver({
    clock: () => readVmClock(vm.client),
    subscribe: ({ http, ws, loss }) => {
      vm.on('observation.http', http).on('observation.loss', loss);
      vm.websocket.on('observation.ws', ws).on('observation.loss', loss);
      return () => {
        vm.off('observation.http', http).off('observation.loss', loss);
        vm.websocket.off('observation.ws', ws).off('observation.loss', loss);
      };
    },
    connections: () => vm.websocket.store.connections(),
  });
  const token = randomUUID();
  const targetId = randomUUID();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  let next = 0;
  let active: ActiveCase | undefined;
  let operation: Promise<void> | undefined;
  let failure: string | undefined;
  let address: string | undefined;
  let ddsEndpoint: string | undefined;
  let startup: Promise<void> | undefined;
  let startupTimer: ReturnType<typeof setTimeout> | undefined;
  let scenes: Scene[] = [];
  let closed = false;

  function guard() {
    signal.throwIfAborted();
    if (closed || !vm.client.connected || vm.state.status !== 'connected')
      throw new Error('Flutter Pilot 与本轮 Runner VM 的连接已断开。');
  }

  async function until<T>(timeout: number, message: string, read: () => Promise<T | undefined>) {
    const deadline = performance.now() + timeout;
    do {
      guard();
      const result = await read();
      guard();
      if (result !== undefined) return result;
      await delay(100, undefined, { signal });
    } while (performance.now() < deadline);
    throw new Error(message);
  }

  function closeSockets() {
    for (const socket of wss.clients) socket.terminate();
  }

  async function cleanup(current: ActiveCase) {
    if (current.evidence.cleanup !== 'pending') return;
    observer.close();
    try {
      const needsDetach = vm.state.mockEnabled || vm.websocket.state.captureEnabled;
      if (needsDetach && vm.client.connected) {
        const clearWs = async () => {
          if (!vm.websocket.state.captureEnabled) return;
          if (failure || signal.aborted || current.index === batch.cases.length - 1) {
            await vm.websocket.setCaptureEnabled(false);
          } else {
            await vm.websocket.setMockEnabled(false);
            await vm.websocket.updateRules([]);
          }
        };
        const results = await Promise.allSettled([vm.setMockEnabled(false), clearWs()]);
        if (
          results.some(({ status }) => status === 'rejected') ||
          !vm.client.connected ||
          vm.websocket.state.warnings.some((warning) => warning.includes('WS 卸载未确认'))
        ) {
          throw new Error('Pilot 未确认 HTTP/WS Mock 已卸载。');
        }
      } else if (batch.pilot?.vmPid && !vm.client.connected) {
        throw new Error('Runner VM 已断开，Pilot 无法确认 Mock 清理。');
      }
      current.evidence.cleanup = 'completed';
    } catch (error) {
      current.evidence.cleanup = 'failed';
      current.evidence.cleanupFailure = error instanceof Error ? error.message : 'Pilot 清理失败。';
      throw error;
    } finally {
      closeSockets();
    }
  }

  async function prepare(index: number, endpoint: unknown, pid: unknown) {
    const fixture = cases[index];
    const report = batch.cases[index];
    if (!fixture || !report) throw new Error('测试夹具与用例报告不一致。');
    const scene = scenes.find(({ id }) => id === fixture.sceneId);
    if (!scene) throw new Error(`找不到测试夹具对应的 Scene ${fixture.sceneId}。`);
    const evidence: Evidence = {
      sceneId: scene.id,
      targetId,
      reset: 'pending',
      cleanup: 'pending',
      phase: 'preparing',
    };
    report.environment = evidence;
    const httpPath = fixture.httpPath ?? defaultHttpPath;
    if (httpPath !== defaultHttpPath && !/^\/api(?:\/[A-Za-z0-9_-]+)+$/.test(httpPath)) {
      throw new Error('HTTP 夹具必须使用安全的本机 API 路径。');
    }
    const rule = (id: string) => {
      const found = scene.httpRules.find((item) => item.id === id && item.enabled);
      if (!found) throw new Error(`Scene 缺少 HTTP 夹具规则 ${id}。`);
      if (found.match.host !== '127.0.0.1' || found.match.path !== httpPath) {
        throw new Error(`HTTP 规则 ${id} 必须匹配本机 E2E 夹具。`);
      }
      return found;
    };
    const current: ActiveCase = {
      index,
      wsRule: fixture.wsRule,
      httpPath,
      evidence,
      permitted: false,
      wsOpen: false,
      httpRules: [],
    };
    active = current;
    const url = vmAddress(endpoint);
    if (!Number.isSafeInteger(pid) || !batch.pilot) throw new Error('Runner VM PID 无效。');
    if (!address) {
      if (!ddsEndpoint) throw new Error('Runner 尚未提供 DDS 地址。');
      await startup;
      await vm.connect(ddsEndpoint, []);
      guard();
      const identity = await vm.client.call<{ pid?: number }>('getVM');
      if (identity.pid !== pid) throw new Error('Flutter Pilot 连接的 VM PID 与 Dart 用例不一致。');
      address = url;
      batch.pilot.vmPid = identity.pid;
    }
    guard();
    if (url !== address || pid !== batch.pilot.vmPid) throw new Error('用例切换了 Flutter Runner VM。');
    evidence.vmPid = batch.pilot.vmPid;
    current.httpRules = compileTestMock(
      {
        initialState: 'step-0',
        states: fixture.httpRules.map((id, step, rules) => ({
          id: `step-${step}`,
          httpRules: [{ ...rule(id), ...(step + 1 < rules.length ? { nextState: `step-${step + 1}` } : {}) }],
        })),
      },
      `${batch.id}:${index + 1}`,
    );
    await vm.updateRules(current.httpRules);
    await vm.setMockEnabled(true);
    if (!vm.state.instances) throw new Error('Flutter Pilot 没有接入用例预先创建的 Dio。');
    if (!current.wsRule) return;
    const ws = scene.wsRules.find((item) => item.enabled && item.id === fixture.wsRule);
    if (!ws) throw new Error(`Scene 缺少已启用的 WS 夹具规则 ${fixture.wsRule}。`);
    if (ws.match.direction !== 'inbound' || ws.action.type !== 'replace') {
      throw new Error(`WS 规则 ${fixture.wsRule} 必须替换入站夹具消息。`);
    }
    await vm.websocket.updateRules([{ ...ws, match: { ...ws.match, url: fixtureUrl(current) } }]);
    await vm.websocket.setCaptureEnabled(true);
    guard();
  }

  async function ready(current: ActiveCase) {
    if ((current.wsRule && !current.wsOpen) || current.permitted)
      throw new Error('WS 夹具未连接，或用例已经获准执行。');
    if (current.wsRule) {
      current.wsConnection = await until(12000, 'Flutter Pilot 未接入本轮 WS 夹具。', async () => {
        await vm.websocket.rescan();
        return vm.websocket.state.connections.find(
          (item) => item.status === 'open' && item.capture === 'attached' && item.url === fixtureUrl(current),
        )?.id;
      });
      await vm.websocket.setMockEnabled(true);
    }
    current.baseline = await observer.baseline();
    guard();
    current.evidence.baselineAt = current.baseline.at;
    current.evidence.reset = 'completed';
    current.evidence.phase = 'ready';
    current.permitted = true;
  }

  async function finish(current: ActiveCase) {
    const baseline = current.baseline;
    if (!current.permitted || !baseline) throw new Error('用例缺少已建立的 Pilot 网络观察窗口。');
    const evidence = current.evidence;
    evidence.phase = 'collecting';
    const count = current.httpRules.length;
    const expectedWs = current.wsRule ? 1 : 0;
    await until(8000, `用例未产生 ${count} 条 HTTP Mock 记录及 ${expectedWs} 条 WS 替换记录。`, async () => {
      const [allHttp, allWs] = await Promise.all([observer.http(baseline), observer.ws(baseline)]);
      const http = allHttp.filter((item) => item.path === current.httpPath);
      const ws = allWs.filter((item) => item.direction === 'inbound' && item.original === original);
      evidence.http = http.map((item) => ({
        id: item.id,
        startedAt: item.startedAt,
        method: item.method,
        path: item.path,
        ruleId: item.requestRuleId,
        status: item.response?.status,
        mocked: item.mocked,
      }));
      evidence.ws = ws.map((item) => ({
        id: item.id,
        timestamp: item.timestamp,
        connectionId: item.connectionId,
        ruleId: item.ruleId,
        outcome: item.outcome,
      }));
      if (!http.every((item) => item.response) || http.length < count || ws.length < expectedWs)
        return undefined;
      if (
        http.length !== count ||
        !http.every((item, index) => {
          const origin = new URL(item.url).origin;
          return (
            origin === `http://127.0.0.1:${port}` &&
            item.mocked &&
            item.requestRuleId !== undefined &&
            item.requestRuleId === current.httpRules[index]?.id
          );
        }) ||
        ws.length !== expectedWs ||
        (current.wsRule &&
          (ws[0]?.outcome !== 'replaced' ||
            ws[0].connectionId !== current.wsConnection ||
            ws[0].url !== fixtureUrl(current) ||
            ws[0].ruleId !== current.wsRule))
      )
        throw new Error('本轮 HTTP/WS 证据与冻结的 Scene 规则不一致。');
      return true;
    });
    evidence.closedAt = await readVmClock(vm.client);
    observer.close();
    const screenshot = await executeMcpScreenshot(
      'take_screenshot',
      { mode: 'screen' },
      (name, args) => ui.execute(name, args),
      signal,
    );
    const image = screenshot.image as { data?: unknown } | undefined;
    if (!screenshot.ok || typeof image?.data !== 'string')
      throw new Error(screenshot.message || 'Flutter Pilot 截图失败。');
    guard();
    const folder = join(reportDir, batch.id);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const file = `${current.index + 1}.png`;
    await writeFile(join(folder, file), Buffer.from(image.data, 'base64'), { mode: 0o600 });
    evidence.screenshot = file;
    await cleanup(current);
    evidence.phase = 'completed';
    active = undefined;
    next++;
  }

  function fail(message: string) {
    failure ??= message;
    if (batch.pilot) batch.pilot.failure = failure;
    if (!active) return;
    const { evidence } = active;
    evidence.phase = 'failed';
    evidence.failure ??= failure;
    if (evidence.reset === 'pending') evidence.reset = 'failed';
  }

  const server = createServer(async (req, res) => {
    if (req.url === defaultHttpPath || (active && req.url === active.httpPath)) {
      res.writeHead(503, { 'content-type': 'application/json' }).end('{"marker":"unmocked"}');
      return;
    }
    if (
      req.method !== 'POST' ||
      !req.url?.startsWith('/control/') ||
      req.headers.authorization !== `Bearer ${token}`
    ) {
      res.writeHead(404).end();
      return;
    }
    if (failure || closed || signal.aborted || operation) {
      res.writeHead(409).end();
      return;
    }
    operation = (async () => {
      const parts: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 2048) throw new Error('Runner 握手请求超过长度限制。');
        parts.push(chunk);
      }
      const { name, pid, endpoint } = JSON.parse(Buffer.concat(parts).toString());
      const expected = batch.cases[next];
      if (!expected || name !== expected.name) throw new Error('Runner 发出了不属于当前用例的边界请求。');
      if (req.url === '/control/prepare' && !active) {
        clearTimeout(startupTimer);
        if (batch.pilot) batch.pilot.startup = 'ready';
        return prepare(next, endpoint, pid);
      }
      if (!active || pid !== batch.pilot?.vmPid) throw new Error('本轮环境已失效或 VM PID 不一致。');
      if (req.url === '/control/ready') return ready(active);
      if (req.url === '/control/finish') return finish(active);
      throw new Error('Runner 发出了无效的用例边界请求。');
    })();
    try {
      await operation;
      res.writeHead(204).end();
    } catch (error) {
      fail(
        signal.aborted
          ? '运行已停止，当前用例未完成。'
          : error instanceof Error
            ? error.message
            : 'Pilot 环境失败。',
      );
      if (active) await cleanup(active).catch(() => undefined);
      if (!res.destroyed) res.writeHead(409).end();
    } finally {
      operation = undefined;
    }
  });
  server.on('upgrade', (req, socket, head) => {
    if (
      !active?.wsRule ||
      req.url !== fixturePath(active) ||
      req.headers.origin ||
      active.wsOpen ||
      failure ||
      closed ||
      signal.aborted
    ) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (connection) => {
      if (!active) return connection.terminate();
      active.wsOpen = true;
      connection.on('error', () => connection.terminate());
      connection.on('message', (payload) => {
        if (active?.permitted && payload.toString() === 'pilot-e2e-snapshot') connection.send(original);
      });
    });
  });
  // The loopback fixture is owned by this run. Keep partial or stalled requests bounded.
  server.requestTimeout = 10000;
  server.headersTimeout = 5000;

  async function close() {
    closed = true;
    clearTimeout(startupTimer);
    closeSockets();
    server.closeAllConnections();
    const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
    await operation?.catch(() => undefined);
    await startup?.catch(() => undefined);
    if (active) {
      fail(failure ?? (signal.aborted ? '运行已停止，当前用例未完成。' : 'Runner 在完成用例证据前退出。'));
      await cleanup(active).catch(() => undefined);
    }
    await stopped;
    observer.close();
    await Promise.allSettled([ui.dispose(), vm.dispose()]);
    await rm(temp, { recursive: true, force: true });
  }

  let port: number;
  const fixturePath = (current: ActiveCase) => `${wsPath}/${current.index + 1}`;
  const fixtureUrl = (current: ActiveCase) => `ws://127.0.0.1:${port}${fixturePath(current)}`;
  try {
    const store = new SceneStore(join(workspace, '.flutter-pilot'), join(temp, 'scenes'));
    await store.load();
    ({ scenes } = await store.exportPackage([...new Set(cases.map(({ sceneId }) => sceneId))]));
    const sceneDigest = createHash('sha256').update(JSON.stringify(scenes)).digest('hex');
    batch.pilot = { targetId, sceneDigest, startup: 'building' };
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const listening = server.address();
    if (!listening || typeof listening === 'string') throw new Error('无法启动本地 Runner 握手服务。');
    port = listening.port;
  } catch (error) {
    await close();
    throw error;
  }
  async function resume(endpoint: string) {
    const client = new VmServiceClient();
    const disconnect = () => client.disconnect();
    signal.addEventListener('abort', disconnect, { once: true });
    const deadline = performance.now() + 20000;
    let resumed = false;
    let observed = '尚未发现 Flutter UI isolate';
    try {
      signal.throwIfAborted();
      await client.connect(endpoint);
      do {
        signal.throwIfAborted();
        // Use the same Flutter view identity as the integration test runner.
        // A helper VM isolate reaching PauseStart does not mean the UI is ready.
        const { views } = await client.call<{ views: Array<{ isolate?: { id?: string } }> }>(
          '_flutter.listViews',
        );
        const isolates = [...new Set(views?.flatMap(({ isolate }) => (isolate?.id ? [isolate.id] : [])))];
        if (isolates.length > 1) throw new Error('Runner 存在多个 Flutter UI isolate，不能确认本轮目标。');
        if (isolates.length === 1) {
          const isolateId = isolates[0];
          const state = await client.call<{ pauseEvent?: { kind: string }; extensionRPCs?: string[] }>(
            'getIsolate',
            { isolateId },
          );
          observed = state.pauseEvent?.kind ?? '未提供暂停状态';
          if (observed === 'PauseStart' && !resumed) {
            await client.call('resume', { isolateId });
            resumed = true;
          } else if (state.extensionRPCs?.includes('ext.flutter.integrationTest')) {
            return;
          }
        }
        await delay(100, undefined, { signal });
      } while (!closed && performance.now() < deadline);
      throw new Error(`Flutter UI isolate 尚未注册 Integration Test 扩展（${observed}）。`);
    } finally {
      signal.removeEventListener('abort', disconnect);
      client.dispose();
    }
  }

  return {
    readRunnerLine(line: string, stopRunner: () => void) {
      if (!batch.pilot || failure || closed) return;
      if (!startupTimer && /Xcode build done\./.test(line)) {
        batch.pilot.startup = 'waiting-dds';
        // Xcode build completion precedes simulator install and VM discovery.
        startupTimer = setTimeout(() => {
          if (signal.aborted || closed) return;
          fail('Xcode 构建后 120 秒内未获得 DDS 地址；请检查模拟器安装、启动和调试服务。');
          stopRunner();
        }, 120000);
      }
      const match =
        /Dart Development Service started at (http:\/\/(?:127\.0\.0\.1|localhost):\d+\/[\w=-]+\/), forwarding to VM service/.exec(
          line,
        );
      if (match && !ddsEndpoint) {
        clearTimeout(startupTimer);
        batch.pilot.startup = 'resuming';
        ddsEndpoint = vmAddress(match[1]);
        startup = resume(ddsEndpoint).then(() => {
          if (!batch.pilot || closed || signal.aborted || active) return;
          batch.pilot.startup = 'waiting-handshake';
          startupTimer = setTimeout(() => {
            if (signal.aborted || closed) return;
            fail(
              'Flutter VM 已恢复，但在 45 秒内未收到首条 Pilot 用例握手；请检查套件名称、Dart 钩子和设备状态。',
            );
            stopRunner();
          }, 45000);
        });
        void startup.catch((error) => {
          if (signal.aborted || closed) return;
          fail(`无法恢复暂停启动的 Flutter Runner：${error instanceof Error ? error.message : '未知错误'}`);
          stopRunner();
        });
      }
    },
    args: [
      '--start-paused',
      '--verbose',
      ...dartDefines.flatMap((key) => [
        `--dart-define=${key}_PORT=${port}`,
        `--dart-define=${key}_TOKEN=${token}`,
      ]),
    ],
    redact: (text: string) =>
      text
        .replaceAll(token, '[已脱敏]')
        .replace(
          new RegExp(
            dartDefines.map((key) => Buffer.from(`${key}_TOKEN=${token}`).toString('base64')).join('|'),
            'g',
          ),
          '[已脱敏]',
        )
        .replace(/(?:https?|wss?):\/\/(?:127\.0\.0\.1|localhost):\d+\/[^\s'\"<>]+/g, '[本地地址已脱敏]'),
    close,
  };
}
