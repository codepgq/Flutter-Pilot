import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { VmSession } from '../vm/session';
import type { Rule } from '../model';
import { wsUrlMatches, type WsRule } from '../ws/model';
import { TestNetworkObserver, type NetworkBaseline } from './network';
import { readVmClock } from './vm-clock';
import { TestError } from './model';
import { matchingOutboundPeers } from './ws-selector';

export async function waitForDio(
  vm: Pick<VmSession, 'state' | 'rescan'>,
  signal: AbortSignal,
  timeout: number,
) {
  const end = Date.now() + timeout;
  for (;;) {
    signal.throwIfAborted();
    if (vm.state.status !== 'connected' || !vm.state.mockEnabled)
      throw new TestError('TEST_MOCK_NOT_READY', 'VM 连接或 Mock 已失效。');
    if (vm.state.instances > 0) return;
    if (Date.now() >= end) throw new TestError('DIO_NOT_READY', '未发现已接管的 Dio 实例，未执行主流程。');
    await delay(150, undefined, { signal });
    await vm.rescan();
  }
}
export class AfterAttach {
  private session?: VmSession;
  private dir?: string;
  private get vm() {
    if (!this.session) throw new TestError('VM_DISCONNECTED', 'VM 未连接');
    return this.session;
  }
  private rules: WsRule[] = [];
  private needsWs = false;
  private needsHttp = false;
  constructor(
    private resources: string,
    private timeout = 30000,
  ) {}
  clock() {
    return readVmClock(this.vm.client);
  }
  readonly observer = new TestNetworkObserver({
    clock: () => this.clock(),
    connections: () => this.vm.websocket.store.connections(),
    subscribe: (cb) => {
      const v = this.vm;
      const lost = () => cb.loss();
      v.on('observation.http', cb.http);
      v.on('observation.loss', lost);
      v.websocket.on('observation.ws', cb.ws);
      v.websocket.on('observation.loss', lost);
      return () => {
        v.off('observation.http', cb.http);
        v.off('observation.loss', lost);
        v.websocket.off('observation.ws', cb.ws);
        v.websocket.off('observation.loss', lost);
      };
    },
  });
  async start(
    endpoint: string,
    http: Rule[],
    ws: WsRule[],
    needs: { http: boolean; ws: boolean },
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    this.rules = ws;
    this.needsWs = needs.ws || !!ws.length;
    this.needsHttp = needs.http || !!http.length;
    if (this.session?.state.status === 'connected') {
      await this.vm.updateRules(http);
      await this.vm.refreshAfterLifecycle(signal);
    } else {
      if (this.session) await this.close();
      this.dir = await mkdtemp(join(tmpdir(), 'pilot-attach-'));
      this.session = new VmSession(
        this.dir,
        { retentionDays: 1, maxRecords: 10000, maxBodyBytes: 1048576 },
        join(this.resources, 'vm', 'interceptor.dart.txt'),
      );
      await this.vm.connect(endpoint, http);
    }
    signal.throwIfAborted();
    if (this.needsHttp) {
      await this.vm.setCaptureEnabled(true);
      await this.vm.setMockEnabled(true);
      await waitForDio(this.vm, signal, this.timeout);
    }
    if (this.needsWs) {
      await this.vm.websocket.setCaptureEnabled(true);
      await this.vm.websocket.updateRules(ws);
      if (ws.length) await this.vm.websocket.setMockEnabled(true);
    }
  }
  async ready(signal: AbortSignal) {
    if (this.needsHttp) {
      await this.vm.rescan();
      await waitForDio(this.vm, signal, this.timeout);
    }
    if (!this.needsWs) return;
    const end = Date.now() + this.timeout;
    do {
      signal.throwIfAborted();
      await this.vm.websocket.rescan();
      const peers = this.peers();
      if (
        peers.length &&
        this.rules.every(({ match }) =>
          peers.some((c) =>
            match.connectionId ? c.id === match.connectionId : !!match.url && wsUrlMatches(match.url, c.url),
          ),
        )
      )
        return;
      await delay(150, undefined, { signal });
    } while (Date.now() < end);
    throw new TestError('TEST_WS_NOT_READY', '所需 WS 连接未接入。');
  }
  private peers() {
    return this.vm.websocket.state.connections.filter((c) => c.status === 'open' && c.capture === 'attached');
  }
  async push(url: string, text: string, signal: AbortSignal, pattern?: string, baseline?: NetworkBaseline) {
    const end = Date.now() + this.timeout;
    if (pattern && !baseline) throw new TestError('WS_TARGET', '缺少本轮 WS 基线');
    do {
      signal.throwIfAborted();
      const ids =
        pattern && baseline ? matchingOutboundPeers(await this.observer.ws(baseline), pattern) : undefined;
      // A socket that connected before handshake capture has no URL. The outbound
      // selector still identifies the chat connection that sent the subscription.
      const peers = this.peers().filter((c) => {
        if (ids && !ids.has(c.id)) return false;
        if (c.url === url) return true;
        return !!ids && !c.url;
      });
      if (peers.length > 1) throw new TestError('WS_TARGET', '匹配多条连接，未投递。');
      if (peers[0]) {
        const connectionId = peers[0].id;
        try {
          await this.vm.websocket.push(connectionId, text, signal);
          // The assertion matches the event URL. A socket whose handshake was
          // missed still delivered the frame, so record the declared URL.
          if (!peers[0].url) {
            await this.vm.websocket.associateUrl(connectionId, url);
            await this.vm.websocket.rescan();
          }
          return { connectionId };
        } catch (error) {
          const detail = error instanceof Error ? error.message : '';
          // The Dart hook throws closed before the frame is added. The socket
          // died during selection, so wait for the next matching connection.
          if (!/已经关闭|Bad state: closed/.test(detail)) throw error;
        }
      }
      await delay(50, undefined, { signal });
      await this.vm.websocket.rescan();
    } while (Date.now() < end);
    const open = this.peers();
    const matched = open.filter((c) => c.url === url).length;
    const unknown = open.filter((c) => !c.url).length;
    const claim = this.vm.websocket.claimSummary();
    let selector = '';
    if (pattern && baseline) {
      const observed = await this.observer.ws(baseline);
      const ids = matchingOutboundPeers(observed, pattern);
      selector = ` 订阅匹配 ${ids.size}，匹配连接 ${[...ids].map((id) => id.split(':').at(-1)).join(',') || '无'}。`;
    }
    throw new TestError(
      'WS_TARGET',
      `未找到指定连接。在线 ${open.length}，URL 匹配 ${matched}，URL 未知 ${unknown}，握手 ${claim.stored}，本轮扫描套接字 ${claim.sockets}，已关联 ${claim.claimed}。${selector}${claim.miss ? ` ${claim.miss}` : ''}`,
    );
  }
  async quiesce() {
    if (this.session?.state.status !== 'connected') return;
    await this.vm.suspendForRestart();
  }
  async refreshAfterRestart(signal: AbortSignal) {
    if (this.session?.state.status !== 'connected') return;
    await this.vm.refreshAfterLifecycle(signal);
  }
  async close() {
    this.observer.close();
    const v = this.session;
    if (v) {
      await v.disconnect();
      await v.dispose();
      this.session = undefined;
    }
    if (this.dir) {
      await rm(this.dir, { recursive: true, force: true });
      this.dir = undefined;
    }
  }
}
