import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { TestError } from './model';

export class FlutterMachine {
  private child?: ChildProcessWithoutNullStreams;
  private closed?: Promise<void>;
  private appId?: string;
  private endpoint?: string;
  private started = false;
  private exited = false;
  private stopped = false;
  private nextId = 0;
  private pending = new Map<number, (message?: { result?: unknown; error?: unknown }) => void>();

  constructor(
    private readonly cwd: string,
    private readonly flutter: string,
  ) {}

  async start(
    entry: string,
    device: string,
    signal: AbortSignal,
    launch: { flavor?: string; dartDefines?: Record<string, string> } = {},
  ) {
    if (this.child) throw new TestError('ALREADY_STARTED', '批次禁止再次冷启动 Flutter。');
    const child = (this.child = spawn(
      this.flutter,
      [
        'run',
        '--machine',
        '--debug',
        '--no-pub',
        '-d',
        device,
        '-t',
        entry,
        ...(launch.flavor ? ['--flavor', launch.flavor] : []),
        ...Object.entries(launch.dartDefines ?? {}).map(([key, value]) => `--dart-define=${key}=${value}`),
      ],
      {
        cwd: this.cwd,
        stdio: 'pipe',
      },
    ));
    child.stdin.on('error', () => {});
    child.stderr.resume(); // Diagnostics can contain VM credentials. Do not persist raw Flutter output.
    child.on('error', () => {
      this.exited = true;
    });
    this.closed = new Promise((resolve) =>
      child.once('close', () => {
        this.exited = true;
        for (const receive of this.pending.values()) receive();
        resolve();
      }),
    );
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (!line.startsWith('[') || line.length > 1024 * 1024) return;
      try {
        const records = JSON.parse(line);
        if (!Array.isArray(records)) return;
        for (const message of records) {
          if (!message || typeof message !== 'object') continue;
          const params = message.params;
          if (message.event === 'app.start' && typeof params?.appId === 'string') this.appId ??= params.appId;
          if (params && params.appId === this.appId && this.appId) {
            if (message.event === 'app.started') this.started = true;
            if (message.event === 'app.stop') {
              this.started = false;
              this.stopped = params.error === undefined;
            }
            if (message.event === 'app.debugPort' && typeof params.wsUri === 'string') {
              const url = new URL(params.wsUri);
              if (
                ['ws:', 'wss:'].includes(url.protocol) &&
                ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
              )
                this.endpoint = params.wsUri;
            }
          }
          if (typeof message.id === 'number') this.pending.get(message.id)?.(message);
        }
      } catch {
        /* Non-protocol build progress is not state. */
      }
    });
    while (!this.endpoint || !this.started) {
      if (this.exited) throw new TestError('FLUTTER_EXITED', 'Flutter 在 Debug App 就绪前退出。');
      await delay(50, undefined, { signal });
    }
    return this.endpoint;
  }

  private async command(method: 'app.restart' | 'app.stop', params: object, signal: AbortSignal) {
    const child = this.child;
    signal.throwIfAborted();
    if (!child || this.exited || !this.appId) throw new TestError('FLUTTER_EXITED', 'Flutter 会话不可用。');
    const id = ++this.nextId;
    return new Promise<unknown>((resolve, reject) => {
      const finish = (error?: unknown, result?: unknown) => {
        this.pending.delete(id);
        signal.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve(result);
      };
      const abort = () => finish(signal.reason);
      this.pending.set(id, (message) => {
        if (!message || message.error !== undefined)
          finish(new TestError('MACHINE_FAILED', `Flutter ${method} 未被确认。`));
        else finish(undefined, message.result);
      });
      signal.addEventListener('abort', abort, { once: true });
      child.stdin.write(
        `${JSON.stringify([{ id, method, params: { appId: this.appId, ...params } }])}\n`,
        (error) => {
          if (error) finish(new TestError('MACHINE_FAILED', `无法向 Flutter 派发 ${method}。`));
        },
      );
    });
  }

  async restart(fullRestart: boolean, signal: AbortSignal) {
    const result = await this.command('app.restart', { fullRestart, pause: false }, signal);
    if ((result as { code?: unknown })?.code !== 0)
      throw new TestError('MACHINE_RESTART_FAILED', 'Flutter 工具未确认热更新成功。');
  }

  async stop() {
    const child = this.child;
    if (!child || !this.closed) return;
    if (this.exited && this.appId && !this.stopped)
      throw new TestError(
        'APP_STOP_UNCONFIRMED',
        'Flutter 进程退出，未确认设备上的 App 已停止；请核对设备后解除保留的锁。',
        true,
      );
    if (!this.exited) {
      try {
        const result = await this.command('app.stop', {}, AbortSignal.timeout(15000));
        if (result === true) this.stopped = true;
        if (!this.stopped) throw new TestError('APP_STOP_UNCONFIRMED', 'Flutter 未确认 App 停止。');
      } catch {
        if (!this.stopped) {
          child.kill('SIGTERM');
          await Promise.race([
            this.closed,
            new Promise<void>((resolve) => {
              setTimeout(resolve, 3000).unref();
            }),
          ]);
          if (!this.exited) child.kill('SIGKILL');
          await this.closed;
          throw new TestError(
            'APP_STOP_UNCONFIRMED',
            '未确认设备上的 App 已停止；请核对设备后解除保留的锁。',
            true,
          );
        }
      }
      child.stdin.end();
    }
    await Promise.race([this.closed, delay(3000, undefined, { ref: false })]);
    if (!this.exited) {
      child.kill('SIGKILL');
      await this.closed;
    }
  }
}
