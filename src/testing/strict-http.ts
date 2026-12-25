import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { bodySnapshot, entry, matchesHttp } from '../browser/http';
import type { HistoryEntry, RequestSnapshot, Rule } from '../model';
import { bindTemplates, parseJsonTemplate, TestError } from './model';

import { runnerClock } from './runner-clock';
import { StrictWs } from './strict-ws';

export { runnerClock } from './runner-clock';

export class StrictHttp {
  private current?: {
    runId: string;
    token: string;
    rules: Rule[];
    states: Map<string, string>;
    records: Map<string, HistoryEntry & { generation: number; sequence: number }>;
    sizes: Map<string, number>;
    onReceipt?: (record: HistoryEntry) => void;
    generation: number;
    sequence: { next: number };
    bytes: number;
    verified: boolean;
    declaredChannels: ReadonlySet<string>;
    confirmedChannels: Set<string>;
    delayMs: number;
    controller: AbortController;
    phase: string;
    fail: (error: TestError) => void;
  };
  private server = createServer(async (req, res) => {
    const ctx = this.current;
    const reject = (status: number) => {
      if (!res.destroyed) res.writeHead(status).end();
    };
    if (
      !ctx ||
      ctx.controller.signal.aborted ||
      !['/fixture', '/fixture-channel'].includes(req.url ?? '') ||
      !['POST', 'HEAD'].includes(req.method ?? '') ||
      req.headers.authorization !== `Bearer ${ctx.token}`
    ) {
      reject(403);
      return;
    }
    if (req.url === '/fixture-channel') {
      const channel = req.headers['x-pilot-channel'];
      if (req.method !== 'HEAD' || typeof channel !== 'string' || !ctx.declaredChannels.has(channel)) {
        reject(403);
        return;
      }
      ctx.confirmedChannels.add(channel);
      reject(204);
      return;
    }
    if (req.method === 'HEAD') {
      ctx.verified = true;
      reject(204);
      return;
    }
    const at = runnerClock(),
      generation = ctx.token,
      lifetime = ctx.controller.signal;
    try {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 1024 * 1024) throw new TestError('CAPTURE_LOST', '测试请求超过 1 MiB。');
        chunks.push(chunk);
      }
      if (this.current !== ctx || ctx.token !== generation || ctx.controller.signal.aborted) {
        reject(410);
        return;
      }
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const url = new URL(value.url);
      if (
        !['https:', 'http:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.hash ||
        typeof value.method !== 'string' ||
        !/^[A-Z]{1,20}$/.test(value.method)
      )
        throw new TestError('INVALID_FIXTURE_REQUEST', '测试传输收到无效的原始请求。');
      const headers = value.headers ?? [];
      if (
        !Array.isArray(headers) ||
        headers.length > 128 ||
        headers.some(
          (pair) => !Array.isArray(pair) || pair.length !== 2 || pair.some((str) => typeof str !== 'string'),
        )
      )
        throw new TestError('INVALID_FIXTURE_REQUEST', '测试传输请求头无效。');
      const request: RequestSnapshot = {
        ...bodySnapshot(headers, Buffer.from(typeof value.body === 'string' ? value.body : '')),
        url: url.href,
        method: value.method,
      };
      const record = { ...entry(request, at), generation: ctx.generation, sequence: ++ctx.sequence.next };
      if (!this.reserve(ctx, bytes, ctx.onReceipt ? 256 : 10000))
        throw new TestError('CAPTURE_LOST', 'HTTP 独立观察窗口超过容量，无法证明断言。');
      ctx.sizes.set(record.id, bytes);
      ctx.records.set(record.id, record);
      const matching = ctx.rules.filter((rule) => matchesHttp(rule, request, ctx.states));
      const rule = matching[0];
      if (!rule?.mock || matching[1]?.priority === rule.priority) {
        const code = rule?.mock ? 'MOCK_CONFLICT' : 'missing_mock';
        record.error = code;
        ctx.onReceipt?.(record);
        reject(502);
        const path = url.pathname
          .split('/')
          .filter(Boolean)
          .map(() => ':segment')
          .join('/');
        const candidates = ctx.rules
          .filter(({ match }) => !match.host || match.host === url.hostname)
          .slice(0, 10)
          .map(({ id }) => id);
        ctx.fail(
          new TestError(
            code,
            `${ctx.phase}：${request.method} ${url.hostname}/${path}；候选规则：${candidates.join(', ') || '无'}。`,
          ),
        );
        return;
      }
      record.mocked = true;
      record.requestRuleId = rule.id;
      if (rule.scenario?.next) ctx.states.set(rule.scenario.id, rule.scenario.next);
      const mock = rule.mock;
      const body = Buffer.from(mock.body);
      if (!this.reserve(ctx, body.length)) throw new TestError('CAPTURE_LOST', 'HTTP 响应观察窗口超过容量。');
      ctx.sizes.set(record.id, bytes + body.length);
      const responseHeaders = Object.entries(mock.headers);
      if (ctx.delayMs) await delay(ctx.delayMs, undefined, { signal: lifetime });
      if (this.current !== ctx || ctx.token !== generation || ctx.controller.signal.aborted) {
        reject(410);
        return;
      }
      record.duration = runnerClock() - at;
      record.response = { ...bodySnapshot(responseHeaders, body), status: mock.status };
      ctx.onReceipt?.(record);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ status: mock.status, headers: responseHeaders, body: mock.body }));
    } catch (error) {
      if (lifetime.aborted || this.current !== ctx || ctx.token !== generation) {
        reject(410);
        return;
      }
      reject(502);
      if (this.current === ctx)
        ctx.fail(
          error instanceof TestError ? error : new TestError('FIXTURE_TRANSPORT', '无法处理测试 HTTP 请求。'),
        );
    }
  });

  readonly ws = new StrictWs(this.server);

  async start() {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', resolve);
    });
    const address = this.server.address();
    if (!address || typeof address === 'string') throw new Error('测试 HTTP 绑定失败。');
    return address.port;
  }
  plan(
    runId: string,
    rules: Rule[],
    delayMs: number,
    fail: (error: TestError) => void,
    channels: readonly string[] = [],
  ) {
    this.finish();
    // Wall-clock fixture data is distinct from the monotonic evidence clock.
    // Freeze it per case; rotate() must not change restored objects' timestamps.
    const unixSeconds = Math.floor(Date.now() / 1000);
    const fixtureTimestamp = '${fixture.unixSeconds}';
    const fixtureRules = rules.map((rule) => {
      const mock = rule.mock;
      if (!mock?.body.includes(fixtureTimestamp)) return rule;
      const body = JSON.stringify(parseJsonTemplate(mock.body), (_key, value) =>
        value === fixtureTimestamp ? unixSeconds : value,
      );
      return { ...rule, mock: { ...mock, body } };
    });
    this.current = {
      runId,
      token: randomUUID(),
      rules: bindTemplates(fixtureRules, {}, runId).sort((a, b) => b.priority - a.priority),
      states: new Map(),
      records: new Map(),
      sizes: new Map(),
      generation: 1,
      sequence: { next: 0 },
      bytes: 0,
      verified: false,
      declaredChannels: new Set(channels),
      confirmedChannels: new Set(),
      controller: new AbortController(),
      delayMs,
      phase: '启动',
      fail,
    };
  }
  get sequence() {
    return this.current?.sequence;
  }
  get token() {
    return this.current?.token;
  }
  channelVerified(id: string) {
    return !!this.current?.confirmedChannels.has(id);
  }
  get verified() {
    return !!this.current?.verified;
  }
  rotate() {
    if (this.current) {
      this.current.phase = '热重启';
      this.current.generation++;
      this.current.verified = false;
      this.current.confirmedChannels.clear();
      this.current.controller.abort();
      this.current.controller = new AbortController();
      this.current.token = randomUUID();
      this.ws.rotate(this.current.token);
    }
  }
  ready() {
    if (this.current) this.current.phase = '执行';
    this.ws.ready();
  }
  records() {
    return [...(this.current?.records.values() ?? [])];
  }
  /** Only after a Monkey start has been verified; normal test assertions retain their full evidence window. */
  rollingEvidence(emit: (record: HistoryEntry) => void) {
    if (this.current) this.current.onReceipt = emit;
  }
  private reserve(ctx: NonNullable<StrictHttp['current']>, bytes: number, count = Infinity) {
    const over = () => ctx.bytes + bytes > 16 * 1024 * 1024 || ctx.records.size >= count;
    if (over() && ctx.onReceipt) {
      for (const [id, record] of ctx.records) {
        if (!record.response && !record.error) continue; // Don't evict an in-flight request.
        ctx.bytes -= ctx.sizes.get(id) ?? 0;
        ctx.sizes.delete(id);
        ctx.records.delete(id);
        if (!over()) break;
      }
    }
    if (over()) return false;
    ctx.bytes += bytes;
    return true;
  }
  finish() {
    this.ws.finish();
    this.current?.controller.abort();
    this.current = undefined;
  }
  async close() {
    this.finish();
    await this.ws.close();
    this.server.closeAllConnections();
    return new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}
