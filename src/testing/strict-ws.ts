import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { wsUrlMatches, type WsDirection, type WsMessage, type WsRule } from '../ws/model';
import { TestError } from './model';
import { runnerClock } from './runner-clock';

const maxFrame = 256 * 1024;
const maxEvidence = 16 * 1024 * 1024;

type SocketRecord = { id: string; url: string; connectionKey?: string; socket: WebSocket };
type Session = {
  token: string;
  endpoints: ReadonlySet<string>;
  rules: readonly WsRule[];
  replyRuleIds: ReadonlySet<string>;
  sockets: Map<string, SocketRecord>;
  evidence: Array<WsMessage & { url: string; generation: number; sequence: number }>;
  bytes: number;
  sequence: { next: number };
  generation: number;
  opened: number;
  verified: boolean;
  phase: string;
  fail(error: TestError): void;
  onReceipt?(record: WsMessage): void;
  abnormalClose?(code: number): void;
};

export function debugWsUrl(raw: string) {
  const url = new URL(raw);
  if (
    raw.length > 4096 ||
    !['ws:', 'wss:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash ||
    raw.includes('*')
  )
    throw new Error('Invalid business WS URL');
  return url.href;
}

/** Validate only active rules: other suites may not load the Scene owning a reply. */
export function debugWsReplies(
  normalized: ReadonlySet<string>,
  activeRules: readonly WsRule[],
  replyRuleIds: readonly string[],
) {
  const replies = new Set<string>();
  for (const id of replyRuleIds) {
    const candidates = activeRules.filter((rule) => rule.id === id);
    if (!candidates.length) continue; // A different Scene may own this reply.
    const [rule] = candidates;
    if (
      !rule ||
      candidates.length !== 1 ||
      rule.match.direction !== 'outbound' ||
      (!rule.match.contains && !rule.match.textEquals) ||
      !rule.match.url ||
      !normalized.has(rule.match.url) ||
      rule.action.type !== 'replace' ||
      !rule.action.text ||
      Buffer.byteLength(rule.action.text) > maxFrame
    )
      throw new TestError(
        'INVALID_MOCK',
        'WS 应答必须引用唯一、有精确 URL 和文本条件的 outbound replace 规则。',
      );
    replies.add(id);
  }
  return replies;
}

/** Local WS peer. It never dials the original endpoint, including unmatched frames. */
export class StrictWs {
  private current?: Session;
  private server = new WebSocketServer({ noServer: true, maxPayload: maxFrame, perMessageDeflate: false });

  constructor(http: Server) {
    http.on('upgrade', (request, socket, head) => {
      const current = this.current;
      const reject = (status: number) =>
        socket.end(`HTTP/1.1 ${status} Denied\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      if (
        !current ||
        request.url !== '/fixture-ws' ||
        request.headers.authorization !== `Bearer ${current.token}`
      ) {
        reject(403);
        return;
      }
      const endpoint = request.headers['x-pilot-original-url'];
      if (endpoint === undefined && request.headers['x-pilot-probe'] === '1') {
        this.server.handleUpgrade(request, socket, head, (peer) => {
          peer.on('error', () => {});
          current.verified = true;
          peer.close(1000);
        });
        return;
      }
      let url: string | undefined;
      try {
        if (typeof endpoint === 'string') url = debugWsUrl(endpoint);
      } catch {
        // Bad or missing origin must never create a fixture connection.
      }
      if (!url || !current.endpoints.has(url)) {
        reject(403);
        current.fail(new TestError('missing_mock', `${current.phase}：未声明的 WS 业务端点，已阻断。`));
        return;
      }
      if (current.sockets.size >= 32 || (!current.onReceipt && current.opened >= 10000)) {
        reject(503);
        current.fail(new TestError('CAPTURE_LOST', 'WS 连接观察容量已耗尽。'));
        return;
      }
      const connectionKey = request.headers['x-pilot-connection-key'];
      if (
        connectionKey !== undefined &&
        (typeof connectionKey !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(connectionKey))
      ) {
        reject(400);
        current.fail(new TestError('INVALID_MOCK', 'WS connectionKey 格式无效。'));
        return;
      }
      const original = url;
      const generation = current.generation;
      this.server.handleUpgrade(request, socket, head, (peer) => {
        const record = { id: randomUUID(), url: original, connectionKey, socket: peer };
        current.sockets.set(record.id, record);
        current.opened++;
        const active = () => this.current === current && generation === current.generation;
        peer.on('close', (code) => {
          current.sockets.delete(record.id);
          if (active() && code !== 1000 && code !== 1001 && code !== 1005) {
            current.abnormalClose?.(code);
            current.fail(new TestError('CAPTURE_LOST', '本轮 WS 连接异常关闭，观察证据可能不完整。'));
          }
        });
        peer.on('error', () => {
          if (active()) current.fail(new TestError('CAPTURE_LOST', 'WS 帧损坏、超限或传输断开。'));
        });
        peer.on('message', (data, binary) => {
          if (!active()) return;
          if (binary) {
            current.fail(new TestError('UNSUPPORTED_FIXTURE', '独立 WS 目前仅接受文本业务消息。'));
            peer.close(1003);
            return;
          }
          const message = this.capture(current, record, 'outbound', data.toString());
          if (!message) {
            peer.close(1008);
            return;
          }
          if (!message.ruleId || !current.replyRuleIds.has(message.ruleId) || message.effective === undefined)
            return;
          // A declared request/reply is local to the sending connection;
          // public/private sockets may share an endpoint, so never select by URL.
          const reply = this.capture(current, record, 'inbound', message.effective);
          if (!reply) {
            peer.close(1008);
            return;
          }
          if (reply.effective !== undefined)
            peer.send(reply.effective, (error) => {
              if (error && active())
                current.fail(new TestError('WS_DELIVERY_UNCONFIRMED', 'WS 夹具应答未确认，不重放。', true));
            });
        });
      });
    });
  }

  private capture(current: Session, connection: SocketRecord, direction: WsDirection, text: string) {
    const matching = current.rules.filter(
      ({ match }) =>
        (!match.direction || match.direction === direction) &&
        (!match.contains || text.includes(match.contains)) &&
        (match.textEquals === undefined || text === match.textEquals) &&
        (match.connectionId
          ? match.connectionId === connection.id
          : !!match.url && wsUrlMatches(match.url, connection.url)),
    );
    const rule = matching[0];
    if (rule && matching[1]?.priority === rule.priority) {
      current.fail(
        new TestError('MOCK_CONFLICT', `${current.phase}：WS ${direction} 命中多个同优先级规则。`),
      );
      return;
    }
    if (!rule && direction === 'outbound') {
      current.fail(new TestError('missing_mock', `${current.phase}：WS outbound 未命中 Mock，已阻断。`));
      return;
    }
    const effective = rule?.action.type === 'drop' ? undefined : (rule?.action.text ?? text);
    const bytes = Buffer.byteLength(text);
    if (current.onReceipt) {
      const incoming = bytes + (effective === undefined ? 0 : Buffer.byteLength(effective));
      while (
        current.evidence.length &&
        (current.evidence.length >= 256 || current.bytes + incoming > maxEvidence)
      ) {
        const oldest = current.evidence.shift()!;
        current.bytes -=
          oldest.bytes + (oldest.effective === undefined ? 0 : Buffer.byteLength(oldest.effective));
      }
    }
    current.bytes += bytes + (effective === undefined ? 0 : Buffer.byteLength(effective));
    if (bytes > maxFrame || current.evidence.length >= 10000 || current.bytes > maxEvidence) {
      current.fail(new TestError('CAPTURE_LOST', 'WS 消息观察容量已耗尽。'));
      return;
    }
    const value = {
      id: randomUUID(),
      url: connection.url,
      connectionId: connection.id,
      generation: current.generation,
      sequence: ++current.sequence.next,
      timestamp: runnerClock(),
      direction,
      kind: 'text',
      original: text,
      effective,
      encoding: 'text',
      bytes,
      truncated: false,
      outcome: rule ? (rule.action.type === 'drop' ? 'dropped' : 'replaced') : 'synthetic',
      ruleId: rule?.id,
    } as const;
    current.evidence.push(value);
    current.onReceipt?.(value);
    return value;
  }

  plan(
    token: string,
    endpoints: readonly string[],
    rules: WsRule[],
    fail: Session['fail'],
    sequence = { next: 0 },
    replyRuleIds: readonly string[] = [],
    abnormalClose?: Session['abnormalClose'],
  ) {
    const activeRules = rules.filter(({ enabled }) => enabled);
    const normalized = new Set(endpoints.map(debugWsUrl));
    const replies = debugWsReplies(normalized, activeRules, replyRuleIds);
    this.finish();
    this.current = {
      token,
      endpoints: normalized,
      rules: activeRules.sort((a, b) => b.priority - a.priority),
      replyRuleIds: replies,
      sockets: new Map(),
      evidence: [],
      bytes: 0,
      sequence,
      generation: 1,
      opened: 0,
      verified: false,
      phase: '启动',
      fail,
      abnormalClose,
    };
  }

  rotate(token: string) {
    const current = this.current;
    if (!current) return;
    current.generation++;
    current.token = token;
    current.verified = false;
    current.phase = '热重启';
    this.terminate(current);
  }
  ready() {
    if (this.current) this.current.phase = '执行';
  }
  get verified() {
    return !!this.current?.verified;
  }
  records() {
    return this.current?.evidence.slice() ?? [];
  }
  rollingEvidence(emit: (record: WsMessage) => void) {
    if (this.current) this.current.onReceipt = emit;
  }
  get opened() {
    return this.current?.opened ?? 0;
  }
  async inject(url: string, text: string, signal: AbortSignal, connectionKey?: string) {
    signal.throwIfAborted();
    const current = this.current;
    const target = debugWsUrl(url);
    const candidates = [...(current?.sockets.values() ?? [])].filter(
      (connection) =>
        connection.url === target &&
        (connectionKey === undefined || connection.connectionKey === connectionKey) &&
        connection.socket.readyState === WebSocket.OPEN,
    );
    const [connection] = candidates;
    if (!current || !connection || candidates.length !== 1)
      throw new TestError(
        'WS_TARGET',
        `WS 注入要求本轮唯一在线连接，按 ${connectionKey ? 'URL + connectionKey' : 'URL'} 匹配到 ${candidates.length} 条。`,
      );
    const record = this.capture(current, connection, 'inbound', text);
    if (!record) throw new TestError('WS_CAPTURE_FAILED', 'WS 注入无法记录；未发送。');
    const frame = record.effective;
    if (frame !== undefined)
      await new Promise<void>((resolve, reject) => {
        connection.socket.send(frame, (error) => {
          if (error) reject(new TestError('WS_DELIVERY_UNCONFIRMED', 'WS 写入未确认，不重放。', true));
          else if (signal.aborted || this.current !== current || current.generation !== record.generation)
            reject(new TestError('WS_DELIVERY_UNCONFIRMED', 'WS 写入跨越了观察窗口，不重放。', true));
          else resolve();
        });
      });
    return { connectionId: connection.id };
  }
  private terminate(current: Session) {
    for (const { socket } of current.sockets.values()) socket.terminate();
    current.sockets.clear();
  }
  finish() {
    const current = this.current;
    this.current = undefined;
    if (current) this.terminate(current);
  }
  close() {
    this.finish();
    for (const peer of this.server.clients) peer.terminate();
    return new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}
