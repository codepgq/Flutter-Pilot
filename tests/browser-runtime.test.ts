import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { chmod, mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserDependencies } from '../src/browser/dependencies';
import { BrowserWorkerClient } from '../src/browser/client';
import { BrowserController } from '../src/browser/controller';
import { TestController, type TestHost } from '../src/testing/controller';
import { TestStore } from '../src/testing/store';
import { BrowserError, browserMcpTools, browserUrl } from '../src/browser/protocol';
import { matchesHttp, patchRequest, selectHttp, bodySnapshot, bodyLimit } from '../src/browser/http';
import { BrowserSockets } from '../src/browser/websocket';
import { BrowserWsHistory } from '../src/browser/ws-history';
let root: string;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

it('cleans up a browser IPC request immediately if serialization fails', async () => {
  const worker = new BrowserWorkerClient('unused');
  const send = vi.fn((frame) => JSON.stringify(frame));
  Object.assign(worker, { child: { connected: true, send } });
  const cancel = new AbortController();
  await expect(worker.request('fixture', { value: 1n }, cancel.signal)).rejects.toMatchObject({
    code: 'WORKER_DISCONNECTED',
    uncertain: true,
  });
  cancel.abort();
  expect(send).toHaveBeenCalledTimes(1);
  expect(worker['pending'].size).toBe(0);
});

it('settles cancellation if the browser IPC channel closes during delivery', async () => {
  const worker = new BrowserWorkerClient('unused');
  const send = vi.fn((frame) => {
    if (frame.cancel) throw new Error('closed');
  });
  Object.assign(worker, { child: { connected: true, send } });
  const cancel = new AbortController();
  const request = worker.request('fixture', {}, cancel.signal);
  cancel.abort();
  await expect(request).rejects.toMatchObject({ code: 'CANCELLED', uncertain: true });
  expect(send).toHaveBeenCalledTimes(2);
  expect(worker['pending'].size).toBe(0);
});

async function socketFixture() {
  const sockets = new BrowserSockets(() => {});
  sockets.capture = true;
  let route!: (socket: any) => void;
  let outbound!: (message: string | Buffer) => void;
  let inbound!: (message: string | Buffer) => void;
  let close!: (code?: number, reason?: string) => void;
  let serverClosed!: typeof close;
  const server = {
    onMessage: (callback: typeof inbound) => {
      inbound = callback;
    },
    onClose: (callback: typeof close) => {
      serverClosed = callback;
    },
    send: vi.fn(),
    close: vi.fn(async () => {}),
  };
  const page = Object.assign(new EventEmitter(), {
    routeWebSocket: (_pattern: string, callback: typeof route) => {
      route = callback;
    },
  });
  await sockets.install(page as any, 'page', 'runtime', 1);
  const client = {
    url: () => 'wss://example.test/events',
    protocols: () => [],
    connectToServer: () => server,
    onMessage: (callback: typeof outbound) => {
      outbound = callback;
    },
    onClose: (callback: typeof close) => {
      close = callback;
    },
    send: vi.fn(),
    close: vi.fn(async () => {}),
  };
  route(client);
  return { sockets, inbound, outbound, close, client, server, page, serverClosed };
}

it('releases page listeners and closes the peer only once when WS close events race', async () => {
  const { sockets, close, serverClosed, server, client, page, inbound } = await socketFixture();
  expect(page.listenerCount('close')).toBe(1);
  server.close.mockRejectedValueOnce(new Error('page gone'));
  close(1006);
  serverClosed(1000);
  inbound('late');
  expect(page.listenerCount('close')).toBe(0);
  expect(server.close).toHaveBeenCalledTimes(1);
  expect(client.close).not.toHaveBeenCalled();
  expect(client.send).not.toHaveBeenCalled();
  expect(sockets.history({}).total).toBe(0);
  expect(sockets.list()[0].status).toBe('closed');
});

it('bounds HTTP text by bytes without inserting a partial code point', () => {
  const prefix = 'a'.repeat(bodyLimit - 1);
  const snapshot = bodySnapshot([], Buffer.from(prefix + '中'));
  expect(snapshot.truncated).toBe(true);
  expect(snapshot.body.length).toBe(prefix.length);
  expect(snapshot.body === prefix).toBe(true);
});

it('retains browser binary WS frames through the exact byte limit, then records a valid prefix', async () => {
  const { sockets, inbound, client } = await socketFixture();
  const limit = 256 * 1024;
  for (const size of [limit, limit + 1]) {
    const data = Buffer.alloc(size, 0xa5);
    inbound(data);
    const record = sockets.get(sockets.history({}).items[0].id);
    expect(record.bytes).toBe(size);
    expect(record.truncated).toBe(size > limit);
    expect(Buffer.from(record.original, 'base64').equals(data.subarray(0, limit))).toBe(true);
    expect(record.effective === record.original).toBe(true);
    expect(client.send.mock.lastCall?.[0]).toBe(data);
  }
});

it('truncates browser WS history by UTF-8 bytes without changing the forwarded text', async () => {
  const { sockets, outbound, server } = await socketFixture();
  const prefix = '中'.repeat(87381);
  outbound(prefix + '😀');
  const record = sockets.get(sockets.history({}).items[0].id);
  expect(record.original === prefix).toBe(true);
  expect(record.effective === prefix).toBe(true);
  expect(record.truncated).toBe(true);
  expect(server.send.mock.lastCall?.[0] === prefix + '😀').toBe(true);
});

it('clears browser WS message bodies without closing live sockets and prunes closed connection history', async () => {
  const { sockets, inbound, close } = await socketFixture();
  inbound('push-1');
  expect(sockets.history({ includeBodies: true } as any)).toMatchObject({
    total: 1,
    items: [{ original: 'push-1', direction: 'inbound' }],
  });
  expect(sockets.clearHistory()).toMatchObject({ ok: true, cleared: 1 });
  expect(sockets.list()).toHaveLength(1);
  expect(sockets.history({} as any).total).toBe(0);
  close(1000, 'done');
  expect(sockets.clearHistory()).toMatchObject({ ok: true, cleared: 0 });
  expect(sockets.list()).toHaveLength(0);
});
it('status and construction never create dependency state or start a Worker', async () => {
  root = await mkdtemp(join(tmpdir(), 'pilot-browser-unit-'));
  const controller = new BrowserController({
    project: { projectId: 'project', workspacePath: root },
    rulesDirectory: join(root, 'scenes'),
    storage: join(root, 'private'),
    resources: join(process.cwd(), 'resources/browser'),
    workerPath: 'missing',
  });
  expect((await controller.status()).running).toBe(false);
  expect(controller.targets()).toEqual([]);
  expect((await controller.status()).dependencies.prepared).toBe(false);
  await expect(controller.execute('create_browser_context', {})).rejects.toMatchObject({
    code: 'BROWSER_NOT_PREPARED',
  });
  await controller.dispose();
});
it('reopens browser WS history including observations drained at shutdown and keeps records after a live clear', async () => {
  root = await mkdtemp(join(tmpdir(), 'pilot-browser-ws-history-'));
  const settings = { retentionDays: 7, maxRecords: 20 };
  const warn = vi.fn();
  const storage = join(root, 'private');
  const controller = new BrowserController({
    project: { projectId: 'project', workspacePath: root },
    rulesDirectory: join(root, 'scenes'),
    storage,
    resources: join(process.cwd(), 'resources/browser'),
    workerPath: 'missing',
    wsHistorySettings: settings,
  });
  controller.on('log', warn);
  const target = { runtimeId: 'context', generation: 1 };
  const timestamp = Date.now();
  const connection = {
    ...target,
    id: 'connection',
    pageId: 'page',
    endpoint: 'ws://fixture.test/feed',
    isolateId: 'page',
    status: 'open',
    capture: 'attached',
    sent: 0,
    received: 2,
    openedAt: timestamp - 10,
  } as const;
  const message = {
    ...target,
    pageId: 'page',
    id: 'before',
    connectionId: connection.id,
    timestamp,
    kind: 'text',
    direction: 'inbound',
    outcome: 'replaced',
    ruleId: 'fill',
    encoding: 'text',
    original: 'initial',
    effective: 'filled',
    bytes: 7,
    truncated: false,
  } as const;
  (controller as any).contexts.set(target.runtimeId, {
    state: target,
    scenes: { dispose: () => {} },
    workflows: { dispose: async () => {} },
    tests: { dispose: async () => {} },
  });
  controller.worker.emit('ws', { ...target, connection, message });
  vi.spyOn(controller.worker, 'stop').mockImplementation(async () => {
    controller.worker.emit('ws', {
      ...target,
      connection,
      message: { ...message, id: 'after', timestamp: timestamp + 1 },
    });
  });
  await controller.dispose();
  const reopened = new BrowserWsHistory(storage, settings, warn);
  try {
    expect(await reopened.store.get('before', target)).toMatchObject(message);
    expect(await reopened.store.list({}, { ...target, generation: 2 })).toMatchObject({ total: 0 });
    await reopened.store.clearTarget(target, timestamp);
    expect(await reopened.store.list({}, target)).toMatchObject({ total: 1, items: [{ id: 'after' }] });
    expect(await reopened.store.connections(target)).toMatchObject([
      { id: connection.id, status: 'disconnected' },
    ]);
    expect(warn).not.toHaveBeenCalled();
  } finally {
    await reopened.dispose();
  }
});
it('pages list_tests for a browser target using the shared Test Case catalogue', async () => {
  root = await mkdtemp(join(tmpdir(), 'pilot-browser-tests-'));
  const controller = new BrowserController({
    project: { projectId: 'project', workspacePath: root },
    rulesDirectory: root,
    storage: join(root, 'private'),
    resources: join(process.cwd(), 'resources/browser'),
    workerPath: 'missing',
  });
  const store = new TestStore(root);
  const tests = ['a', 'b'].map((id) => ({
    id,
    name: id,
    action: { sceneId: 'operations', actionId: 'submit' },
    expect: { http: [{ id: 'request', match: { method: 'POST' } }] },
  }));
  await writeFile(store.file, JSON.stringify({ version: 2, tests }));
  const target = { runtimeId: 'context', generation: 1 };
  const catalogue = new TestController(store, {} as TestHost);
  (controller as any).contexts.set(target.runtimeId, { state: target, tests: catalogue });
  const running = vi.spyOn(controller.worker, 'running', 'get').mockReturnValue(true);
  try {
    await expect(controller.execute('list_tests', { target, offset: 1, limit: 1 })).resolves.toMatchObject({
      totalTests: 2,
      tests: [{ id: 'b' }],
    });
  } finally {
    running.mockRestore();
    (controller as any).contexts.clear();
    await controller.dispose();
  }
});
it('dependency preparation respects already cancelled signals and permits explicit retry', async () => {
  root = await mkdtemp(join(tmpdir(), 'pilot-browser-deps-'));
  const deps = new BrowserDependencies(join(root, 'private'), join(process.cwd(), 'resources/browser'));
  const signal = AbortSignal.abort();
  await expect(deps.prepare(signal)).rejects.toBeDefined();
  await expect(deps.prepare(signal)).rejects.toBeDefined();
  expect((await deps.status()).prepared).toBe(false);
});
it('reports an installed system browser before preparing the private runtime', async () => {
  root = await mkdtemp(join(tmpdir(), 'pilot-browser-system-'));
  const browser = join(root, 'Chrome');
  await writeFile(browser, 'fixture');
  await chmod(browser, 0o755);
  const deps = new BrowserDependencies(join(root, 'private'), join(process.cwd(), 'resources/browser'), {
    systemBrowsers: [browser],
  });
  expect(await deps.status()).toMatchObject({
    prepared: false,
    systemBrowserAvailable: true,
  });
  await deps.dispose();
});
it('distinguishes dependency timeout from a generic browser preparation failure', async () => {
  root = await mkdtemp(join(tmpdir(), 'pilot-browser-timeout-'));
  const deps = new BrowserDependencies(join(root, 'private'), join(process.cwd(), 'resources/browser'), {
    systemBrowsers: [],
    timeoutMs: 20,
  });
  await expect(
    (deps as any).run(
      process.execPath,
      ['-e', 'setTimeout(() => {}, 5000)'],
      root,
      undefined,
      '下载 Chromium',
    ),
  ).rejects.toMatchObject({
    code: 'BROWSER_PREPARE_TIMEOUT',
    message: expect.stringContaining('下载 Chromium超过'),
  });
  await deps.dispose();
});
it('browser schema requires exact Context/Page identity and rejects credentials or executable URLs', () => {
  expect(
    browserMcpTools.navigate_browser_page.schema.safeParse({
      sessionId: 's',
      target: { runtimeId: 'c', generation: 1 },
      url: 'http://localhost',
    }).success,
  ).toBe(false);
  expect(() => browserUrl('javascript:alert(1)')).toThrow();
  expect(() => browserUrl('https://user:password@localhost')).toThrow();
  expect(browserUrl('http://localhost:4173')).toBe('http://localhost:4173/');
});
it('HTTP matching, priority, query duplicates, case-insensitive headers, and original path share rule contracts', () => {
  const req = {
    ...bodySnapshot([['X-Test', 'yes']], Buffer.from('data')),
    url: 'https://example.test/a?q=no&q=yes',
    method: 'POST',
  };
  const rule = {
    id: 'r',
    name: 'r',
    enabled: true,
    priority: 1,
    match: {
      method: 'post',
      host: 'EXAMPLE.test',
      path: '/a',
      query: { q: 'yes' },
      headers: { 'x-test': 'yes' },
    },
    mock: { status: 200, headers: {}, body: 'ok' },
  };
  expect(matchesHttp(rule, req, new Map())).toBe(true);
  expect(selectHttp([rule, { ...rule, id: 'higher', priority: 2 }], req, 'request', new Map())?.id).toBe(
    'higher',
  );
  expect(
    matchesHttp({ ...rule, scenario: { id: 'run', initial: 'empty', when: 'pending' } }, req, new Map()),
  ).toBe(false);
  const changed = patchRequest(
    {
      ...req,
      headers: [
        ['cookie', 'private'],
        ['authorization', 'private'],
      ],
    },
    { ...rule, request: { url: 'https://other.test/next', query: { q: null } } },
  );
  expect(changed.headers).toEqual([]);
  expect(changed.url).toBe('https://other.test/next');
  expect(req.url).toContain('/a?');
});

it.each(['wait_for_widget', 'get_ui_snapshot', 'find_widget', 'take_screenshot', 'tap'])(
  'keeps cancellation ownership appropriate for direct %s calls',
  async (tool) => {
    root = await mkdtemp(join(tmpdir(), 'pilot-browser-cancel-'));
    const controller = new BrowserController({
      project: { projectId: 'project', workspacePath: root },
      rulesDirectory: join(root, 'scenes'),
      storage: join(root, 'private'),
      resources: join(process.cwd(), 'resources/browser'),
      workerPath: 'missing',
    });
    const target = { runtimeId: 'context', generation: 1, pageId: 'page' };
    const context = { state: { ...target, pages: [{ pageId: 'page' }] }, busy: undefined };
    (controller as any).contexts.set(target.runtimeId, context);
    vi.spyOn(controller.worker, 'running', 'get').mockReturnValue(true);
    const request = vi
      .spyOn(controller.worker, 'request')
      .mockRejectedValueOnce(new BrowserError('CANCELLED', 'cancelled before response', true))
      .mockResolvedValue({ ok: true });
    const args = {
      sessionId: 's',
      target,
      ...(['get_ui_snapshot', 'take_screenshot'].includes(tool)
        ? { source: 'web', ...(tool === 'take_screenshot' ? { mode: 'screen' } : {}) }
        : { selector: { source: 'web', testId: 'button' } }),
    };
    try {
      await expect(controller.execute(tool, args)).rejects.toMatchObject({ code: 'CANCELLED' });
      const next = controller.execute('tap', {
        sessionId: 's',
        target,
        selector: { source: 'web', testId: 'button' },
      });
      if (tool === 'tap') {
        await expect(next).rejects.toMatchObject({ code: 'WORKFLOW_BUSY' });
        expect(request).toHaveBeenCalledTimes(1);
      } else {
        await expect(next).resolves.toEqual({ ok: true });
        expect(request).toHaveBeenCalledTimes(2);
      }
    } finally {
      (controller as any).contexts.clear();
      vi.restoreAllMocks();
      await controller.dispose();
    }
  },
);
