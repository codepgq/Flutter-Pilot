import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import type { BrowserType, ConnectOverCDPTransport } from 'playwright';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { assertMonkeyOrigin } from '../src/browser/monkey-isolation';
import { BrowserController } from '../src/browser/controller';
import { BrowserWorkerClient } from '../src/browser/client';
import { launchVisibilityChromium } from '../src/browser/visibility-chromium';

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'pilot-review-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

it('does not launch a Worker if disposal races the dependency status check', async () => {
  const controller = new BrowserController({
    project: { projectId: 'test', workspacePath: directory },
    storage: directory,
    rulesDirectory: directory,
    resources: directory,
    workerPath: 'unused',
  });
  const start = vi.spyOn(controller.worker, 'start');
  vi.spyOn(controller.dependencies, 'status').mockResolvedValue({
    prepared: true,
    executable: 'unused',
  } as any);
  const pending = controller.execute('create_browser_context', {});
  await Promise.all([
    controller.dispose(),
    expect(pending).rejects.toMatchObject({ code: 'WORKER_DISCONNECTED' }),
  ]);
  expect(start).not.toHaveBeenCalled();
});

it('stops a Worker even when stop races startup before fork', async () => {
  const client = new BrowserWorkerClient(join(directory, 'never-started.cjs'));
  const start = client.start(directory, 'unused');
  await Promise.all([expect(start).rejects.toMatchObject({ code: 'WORKER_STOPPING' }), client.stop()]);
  expect(client.running).toBe(false);
});

it('waits for owned scratch cleanup after an unsolicited Worker exit, then permits restart', async () => {
  const file = join(directory, 'fixture.cjs');
  await writeFile(
    file,
    `
    const token = process.env.FLUTTER_PILOT_BROWSER_TOKEN;
    const generation = +process.env.FLUTTER_PILOT_BROWSER_GENERATION;
    process.on('message', ({id, method}) => {
      if (method === 'quit') process.exit(1);
      process.send({token, generation, id, result: require('node:os').tmpdir()});
    });
    process.send({token, generation, event: 'ready'});
  `,
  );
  const client = new BrowserWorkerClient(file);
  try {
    await client.start(directory, 'unused');
    const scratch = await client.request<string>('scratch');
    expect(existsSync(scratch)).toBe(true);
    await expect(client.request('quit')).rejects.toMatchObject({
      code: 'WORKER_DISCONNECTED',
      uncertain: true,
    });
    await client.stop();
    expect(existsSync(scratch)).toBe(false);
    await client.start(directory, 'unused');
    expect(client.generation).toBe(2);
  } finally {
    await client.stop();
  }
});

it.skipIf(process.platform === 'win32')(
  'uses only inherited CDP pipes, preserves UTF-8 and cleans its Profile on disconnect',
  async () => {
    const file = join(directory, 'chromium');
    await writeFile(
      file,
      `#!/usr/bin/env node
    const { Socket } = require('node:net');
    const input = new Socket({fd: 3, readable: true, writable: false});
    const output = new Socket({fd: 4, readable: false, writable: true});
    input.once('data', data => {
      const frame = Buffer.from(JSON.stringify({args:process.argv.slice(2), received:JSON.parse(data.toString().split('\\0')[0]), text:'你好'}) + '\\0{}\\0');
      const split = frame.indexOf('你') + 1;
      output.write(frame.subarray(0, split), () => output.write(frame.subarray(split)));
    });
  `,
      { mode: 0o700 },
    );
    const closed = vi.fn();
    const frames: any[] = [];
    const chromium = {
      async connectOverCDP(pipe: ConnectOverCDPTransport) {
        await new Promise<void>((resolve, reject) => {
          pipe.onclose = () => {
            closed();
            reject(new Error('premature EOF'));
          };
          pipe.onmessage = (frame) => {
            if (frames.push(frame) === 2) resolve();
          };
          pipe.send({
            id: 5,
            sessionId: 'session',
            method: 'Emulation.setFocusEmulationEnabled',
            params: { enabled: true },
          });
        });
        return { isConnected: () => true };
      },
    } as unknown as BrowserType;
    const owned = vi.fn();
    const launch = await launchVisibilityChromium(chromium, file, 'http://127.0.0.1:1', owned);
    let profile: string;
    try {
      expect(owned).toHaveBeenCalledWith(launch.pid);
      const [{ args, received, text }] = frames;
      expect(text).toBe('你好');
      expect(received).toMatchObject({ id: 5, sessionId: 'session', params: { enabled: false } });
      expect(args).toContain('--remote-debugging-pipe');
      expect(args.join(' ')).not.toContain('--remote-debugging-port');
      expect(args).toContain('--proxy-server=http://127.0.0.1:1');
      profile = args.find((s: string) => s.startsWith('--user-data-dir=')).split('=')[1];
      expect(existsSync(profile)).toBe(true);
    } finally {
      await Promise.all([launch.stop(), launch.stop()]);
    }
    expect(closed).toHaveBeenCalledTimes(1);
    expect(existsSync(profile)).toBe(false);
    expect(() => process.kill(launch.pid, 0)).toThrow();
  },
);

it('rejects an unavailable Chromium without claiming a child', async () => {
  const owned = vi.fn();
  await expect(
    launchVisibilityChromium({} as BrowserType, join(directory, 'missing'), 'http://127.0.0.1:1', owned),
  ).rejects.toThrow();
  expect(owned).not.toHaveBeenCalled();
});

// Explicit opt-in: use a prepared local browser only, without installing or downloading anything.
const storage = process.env.PILOT_BROWSER_STORAGE;
const localBrowser = it.skipIf(!storage);
async function startLocal() {
  const root = resolve(storage!, 'browser-runtime');
  const { executable } = JSON.parse(await readFile(join(root, 'receipt.json'), 'utf8'));
  const file = join(directory, 'worker.cjs');
  await build({
    entryPoints: ['src/browser/worker.ts'],
    outfile: file,
    platform: 'node',
    bundle: true,
    format: 'cjs',
  });
  const client = new BrowserWorkerClient(file);
  await client.start(root, executable);
  return client;
}
const monkey = { entry: 'http://127.0.0.1:1/', assets: ['/'] };
it('requires a registered loopback asset origin even when called outside the runner', () => {
  expect(assertMonkeyOrigin(monkey)).toBe('http://127.0.0.1:1');
  expect(() => assertMonkeyOrigin({ ...monkey, assets: [] })).toThrow();
  expect(() => assertMonkeyOrigin({ ...monkey, entry: 'http://127.0.0.1:1/?query' })).toThrow();
  expect(() => assertMonkeyOrigin({ ...monkey, entry: 'file:///' })).toThrow();
});
localBrowser('pins mode before launch and never reuses a conflicting browser or storage', async () => {
  const client = await startLocal();
  try {
    await expect(
      client.request('create', { monkey: { ...monkey, cycleVisibility: true } }),
    ).rejects.toMatchObject({ code: 'VISIBILITY_UNAVAILABLE' });
    await expect(client.request('create', { monkey, storageScope: 'previous' })).rejects.toMatchObject({
      code: 'ISOLATION_REQUIRED',
    });
    const first = client.request('create', { monkey });
    const ordinary = client.request('create');
    const second = client.request('create', { monkey });
    const [a, , b] = await Promise.all([
      first,
      expect(ordinary).rejects.toMatchObject({ code: 'ISOLATION_REQUIRED' }),
      second,
    ]);
    expect(a.runtimeId).not.toBe(b.runtimeId);
    await expect(client.request('create', { headless: false, monkey })).rejects.toMatchObject({
      code: 'ISOLATION_REQUIRED',
    });
    expect((await client.request('status')).contexts).toHaveLength(2);
  } finally {
    await client.stop();
  }
});
localBrowser(
  'keeps ordinary browser contexts operational and reaps the browser after Worker loss',
  async () => {
    const client = await startLocal();
    try {
      const target = await client.request('create');
      const { pageId } = await client.request('open', { target });
      await expect(
        client.request('ui', { target: { ...target, pageId }, tool: 'get_ui_snapshot', args: {} }),
      ).resolves.toMatchObject({ ok: true, url: 'about:blank' });
      await expect(client.request('create', { monkey })).rejects.toMatchObject({
        code: 'ISOLATION_REQUIRED',
      });
      const { pid, browserPid } = await client.request('status');
      const stopped = once(client, 'disconnected');
      process.kill(pid, 'SIGKILL');
      await stopped;
      await vi.waitFor(() => expect(() => process.kill(browserPid, 0)).toThrow(), { timeout: 5000 });
    } finally {
      await client.stop();
    }
  },
);

it.skipIf(!storage || process.env.PILOT_REVIEW_HEADED !== '1')(
  'cycles real tab visibility in a private Chromium without leaking tabs or a child process',
  async () => {
    const client = await startLocal();
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip' });
      res.end(
        gzipSync(
          `<!doctype html><link rel="icon" href="data:,"><button data-testid="same">visible</button><button hidden data-testid="same">hidden</button><output id="seen"></output><div style="height:300vh"></div><div data-testid="cover" style="position:fixed;inset:10% 0 0;overflow:auto"><div style="height:200vh"></div></div><script>document.addEventListener('visibilitychange',()=>document.getElementById('seen').textContent+=document.visibilityState+';')</script>`,
        ),
      );
    });
    let browserPid: number;
    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No local fixture address');
      const entry = `http://127.0.0.1:${address.port}/`;
      const context = await client.request('create', {
        headless: false,
        monkey: { ...monkey, entry, cycleVisibility: true },
      });
      const { pageId } = await client.request('open', { target: context, url: entry });
      const target = { ...context, pageId };
      const inspected = await client.request('monkey.inspect', { target });
      expect(inspected.elements.find((row: any) => row.label === 'visible')).toMatchObject({
        selector: { ref: expect.any(String) },
      });
      expect(inspected.elements.some((row: any) => row.testId === 'same')).toBe(false);
      const root = inspected.elements.find((row: any) => row.type === 'html');
      await expect(
        client.request('ui', {
          target,
          tool: 'scroll',
          args: { selector: root.selector, direction: 'down', monkey: true },
        }),
      ).rejects.toMatchObject({ code: 'NOT_ACTIONABLE', uncertain: false });
      await expect(
        client.request('ui', { target, tool: 'cycle_page_visibility', args: {} }),
      ).resolves.toMatchObject({ ok: true, dispatched: true });
      const { nodes } = await client.request('ui', { target, tool: 'get_ui_snapshot', args: {} });
      expect(nodes.some((row: any) => row.text === 'hidden;visible;')).toBe(true);
      const status = await client.request('status');
      expect(status.contexts[0].pages).toHaveLength(1);
      browserPid = status.browserPid;
    } finally {
      await client.stop();
      server.closeAllConnections();
      server.close();
    }
    expect(() => process.kill(browserPid, 0)).toThrow();
  },
);
