import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import type { Browser, BrowserType, ConnectOverCDPTransport } from 'playwright';

export async function launchVisibilityChromium(
  chromium: BrowserType,
  executable: string,
  proxy: string,
  owned: (pid: number) => void,
): Promise<{ browser: Browser; pid: number; stop: () => Promise<void> }> {
  // The parent removes this scratch tree and reaps the owned process group, even on Worker exit.
  const profile = await mkdtemp(join(tmpdir(), 'pilot-visibility-'));
  const start = () =>
    spawn(
      executable,
      [
        '--remote-debugging-pipe',
        `--user-data-dir=${profile}`,
        `--proxy-server=${proxy}`,
        '--proxy-bypass-list=<-loopback>',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--disable-quic',
        '--no-startup-window',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-default-apps',
        '--disable-extensions',
        '--disable-sync',
        '--disable-crash-reporter',
        '--disable-back-forward-cache',
        '--password-store=basic',
        '--use-mock-keychain',
      ],
      { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
    );
  let child: ReturnType<typeof start>;
  try {
    child = start();
  } catch (error) {
    await rm(profile, { recursive: true, force: true });
    throw error;
  }
  // CDP is only reachable on inherited private pipes, not on a TCP debugging port.
  const input = child.stdio[3];
  const output = child.stdio[4];
  const exited = new Promise<void>((resolve) => child.once('close', () => resolve()));
  let stopping: Promise<void> | undefined;
  const disconnect = () => {
    if (stopping) return stopping;
    stopping = exited.then(() => rm(profile, { recursive: true, force: true, maxRetries: 3 }));
    // A stream error can precede both connectOverCDP resolving and an explicit stop.
    // The parent also removes the scratch tree after the Worker exits.
    void stopping.catch(() => {});
    input?.destroy();
    output?.destroy();
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      child.kill();
      const force = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, 1500);
      void exited.then(() => clearTimeout(force));
    }
    transport.onclose?.('Owned Chromium pipe closed');
    return stopping;
  };
  const transport: ConnectOverCDPTransport = {
    send(message) {
      if (stopping || !(input instanceof Writable)) return;
      const command = message as { method?: string; params?: { enabled?: boolean } };
      // Playwright sets focus emulation on every managed Page. It also forces those
      // tabs to remain visible. Disable only that override; Chromium delivers the
      // real visibility state/events and the isolated Context stays unchanged.
      const wire =
        command.method === 'Emulation.setFocusEmulationEnabled'
          ? { ...message, params: { enabled: false } }
          : message;
      input.write(JSON.stringify(wire) + '\0');
    },
    close: disconnect,
  };
  child.on('error', disconnect);
  child.once('exit', disconnect);
  input?.on('error', disconnect);
  output?.on('error', disconnect);
  if (!child.pid || !(input instanceof Writable) || !(output instanceof Readable)) {
    await disconnect();
    throw new Error('Owned headed Chromium pipe unavailable.');
  }
  // Bound complete frames as well as partial ones. Scan each byte once and decode
  // only after the delimiter, since both JSON and UTF-8 can span pipe reads.
  const parts: Buffer[] = [];
  let bytes = 0;
  output.on('data', (chunk: Buffer) => {
    for (let start = 0; !stopping && start < chunk.length;) {
      const end = chunk.indexOf(0, start);
      const part = chunk.subarray(start, end < 0 ? chunk.length : end);
      bytes += part.length;
      if (bytes > 128 * 1024 * 1024) {
        void disconnect();
        return;
      }
      parts.push(part);
      if (end < 0) return;
      const frame = parts.length === 1 ? part : Buffer.concat(parts, bytes);
      bytes = parts.length = 0;
      try {
        transport.onmessage?.(JSON.parse(frame.toString('utf8')));
      } catch {
        void disconnect();
        return;
      }
      start = end + 1;
    }
  });
  output.once('end', disconnect);
  output.once('close', disconnect);
  input.once('close', disconnect);
  try {
    owned(child.pid);
    const browser = await chromium.connectOverCDP(transport, { noDefaults: true, timeout: 10000 });
    if (stopping || !browser.isConnected()) throw new Error('Owned Chromium disconnected during launch.');
    return { browser, pid: child.pid, stop: disconnect };
  } catch (error) {
    await disconnect();
    throw error;
  }
}
