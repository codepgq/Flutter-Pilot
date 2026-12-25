#!/usr/bin/env node
// Test-only Flutter CLI shim. Alter only the disposable runner's VM socket,
// leaving the dedicated app and Flutter CLI's own debugger connection alive.
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const root = dirname(fileURLToPath(import.meta.url));
const child = spawn('flutter', args, {
  stdio: ['inherit', args.includes('--machine') ? 'pipe' : 'inherit', 'inherit'],
});
child.on('error', () => process.exit(1));
let server;
let timer;
let dropped = false;
const sockets = new Set();
const close = () => {
  clearInterval(timer);
  for (const socket of sockets) socket.destroy();
  server?.close();
};
function drop() {
  if (dropped || !sockets.size || !existsSync(join(root, 'disconnect-vm'))) return;
  dropped = true;
  const count = sockets.size;
  for (const socket of sockets) socket.destroy();
  writeFileSync(join(root, 'vm-disconnected.json'), JSON.stringify({ activeSocketEnds: count }), {
    flag: 'wx',
    mode: 0o600,
  });
}
if (child.stdout) {
  const output = createInterface({ input: child.stdout });
  try {
    for await (const line of output) {
      let batch;
      try {
        batch = JSON.parse(line);
      } catch {}
      if (!Array.isArray(batch)) {
        process.stdout.write(line + '\n');
        continue;
      }
      for (const message of batch) {
        if (message?.event !== 'app.debugPort' || server) continue;
        const source = new URL(message.params.wsUri);
        if (source.protocol !== 'ws:' || !['127.0.0.1', 'localhost'].includes(source.hostname)) {
          throw new Error('Expected local disposable Flutter VM');
        }
        server = createServer((incoming) => {
          if (dropped) return incoming.destroy();
          const upstream = connect(Number(source.port), source.hostname);
          for (const [socket, peer] of [
            [incoming, upstream],
            [upstream, incoming],
          ]) {
            sockets.add(socket);
            socket.on('error', () => socket.destroy());
            socket.once('close', () => {
              sockets.delete(socket);
              peer.destroy();
            });
            socket.pipe(peer);
          }
        });
        await new Promise((resolve, reject) => {
          server.once('error', reject);
          server.listen(0, '127.0.0.1', resolve);
        });
        const proxy = new URL(source.href);
        proxy.hostname = '127.0.0.1';
        proxy.port = String(server.address().port);
        message.params.wsUri = proxy.href;
        timer = setInterval(drop, 50).unref();
      }
      process.stdout.write(JSON.stringify(batch) + '\n');
    }
  } catch {
    // Never print the source URL; its path can contain debugger credentials.
    child.kill('SIGTERM');
    close();
    process.exit(1);
  }
}
if (child.exitCode === null && child.signalCode === null)
  await new Promise((resolve) => child.once('exit', resolve));
close();
process.exitCode = child.exitCode ?? 1;
