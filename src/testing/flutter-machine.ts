import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { flutterProcessEnv } from '../flutter-env';
import { TestError } from './model';

export class FlutterMachine {
  private child?: ChildProcessWithoutNullStreams;
  private closed?: Promise<void>;
  private appId?: string;
  private endpoint?: string;
  private appState: 'starting' | 'started' | 'stopped' = 'starting';
  private protocolFailed = false;
  private exited = false;
  private stopped = false;
  private nextId = 0;
  private pending = new Map<number, (message?: { result?: unknown; error?: unknown }) => void>();

  constructor(
    private readonly cwd: string,
    private readonly flutter: string,
    private readonly observe?: (event: string, text: string) => void,
  ) {}

  async start(
    entry: string,
    device: string,
    signal: AbortSignal,
    launch: { flavor?: string; dartDefines?: Record<string, string> } = {},
  ) {
    if (this.child) throw new TestError('ALREADY_STARTED', '批次禁止再次冷启动 Flutter。');
    signal.throwIfAborted();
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
        env: flutterProcessEnv(),
      },
    ));
    child.stdin.on('error', () => {});
    child.stderr.on('error', () => {});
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
    const output = createInterface({ input: child.stdout });
    output.on('error', () => {
      // A broken output pipe leaves the device state unknown even if the child is still alive.
      this.protocolFailed = true;
      for (const receive of this.pending.values()) receive();
    });
    output.on('line', (line) => {
      if (!line.startsWith('[') || line.length > 1024 * 1024) return;
      try {
        const records = JSON.parse(line);
        if (!Array.isArray(records)) return;
        for (const message of records) {
          if (!message || typeof message !== 'object') continue;
          const params = message.params;
          if (message.event === 'app.start' && typeof params?.appId === 'string') this.appId ??= params.appId;
          if (params && params.appId === this.appId && this.appId) {
            if (message.event === 'app.started' && this.appState === 'starting') this.appState = 'started';
            if (message.event === 'app.log' && typeof params.log === 'string')
              this.observe?.(message.event, params.log);
            if (message.event === 'app.stop') {
              this.observe?.(message.event, typeof params.error === 'string' ? params.error : '');
              this.appState = 'stopped';
              this.stopped = params.error === undefined;
              // The app can stop before the CLI answers a pending restart or stop.
              for (const receive of this.pending.values()) receive();
            }
            if (message.event === 'app.debugPort' && typeof params.wsUri === 'string') {
              if (!URL.canParse(params.wsUri)) continue;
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
    for (;;) {
      signal.throwIfAborted();
      if (this.exited || this.appState === 'stopped')
        throw new TestError('FLUTTER_EXITED', 'Flutter 在 Debug App 就绪前退出。');
      if (this.protocolFailed)
        throw new TestError('MACHINE_FAILED', 'Flutter 输出流异常，无法确认启动状态。', true);
      if (this.endpoint && this.appState === 'started') return this.endpoint;
      await delay(50, undefined, { signal });
    }
  }

  private async command(method: 'app.restart' | 'app.stop', params: object, signal: AbortSignal) {
    const child = this.child;
    signal.throwIfAborted();
    if (!child || this.exited || !this.appId || this.appState === 'stopped')
      throw new TestError('FLUTTER_EXITED', 'Flutter 会话不可用。');
    if (this.protocolFailed)
      throw new TestError('MACHINE_FAILED', 'Flutter 输出流异常，无法确认操作。', true);
    const id = ++this.nextId;
    return new Promise<unknown>((resolve, reject) => {
      const finish = (error?: unknown, result?: unknown) => {
        this.pending.delete(id);
        signal.removeEventListener('abort', abort);
        if (error !== undefined) reject(error);
        else resolve(result);
      };
      const abort = () => finish(signal.reason);
      this.pending.set(id, (message) => {
        if (!message || message.error !== undefined)
          finish(new TestError('MACHINE_FAILED', `Flutter ${method} 未被确认。`, !message));
        else finish(undefined, message.result);
      });
      signal.addEventListener('abort', abort, { once: true });
      const failed = () => finish(new TestError('MACHINE_FAILED', `无法向 Flutter 派发 ${method}。`, true));
      try {
        child.stdin.write(
          `${JSON.stringify([{ id, method, params: { appId: this.appId, ...params } }])}\n`,
          (error) => {
            if (error) failed();
          },
        );
      } catch {
        failed();
      }
    });
  }

  async restart(fullRestart: boolean, signal: AbortSignal) {
    const result = (await this.command('app.restart', { fullRestart, pause: false }, signal)) as
      { code?: unknown; message?: unknown } | undefined;
    if (result?.code !== 0) {
      const detail =
        typeof result?.message === 'string' ? result.message.replace(/\s+/g, ' ').trim().slice(0, 180) : '';
      throw new TestError(
        'MACHINE_RESTART_FAILED',
        detail ? `Flutter 工具未确认热更新成功：${detail}` : 'Flutter 工具未确认热更新成功。',
      );
    }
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
    if (!this.exited && !this.stopped) {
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
    }
    if (!this.exited) child.stdin.end();
    await Promise.race([this.closed, delay(3000, undefined, { ref: false })]);
    if (!this.exited) {
      child.kill('SIGKILL');
      await this.closed;
    }
  }
}
