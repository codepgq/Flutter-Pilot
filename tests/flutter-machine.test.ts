import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { FlutterMachine } from '../src/testing/flutter-machine';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
afterEach(() => vi.resetAllMocks());

function fixture() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stderr: new PassThrough(),
    stdout: new PassThrough(),
  });
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
  const machine = new FlutterMachine('.', 'flutter');
  const signal = AbortSignal.timeout(2000);
  const send = (...events: string[]) =>
    child.stdout.write(
      JSON.stringify(
        events.map((event) => ({ event, params: { appId: 'test', wsUri: 'ws://localhost:1234/ws' } })),
      ) + '\n',
    );
  return { child, machine, send, signal };
}

it('does not launch Flutter when the batch was already cancelled', async () => {
  const { machine } = fixture();
  await expect(machine.start('main.dart', 'device', AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(spawn).not.toHaveBeenCalled();
});

it('does not return a stale endpoint when Flutter exits in the readiness interval', async () => {
  const { machine, child, send, signal } = fixture();
  const ready = machine.start('main.dart', 'device', signal);
  send('app.start', 'app.debugPort', 'app.started');
  child.emit('close');
  await expect(ready).rejects.toMatchObject({ code: 'FLUTTER_EXITED' });
  await expect(machine.stop()).rejects.toMatchObject({ code: 'APP_STOP_UNCONFIRMED', uncertain: true });
});

it('reports app.stop during startup without waiting for a timeout or process exit', async () => {
  const { machine, child, send, signal } = fixture();
  const ready = machine.start('main.dart', 'device', signal);
  send('app.start', 'app.stop');
  await expect(ready).rejects.toMatchObject({ code: 'FLUTTER_EXITED' });
  child.emit('close');
  await machine.stop();
});

it('accepts a late debug port and preserves cancellation while restarting', async () => {
  const { machine, child, send, signal } = fixture();
  const ready = machine.start('main.dart', 'device', signal);
  send('app.start', 'app.started', 'app.debugPort');
  await expect(ready).resolves.toBe('ws://localhost:1234/ws');
  const cancel = new AbortController();
  const restart = machine.restart(true, cancel.signal);
  cancel.abort(false);
  await expect(restart).rejects.toBe(false);
  send('app.stop');
  const stop = machine.stop();
  expect(child.stdin.writableEnded).toBe(true);
  child.emit('close');
  await stop;
});

it('keeps processing the event batch after an invalid debug port', async () => {
  const { machine, child, send, signal } = fixture();
  const ready = machine.start('main.dart', 'device', signal);
  send('app.start', 'app.debugPort', 'app.started');
  child.stdout.write(
    JSON.stringify([
      { event: 'app.debugPort', params: { appId: 'test', wsUri: 'invalid' } },
      { event: 'app.stop', params: { appId: 'test' } },
    ]) + '\n',
  );
  await expect(ready).rejects.toMatchObject({ code: 'FLUTTER_EXITED' });
  child.emit('close');
  await machine.stop();
});

it('handles Flutter output errors without losing the unconfirmed stop status', async () => {
  const { machine, child, send, signal } = fixture();
  const ready = machine.start('main.dart', 'device', signal);
  send('app.start', 'app.debugPort', 'app.started');
  await ready;
  const restart = machine.restart(true, signal);
  const result = expect(restart).rejects.toMatchObject({ code: 'MACHINE_FAILED', uncertain: true });
  child.stderr.emit('error', new Error('broken diagnostics'));
  child.stdout.emit('error', new Error('broken protocol'));
  await result;
  await expect(machine.restart(false, signal)).rejects.toMatchObject({
    code: 'MACHINE_FAILED',
    uncertain: true,
  });
  child.emit('close');
  await expect(machine.stop()).rejects.toMatchObject({ code: 'APP_STOP_UNCONFIRMED', uncertain: true });
});

it('keeps the Flutter restart reason when the tool rejects hot restart', async () => {
  const { machine, child, send, signal } = fixture();
  const ready = machine.start('main.dart', 'device', signal);
  send('app.start', 'app.debugPort', 'app.started');
  await ready;
  const restart = machine.restart(true, signal);
  const written = child.stdin.read()?.toString() ?? '';
  const id = JSON.parse(written)[0].id;
  child.stdout.write(JSON.stringify([{ id, result: { code: 1, message: 'setupHotRestart failed' } }]) + '\n');
  await expect(restart).rejects.toMatchObject({
    code: 'MACHINE_RESTART_FAILED',
    message: 'Flutter 工具未确认热更新成功：setupHotRestart failed',
  });
  send('app.stop');
  const stop = machine.stop();
  child.emit('close');
  await stop;
});

it('stops waiting for restart on app.stop and does not dispatch another restart', async () => {
  const { machine, child, send, signal } = fixture();
  const ready = machine.start('main.dart', 'device', signal);
  send('app.start', 'app.debugPort', 'app.started');
  await ready;
  const restart = machine.restart(true, signal);
  send('app.stop');
  await expect(restart).rejects.toMatchObject({ code: 'MACHINE_FAILED', uncertain: true });
  const written = child.stdin.readableLength;
  await expect(machine.restart(true, signal)).rejects.toMatchObject({ code: 'FLUTTER_EXITED' });
  expect(child.stdin.readableLength).toBe(written);
  child.emit('close');
  await machine.stop();
});

it('accepts a confirmed app.stop before the command reply arrives', async () => {
  const { machine, child, send, signal } = fixture();
  const ready = machine.start('main.dart', 'device', signal);
  send('app.start', 'app.debugPort', 'app.started');
  await ready;
  const stop = machine.stop();
  send('app.stop');
  await new Promise<void>((resolve) => child.stdin.once('finish', resolve));
  child.emit('close');
  await stop;
});
