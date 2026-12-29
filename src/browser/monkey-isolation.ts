import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { BrowserContext } from 'playwright';
import { BrowserError } from './protocol';
import { getMonkeyLoopback } from './monkey-loopback';
import { bodySnapshot, patchResponse, selectHttp } from './http';
import type { HistoryEntry, Rule } from '../model';
import type { Diagnostic } from '../testing/monkey/model';

export interface MonkeyBrowserPolicy {
  entry: string;
  assets: string[];
  ignoreTestIds?: string[];
  mockDelayMs?: number;
  locale?: string;
  rotateViewport?: boolean;
  cycleVisibility?: boolean;
}
// Node fulfills static assets itself, outside Chromium's deny proxy. Recheck
// the launch boundary in the Worker before accepting any asset requests.
export function assertMonkeyOrigin(policy: MonkeyBrowserPolicy) {
  const entry = new URL(policy.entry);
  if (
    !['http:', 'https:'].includes(entry.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(entry.hostname) ||
    entry.username ||
    entry.password ||
    entry.search ||
    entry.hash ||
    !Array.isArray(policy.assets) ||
    !policy.assets.includes(entry.pathname)
  )
    throw new BrowserError('ISOLATION_REQUIRED', 'Expected an explicitly registered local static entry.');
  return entry.origin;
}
export const diagnosticHash = (text: string) =>
  createHash('sha256')
    .update(
      text
        .slice(0, 4096)
        .replace(/(?:https?|wss?):\/\/[^\s)]+/gi, '<url>')
        .replace(/\b\d+\b/g, '#'),
    )
    .digest('hex')
    .slice(0, 24);

export async function denyBrowserNetwork() {
  const server = createServer((socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Browser deny proxy is unavailable.');
  return { url: 'http://127.0.0.1:' + address.port, close: () => server.close() };
}

export async function installMonkeyHttp(
  context: BrowserContext,
  policy: MonkeyBrowserPolicy,
  config: () => { rules: Rule[]; states: Map<string, string>; mock: boolean },
  save: (entry: HistoryEntry, page?: import('playwright').Page) => void,
  observe: (diagnostic: Diagnostic) => void,
) {
  const origin = assertMonkeyOrigin(policy);
  const assets = new Set(policy.assets);
  const bodies = new Map<string, { contentType: string; body: Buffer }>();
  const navigations = new WeakMap<import('playwright').Page, { at: number; route: string }[]>();
  let assetBytes = 0;
  await context.route('**/*', async (route, request) => {
    const blocked = async (kind: string) => {
      observe({ kind, severity: 'environment' });
      await route.abort('blockedbyclient').catch(() => {});
    };
    try {
      const startedAt = performance.timeOrigin + performance.now();
      const url = new URL(request.url());
      const method = request.method();
      if (request.isNavigationRequest() && url.origin !== origin) return blocked('EXTERNAL_NAVIGATION');
      if (request.isNavigationRequest()) {
        try {
          const frame = request.frame();
          const page = frame.page();
          if (frame === page.mainFrame()) {
            const key = diagnosticHash(url.pathname);
            const trail = (navigations.get(page) ?? [])
              .filter((item) => startedAt - item.at < 5000)
              .slice(-11);
            trail.push({ at: startedAt, route: key });
            navigations.set(page, trail);
            if (
              trail.length === 12 &&
              [1, 2, 3].some((period) =>
                trail.every((item, index) => item.route === trail[index % period].route),
              )
            )
              observe({ kind: 'SUSPECTED_NAVIGATION_LOOP', severity: 'warning', fingerprint: key });
          }
        } catch {
          // The first request from a popup can precede its frame; isolation does not depend on the frame.
        }
      }
      if (
        url.origin === origin &&
        assets.has(url.pathname) &&
        !url.search &&
        ['GET', 'HEAD'].includes(method) &&
        (request.isNavigationRequest() ||
          ['script', 'stylesheet', 'image', 'font', 'manifest', 'media'].includes(request.resourceType()))
      ) {
        let asset = bodies.get(url.pathname);
        if (!asset) {
          const response = await getMonkeyLoopback(origin + url.pathname, AbortSignal.timeout(5000));
          const status = response.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            response.destroy();
            return blocked(
              status >= 300 && status < 400 ? 'WEB_REDIRECT_UNSUPPORTED' : 'WEB_ASSET_UNAVAILABLE',
            );
          }
          const encoding = response.headers['content-encoding']?.trim().toLowerCase();
          const decode =
            encoding === 'gzip' || encoding === 'x-gzip'
              ? createGunzip()
              : encoding === 'br'
                ? createBrotliDecompress()
                : encoding === 'deflate'
                  ? createInflate()
                  : undefined;
          if (encoding && encoding !== 'identity' && !decode) {
            response.destroy();
            return blocked('WEB_ASSET_UNAVAILABLE');
          }
          if (decode) response.once('error', (error) => decode.destroy(error));
          const parts: Buffer[] = [];
          let bytes = 0;
          try {
            for await (const part of (decode ? response.pipe(decode) : response) as AsyncIterable<Buffer>) {
              bytes += part.length;
              if (bytes + assetBytes > 64 * 1024 * 1024) return blocked('WEB_ASSET_LIMIT');
              parts.push(part);
            }
          } finally {
            response.destroy();
          }
          if (bytes + assetBytes > 64 * 1024 * 1024) return blocked('WEB_ASSET_LIMIT');
          if (bytes + assetBytes > 64 * 1024 * 1024) return blocked('WEB_ASSET_LIMIT');
          assetBytes += bytes;
          bodies.set(
            url.pathname,
            (asset = {
              contentType: response.headers['content-type'] ?? 'application/octet-stream',
              body: Buffer.concat(parts),
            }),
          );
        }
        return await route.fulfill({
          status: 200,
          contentType: asset.contentType,
          body: method === 'HEAD' ? Buffer.alloc(0) : asset.body,
        });
      }
      if (!['http:', 'https:'].includes(url.protocol)) return blocked('EXTERNAL_NAVIGATION');
      const { rules, states, mock } = config();
      const original = {
        ...bodySnapshot(Object.entries(request.headers()), request.postDataBuffer() ?? Buffer.alloc(0)),
        url: url.href,
        method,
      };
      const rule = mock ? selectHttp(rules, original, 'request', states) : undefined;
      if (!rule?.mock) return blocked('MISSING_MOCK');
      if (rule.mock.status < 200 || (rule.mock.status >= 300 && rule.mock.status < 400))
        return blocked('WEB_REDIRECT_UNSUPPORTED');
      const response = patchResponse(
        {
          ...bodySnapshot(Object.entries(rule.mock.headers), Buffer.from(rule.mock.body)),
          status: rule.mock.status,
        },
        selectHttp(rules, original, 'response', states),
      );
      if (response.status < 200 || (response.status >= 300 && response.status < 400))
        return blocked('WEB_REDIRECT_UNSUPPORTED');
      if (rule.scenario?.next) states.set(rule.scenario.id, rule.scenario.next);
      const headers = Object.fromEntries(
        response.headers.filter(
          ([name]) =>
            !['content-length', 'content-encoding', 'transfer-encoding', 'location', 'refresh'].includes(
              name.toLowerCase(),
            ),
        ),
      );
      if (policy.mockDelayMs) await delay(policy.mockDelayMs, undefined, { ref: false });
      await route.fulfill({
        status: response.status,
        headers,
        body:
          method === 'HEAD' || response.status === 204
            ? undefined
            : Buffer.from(response.body, response.bodyEncoding === 'base64' ? 'base64' : 'utf8'),
      });
      let page;
      try {
        page = request.frame().page();
      } catch {}
      save(
        {
          id: randomUUID(),
          startedAt,
          method,
          url: url.href,
          host: url.hostname,
          path: url.pathname,
          originalRequest: original,
          request: original,
          response,
          requestRuleId: rule.id,
          mocked: true,
          duration: 0,
          targetUrl: url.href,
          note: '',
          tags: [],
        },
        page,
      );
    } catch {
      await blocked('WEB_INTERCEPTION_FAILED');
    }
  });
}
