import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { Browser, BrowserServer, BrowserContext, CDPSession, Page } from 'playwright';
import { validateRuleDocument, type Rule, type HistoryEntry, type HistoryQuery } from '../model';
import { BrowserError, browserUrl, type BrowserContextState } from './protocol';
import {
  assertMonkeyOrigin,
  denyBrowserNetwork,
  diagnosticHash,
  installMonkeyHttp,
  type MonkeyBrowserPolicy,
} from './monkey-isolation';
import type { Diagnostic } from '../testing/monkey/model';
import { DynamicHttp } from './dynamic-http';
import { installHttp } from './interception';
import { executeWebUi, installMonkeyTargetGuard } from './ui';
import { monkeyWebElements, visualWebState } from './elements';
import { BrowserSockets } from './websocket';
import { validateWsRuleDocument } from '../ws/model';
import { trustedProfile } from './trust';
import { launchVisibilityChromium } from './visibility-chromium';
const token = process.env.FLUTTER_PILOT_BROWSER_TOKEN ?? '';
const generation = Number(process.env.FLUTTER_PILOT_BROWSER_GENERATION);
// Authenticate only the Node IPC link, not Chromium or any of its helpers.
delete process.env.FLUTTER_PILOT_BROWSER_TOKEN;
if (!token || !Number.isSafeInteger(generation) || !process.send)
  throw new Error('Worker requires authenticated parent IPC.');
interface Context {
  sockets: BrowserSockets;
  id: string;
  context: BrowserContext;
  pages: Map<string, Page>;
  ready: Map<Page, Promise<void>>;
  history: HistoryEntry[];
  historyBytes: number;
  capture: boolean;
  mock: boolean;
  rules: Rule[];
  states: Map<string, string>;
  dynamic: DynamicHttp;
  monkey?: MonkeyBrowserPolicy;
  diagnostics: Diagnostic[];
  isolationFailure?: Diagnostic;
}
const monkeySessions = new WeakMap<Page, Promise<CDPSession>>();
function monkeySession(page: Page) {
  let session = monkeySessions.get(page);
  if (!session) {
    session = page.context().newCDPSession(page);
    monkeySessions.set(page, session);
  }
  return session;
}
async function monkeyHistory(page: Page, policy: MonkeyBrowserPolicy) {
  const session = await monkeySession(page);
  const history = await session.send('Page.getNavigationHistory');
  const entry = history.entries[history.currentIndex - 1];
  const previous = entry && new URL(entry.url).origin === new URL(policy.entry).origin ? entry : undefined;
  return { history, previous };
}
const runtimeErrors = new WeakMap<Page, number>();
const consoleCounts = new WeakMap<Page, Record<string, number>>();
// Keep browser storage inside the batch worker. Never serialize credentials to the host or disk.
const scopes = new WeakMap<BrowserContext, string>();
let previousStorage:
  { scope: string; state: Awaited<ReturnType<BrowserContext['storageState']>> } | undefined;
const contexts = new Map<string, Context>();
const pending = new Map<string, AbortController>();
let browser: Browser | undefined;
let browserServer: BrowserServer | undefined;
let visibilityBrowser: Awaited<ReturnType<typeof launchVisibilityChromium>> | undefined;
let denyProxy: Awaited<ReturnType<typeof denyBrowserNetwork>> | undefined;
let launching: Promise<void> | undefined;
let launchMode: { isolated: boolean; visibility: boolean; headless: boolean } | undefined;
let ownedPid: number | undefined;
let trustedFingerprints: string[] = [];
let closing = false;
const clock = () => performance.timeOrigin + performance.now();
const send = (value: Record<string, unknown>) => {
  if (process.connected)
    process.send?.({ token, generation, ...value }, (error: Error | null) => {
      if (error) void shutdown(1);
    });
};
function registerChild(pid: number) {
  ownedPid = pid;
  send({ event: 'ownedProcess', pid });
}
function reapChild() {
  if (!ownedPid) return;
  const pid = ownedPid;
  try {
    // Both Playwright and our pipe launcher create a dedicated POSIX process group.
    // On Windows the launchers own process shutdown; only force a live root on timeout.
    if (process.platform !== 'win32') process.kill(-pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
  ownedPid = undefined;
  send({ event: 'releasedProcess', pid });
}
async function releaseBrowser() {
  const connected = browser;
  browser = undefined;
  await connected?.close().catch(() => {});
  if (browserServer) await browserServer.close().catch(() => browserServer!.kill());
  await visibilityBrowser?.stop();
  reapChild();
  denyProxy?.close();
  denyProxy = browserServer = visibilityBrowser = launchMode = undefined;
  trustedFingerprints = [];
}
function state(c: Context): BrowserContextState {
  return {
    runtimeId: c.id,
    generation,
    backend: 'direct',
    trustedFingerprints,
    serviceWorkers: 'block',
    cache: 'routing_disables_http_cache',
    pages: [...c.pages].map(([pageId, page]) => ({ pageId, url: page.url() })),
  };
}
function save(c: Context, value: HistoryEntry, pageId?: string) {
  if (!contexts.has(c.id) || !c.capture) return;
  value.duration = clock() - value.startedAt;
  const record = { ...value, runtimeId: c.id, generation, pageId };
  c.history.unshift(record);
  c.historyBytes += Buffer.byteLength(JSON.stringify(record));
  while (c.history.length > 1000 || c.historyBytes > 32 * 1024 * 1024) {
    const removed = c.history.pop();
    if (removed) c.historyBytes -= Buffer.byteLength(JSON.stringify(removed));
    else break;
  }
  send({ event: 'http', runtimeId: c.id, pageId, entry: record });
}
async function dispatch(method: string, args: any, signal: AbortSignal) {
  signal.throwIfAborted();
  if (method === 'status')
    return {
      contexts: [...contexts.values()].map(state),
      pid: process.pid,
      browserPid: browserServer?.process().pid ?? visibilityBrowser?.pid,
    };
  if (method === 'clock') return clock();
  if (method === 'create') {
    if (args.monkey) assertMonkeyOrigin(args.monkey);
    const mode = {
      isolated: !!args.monkey,
      visibility: !!args.monkey?.cycleVisibility,
      headless: args.headless ?? true,
    };
    if (mode.isolated && (args.trustedCertificates?.length || args.storageScope))
      throw new BrowserError('ISOLATION_REQUIRED', 'Monkey requires fresh, untrusted browser storage.');
    if (mode.visibility && mode.headless)
      throw new BrowserError('VISIBILITY_UNAVAILABLE', 'Page visibility switching requires headed Chromium.');
    // Proxy creation itself is asynchronous. Reserve the policy before awaiting it,
    // so concurrent create requests cannot join a different kind of launch.
    if (
      launchMode &&
      (launchMode.isolated !== mode.isolated ||
        launchMode.visibility !== mode.visibility ||
        (mode.isolated && launchMode.headless !== mode.headless))
    )
      throw new BrowserError('ISOLATION_REQUIRED', 'Incompatible Chromium launch modes.');
    if ((browser || launching) && args.trustedCertificates?.length)
      throw new BrowserError(
        'TRUST_ALREADY_FIXED',
        'Certificate trust is fixed when the Worker browser starts. Close/recreate the Worker before changing trust.',
      );
    if (!browser && !launching) {
      launchMode = mode;
      launching = (async () => {
        const dependencyRoot = process.env.FLUTTER_PILOT_BROWSER_DEPENDENCIES!;
        const { chromium } = createRequire(join(dependencyRoot, 'package.json'))(
          'playwright',
        ) as typeof import('playwright');
        const trust = args.trustedCertificates?.length
          ? await trustedProfile(args.trustedCertificates)
          : undefined;
        trustedFingerprints = trust?.fingerprints ?? [];
        if (args.monkey) denyProxy = await denyBrowserNetwork();
        if (args.monkey?.cycleVisibility) {
          const executable = process.env.FLUTTER_PILOT_BROWSER_EXECUTABLE;
          if (!denyProxy || args.headless !== false || trust || !executable)
            throw new BrowserError('VISIBILITY_UNAVAILABLE', 'Expected owned, isolated headed Chromium.');
          visibilityBrowser = await launchVisibilityChromium(
            chromium,
            executable,
            denyProxy.url,
            registerChild,
          );
          browser = visibilityBrowser.browser;
        } else {
          browserServer = await chromium.launchServer({
            headless: args.headless ?? true,
            executablePath: process.env.FLUTTER_PILOT_BROWSER_EXECUTABLE,
            args: [
              '--disable-crash-reporter',
              ...(denyProxy
                ? [
                    '--proxy-bypass-list=<-loopback>',
                    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
                    '--disable-quic',
                  ]
                : []),
            ],
            ...(denyProxy ? { proxy: { server: denyProxy.url } } : {}),
            ...(trust
              ? {
                  ignoreDefaultArgs: true,
                  args: [
                    `--user-data-dir=${trust.profile}`,
                    '--remote-debugging-pipe',
                    '--no-first-run',
                    '--no-default-browser-check',
                    '--disable-crash-reporter',
                    '--password-store=basic',
                    '--use-mock-keychain',
                    '--disable-background-networking',
                    '--no-startup-window',
                    ...(args.headless === false ? [] : ['--headless=new']),
                  ],
                }
              : {}),
          });
          registerChild(browserServer.process().pid!);
          browser = await chromium.connect(browserServer!.wsEndpoint());
        }
        if (!browser.isConnected()) throw new BrowserError('WORKER_DISCONNECTED', 'Browser startup failed.');
        browser.on('disconnected', () => {
          if (!closing && browser) void shutdown(1);
        });
      })()
        .catch(async (error) => {
          await releaseBrowser();
          throw error;
        })
        .finally(() => {
          launching = undefined;
        });
    }
    await launching;
    signal.throwIfAborted();
    if (closing || !browser) throw new BrowserError('WORKER_DISCONNECTED', 'Browser is stopping.');
    const storageState =
      previousStorage && previousStorage.scope === args.storageScope ? previousStorage.state : undefined;
    previousStorage = undefined;
    const context = await browser!.newContext({
      storageState,
      acceptDownloads: !args.monkey,
      serviceWorkers: 'block',
      viewport: args.viewport,
      locale: args.monkey?.locale,
    });
    if (args.storageScope) scopes.set(context, args.storageScope);
    const c: Context = {
      sockets: new BrowserSockets(send),
      id: randomUUID(),
      context,
      pages: new Map(),
      ready: new Map(),
      history: [],
      historyBytes: 0,
      capture: true,
      mock: false,
      rules: [],
      states: new Map(),
      dynamic: new DynamicHttp(),
      diagnostics: [],
      monkey: args.monkey,
    };
    contexts.set(c.id, c);
    const record = (item: Diagnostic) => {
      if (!c.monkey) return;
      if (item.severity === 'environment') c.isolationFailure ??= item;
      if (item.severity === 'environment' || item.severity === 'critical') c.diagnostics.unshift(item);
      else c.diagnostics.push(item);
      c.diagnostics.length = Math.min(256, c.diagnostics.length);
    };
    if (c.monkey) {
      try {
        if (c.monkey.ignoreTestIds?.length) await installMonkeyTargetGuard(context, c.monkey.ignoreTestIds);
        await installMonkeyHttp(
          context,
          c.monkey,
          () => c,
          (entry, page) => save(c, entry, [...c.pages].find(([, value]) => value === page)?.[0]),
          record,
        );
        await c.sockets.installIsolated(
          context,
          () => c.pages.keys().next().value,
          c.id,
          generation,
          () => record({ kind: 'MISSING_WS_MOCK', severity: 'environment' }),
          (code) =>
            record({
              kind: 'WEB_WS_ABNORMAL_CLOSE',
              severity: 'warning',
              fingerprint: 'ws-close:' + code,
              summary: 'WebSocket close ' + code,
            }),
        );
      } catch (error) {
        contexts.delete(c.id);
        await context.close();
        throw error;
      }
    }
    // Register before any page can navigate, including popups.
    context.on('page', (page) => {
      const id = randomUUID();
      c.pages.set(id, page);
      const counts: Record<string, number> = {};
      consoleCounts.set(page, counts);
      page.on('console', (message) => {
        const level = ['warning', 'error', 'info', 'debug', 'log'].includes(message.type())
          ? message.type()
          : 'other';
        counts[level] = (counts[level] ?? 0) + 1;
        if (
          c.monkey &&
          level === 'error' &&
          !/^Failed to load resource: the server responded with a status of/.test(message.text())
        )
          record({
            kind: 'WEB_CONSOLE_ERROR',
            severity: 'warning',
            fingerprint: diagnosticHash(message.text()),
          });
      });
      runtimeErrors.set(page, 0);
      page.on('pageerror', (error) => {
        runtimeErrors.set(page, (runtimeErrors.get(page) ?? 0) + 1);
        const frames = error.stack
          ?.split('\n')
          .slice(1, 16)
          .flatMap((line) => {
            const frame = /^\s*at\s+([\w.$<>-]{1,100})\s+\(/.exec(line);
            return frame ? [frame[1]] : [];
          })
          .slice(0, 4);
        record({
          kind: 'WEB_PAGE_ERROR',
          severity: 'error',
          fingerprint: diagnosticHash(error.stack ?? error.message),
          summary:
            /^(?:Error|TypeError|RangeError|ReferenceError|SyntaxError|URIError|AggregateError|DOMException)$/.test(
              error.name,
            )
              ? error.name
              : undefined,
          frames: frames?.length ? frames : undefined,
        });
      });
      if (c.monkey) {
        page.on('crash', () => record({ kind: 'WEB_PAGE_CRASH', severity: 'critical' }));
        page.on('requestfailed', (request) =>
          record({
            kind: 'WEB_REQUEST_FAILED',
            severity: 'warning',
            fingerprint: diagnosticHash(request.failure()?.errorText ?? ''),
          }),
        );
      }
      const ready = c.monkey
        ? Promise.resolve()
        : Promise.all([
            c.sockets.install(page, id, c.id, generation),
            installHttp(
              context,
              page,
              () => ({
                capture: c.capture,
                mock: c.mock,
                rules: c.rules,
                states: c.states,
                dynamic: c.dynamic,
              }),
              (value) => save(c, value, id),
            ),
          ]).then(() => {});
      c.ready.set(page, ready);
      ready.catch(() => {
        void page.close().catch(() => {});
      });
      page.on('close', () => {
        c.pages.delete(id);
        c.ready.delete(page);
        send({ event: 'pages', runtimeId: c.id, state: state(c) });
      });
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) send({ event: 'pages', runtimeId: c.id, state: state(c) });
      });
      send({ event: 'pages', runtimeId: c.id, state: state(c) });
    });
    if (signal.aborted) {
      await context.close();
      contexts.delete(c.id);
      signal.throwIfAborted();
    }
    return state(c);
  }
  const target = args.target;
  if (target?.generation !== generation)
    throw new BrowserError('TARGET_STALE', 'Browser generation expired.');
  const c = contexts.get(target.runtimeId);
  if (!c) throw new BrowserError('TARGET_DISCONNECTED', 'Browser Context is closed.');
  if (method === 'close') {
    const scope = scopes.get(c.context);
    try {
      if (scope) previousStorage = { scope, state: await c.context.storageState({ indexedDB: true }) };
    } finally {
      await c.context.close();
    }
    contexts.delete(c.id);
    return { closed: true };
  }
  if (method === 'configure') {
    const rules = validateRuleDocument({ version: 1, rules: args.rules }).rules;
    if (rules.some((rule) => rule.breakpoint))
      throw new BrowserError(
        'TARGET_UNSUPPORTED',
        'Browser direct interception does not support interactive breakpoints.',
      );
    const wsRules = validateWsRuleDocument({ version: 1, rules: args.wsRules ?? [] }).rules;
    c.dynamic.configure(rules);
    c.rules = rules;
    c.capture = args.capture;
    c.mock = args.mock;
    c.sockets.rules = wsRules;
    c.sockets.capture = !!args.wsCapture;
    c.sockets.mock = !!args.wsCapture && !!args.wsMock;
    const live = new Set(rules.flatMap((rule) => (rule.scenario ? [rule.scenario.id] : [])));
    for (const id of c.states.keys()) if (!live.has(id)) c.states.delete(id);
    return { capture: c.capture, mock: c.mock };
  }
  if (method === 'monkey.diagnostics') return c.diagnostics.splice(0);
  if (method === 'monkey.isolation') return c.isolationFailure;
  if (method === 'ws.connections') {
    const rows = c.sockets.list();
    const offset = args.query?.offset ?? 0;
    return rows.slice(offset, args.query?.limit === undefined ? undefined : offset + args.query.limit);
  }
  if (method === 'ws.messages') return c.sockets.history(args.query);
  if (method === 'ws.clear') return c.sockets.clearHistory();
  if (method === 'ws.message') return c.sockets.get(args.id);
  if (method === 'ws.send' || method === 'ws.inject')
    return c.sockets.deliver(args.connectionId, args.text, method === 'ws.send' ? 'outbound' : 'inbound');
  if (method === 'history.clear') {
    const cleared = c.history.length;
    c.history = [];
    c.historyBytes = 0;
    return { ok: true, cleared };
  }
  if (method === 'history.list') {
    const q = args.query as HistoryQuery;
    const rows = c.history.filter(
      (row) =>
        (!q.method || row.method === q.method) &&
        (!q.host || row.host === q.host) &&
        (!q.path || row.path === q.path) &&
        (q.mocked === undefined || row.mocked === q.mocked) &&
        (!q.ruleId || row.requestRuleId === q.ruleId || row.responseRuleId === q.ruleId) &&
        (!q.from || row.startedAt >= q.from) &&
        (!q.to || row.startedAt <= q.to) &&
        (!q.status || row.response?.status === q.status) &&
        (!q.search || JSON.stringify(row).includes(q.search)),
    );
    return {
      items: rows.slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 30)).map((row) => {
        const {
          originalRequest,
          automaticRequest,
          request,
          originalResponse,
          automaticResponse,
          response,
          ...summary
        } = row;
        return { ...summary, status: response?.status };
      }),
      total: rows.length,
    };
  }
  if (method === 'history.get') {
    const value = c.history.find((row) => row.id === args.id);
    if (!value) throw new BrowserError('NOT_FOUND', 'Request does not belong to this runtime.');
    return value;
  }
  if (method === 'open') {
    const page = await c.context.newPage();
    await c.ready.get(page);
    const pageId = [...c.pages].find(([, value]) => value === page)![0];
    if (args.url) await page.goto(browserUrl(args.url), { waitUntil: 'domcontentloaded', timeout: 30000 });
    signal.throwIfAborted();
    return { pageId, ...state(c) };
  }
  const page = c.pages.get(target.pageId);
  if (method === 'monkey.inspect') {
    if (!c.monkey) throw new BrowserError('ISOLATION_REQUIRED', 'Monkey diagnostics require isolation.');
    const candidates = [...c.pages.values()].filter(
      (value) => !value.isClosed() && value.url().startsWith(new URL(c.monkey!.entry).origin + '/'),
    );
    const active = candidates.at(-1) ?? (page && !page.isClosed() ? page : undefined);
    if (!active) throw new BrowserError('PAGE_STALE', 'No remaining page in the isolated Context.');
    const activeId = [...c.pages].find(([, value]) => value === active)![0];
    const structure = await visualWebState(active);
    const discovery = await monkeyWebElements(
      active,
      new URL(c.monkey.entry).origin,
      signal,
      args.roles,
      args.ignoreTestIds,
    );
    const { hasHistory, ...observed } = structure;
    const canGoBack = hasHistory && !!(await monkeyHistory(active, c.monkey)).previous;
    return {
      ...observed,
      ...discovery,
      canGoBack,
      pageId: activeId,
      ...(c.monkey.rotateViewport ? { viewport: active.viewportSize() ?? undefined } : {}),
    };
  }
  if (!page || page.isClosed())
    throw new BrowserError('PAGE_STALE', 'Page is closed or does not belong to the selected Context.');
  if (method === 'monkey.heap') {
    if (!c.monkey) throw new BrowserError('ISOLATION_REQUIRED', 'Monkey heap sampling requires isolation.');
    signal.throwIfAborted();
    return (await (await monkeySession(page)).send('Runtime.getHeapUsage')).usedSize;
  }
  if (method === 'runtime.errors') {
    // An aborted startup request can reject a Promise after the last UI check.
    // Choose its actual isolation failure atomically, not the secondary JS exception.
    if (c.isolationFailure)
      throw new BrowserError(c.isolationFailure.kind, 'Web Monkey 发现未隔离的请求或导航。');
    return runtimeErrors.get(page) ?? 0;
  }
  if (method === 'runtime.visual') {
    const { blank, loading } = await visualWebState(page);
    return { blank, loading };
  }
  if (method === 'console.summary') return consoleCounts.get(page) ?? {};
  if (method === 'ui') {
    if (c.isolationFailure && args.tool !== 'take_screenshot')
      return { ok: false, code: c.isolationFailure.kind, dispatched: false };
    if (args.tool === 'cycle_page_visibility') {
      if (!c.monkey?.cycleVisibility)
        throw new BrowserError('ISOLATION_REQUIRED', 'Page visibility switching is not enabled.');
      if ((await page.evaluate(() => document.visibilityState)) !== 'visible')
        return { ok: false, code: 'NOT_ACTIONABLE', dispatched: false };
      signal.throwIfAborted();
      let blank: Page | undefined;
      try {
        // A tab in the same isolated browser, with no document fetched from a server.
        blank = await c.context.newPage();
        await blank.bringToFront();
        await page.waitForFunction(() => document.visibilityState === 'hidden', undefined, {
          timeout: 2500,
          polling: 100,
        });
        signal.throwIfAborted();
        if (c.isolationFailure || page.isClosed()) throw new Error('Page ownership lost');
        await page.bringToFront();
        await page.waitForFunction(() => document.visibilityState === 'visible', undefined, {
          timeout: 2500,
          polling: 100,
        });
        await blank.close();
        signal.throwIfAborted();
        if (c.isolationFailure) throw new Error('Isolation lost');
        return { ok: true, backend: 'web', inputMethod: 'browser-tab-switch', dispatched: true };
      } catch {
        await blank?.close().catch(() => {});
        return { ok: false, code: 'VISIBILITY_UNCONFIRMED', dispatched: true, uncertain: true };
      }
    }
    if (args.tool === 'rotate_viewport') {
      if (!c.monkey?.rotateViewport)
        throw new BrowserError('ISOLATION_REQUIRED', 'Viewport switching is not enabled.');
      const current = page.viewportSize();
      if (
        !current ||
        current.width === current.height ||
        current.width !== args.args.viewport?.width ||
        current.height !== args.args.viewport?.height
      )
        return { ok: false, code: 'STALE_REFERENCE' };
      signal.throwIfAborted();
      await page.setViewportSize({ width: current.height, height: current.width });
      const actual = page.viewportSize();
      if (actual?.width !== current.height || actual.height !== current.width)
        return { ok: false, code: 'VIEWPORT_UNCONFIRMED', uncertain: true };
      signal.throwIfAborted();
      return { ok: true, backend: 'web', inputMethod: 'browser-viewport' };
    }
    if (args.tool !== 'back') return executeWebUi(page, args.tool, args.args, signal);
    if (!c.monkey) throw new BrowserError('ISOLATION_REQUIRED', 'Monkey back requires isolation.');
    const { previous } = await monkeyHistory(page, c.monkey);
    if (!previous) throw new BrowserError('HISTORY_BOUNDARY', 'No eligible previous page.');
    signal.throwIfAborted();
    await page.goBack({ waitUntil: 'domcontentloaded', timeout: args.args.timeoutMs });
    const { history } = await monkeyHistory(page, c.monkey);
    if (history.entries[history.currentIndex]?.id !== previous.id)
      return { ok: false, code: 'BACK_UNCONFIRMED', uncertain: true };
    signal.throwIfAborted();
    return { ok: true, backend: 'web', inputMethod: 'browser-history' };
  }
  if (method === 'navigate')
    await page.goto(browserUrl(args.url), { waitUntil: 'domcontentloaded', timeout: 30000 });
  else if (method === 'reload') await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
  else if (method === 'page.close') await page.close();
  else throw new BrowserError('UNKNOWN_TOOL', 'Unknown browser operation.');
  signal.throwIfAborted();
  return state(c);
}
process.on('message', async (value: any) => {
  if (closing) return;
  const supplied = Buffer.from(typeof value?.token === 'string' ? value.token : '');
  const expected = Buffer.from(token);
  if (
    supplied.length !== expected.length ||
    !timingSafeEqual(supplied, expected) ||
    value.generation !== generation
  )
    return;
  if (value.cancel) {
    pending.get(value.cancel)?.abort();
    return;
  }
  if (typeof value.id !== 'string' || typeof value.method !== 'string') return;
  const controller = new AbortController();
  pending.set(value.id, controller);
  try {
    const result = await dispatch(value.method, value.args, controller.signal);
    send({ id: value.id, result });
  } catch (error) {
    send({
      id: value.id,
      error: {
        code:
          (error as BrowserError).code ??
          (controller.signal.aborted ? 'CANCELLED' : 'BROWSER_OPERATION_FAILED'),
        message: (error as Error).message,
        uncertain:
          controller.signal.aborted ||
          (!(error instanceof BrowserError) && ['open', 'navigate', 'reload', 'ui'].includes(value.method)),
      },
    });
  } finally {
    pending.delete(value.id);
  }
});
async function shutdown(code = 0) {
  if (closing) return;
  closing = true;
  for (const controller of pending.values()) controller.abort();
  // A dead parent can no longer enforce its five-second Worker deadline.
  const force = setTimeout(() => {
    try {
      if (process.platform === 'win32' && ownedPid) process.kill(ownedPid, 'SIGKILL');
      reapChild();
    } finally {
      process.exit(1);
    }
  }, 4500);
  try {
    await launching?.catch(() => {});
    await releaseBrowser();
    // Normal disposal is owned by the parent. If its IPC vanished, remove only
    // the per-Worker scratch directory allocated by BrowserWorkerClient.
    const scratch = tmpdir();
    if (
      !process.connected &&
      /^pilot-browser-owned-[a-zA-Z0-9]{6}$/.test(basename(scratch)) &&
      process.env.XDG_CONFIG_HOME === join(scratch, 'config')
    )
      await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    code = 1;
  }
  clearTimeout(force);
  process.exit(code);
}
process.on('disconnect', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
send({ event: 'ready' });
