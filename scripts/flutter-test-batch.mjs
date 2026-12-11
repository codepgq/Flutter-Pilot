import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, constants } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';

const suite = 'integration_test/long_lifecycle_session_test.dart';
const group = 'long-lifecycle trading session';
const logLimit = 200_000;
const lifecyclePrefix = 'EXIO_E2E_LIFECYCLE ';

function readLifecycle(message) {
  if (typeof message !== 'string' || !message.startsWith(lifecyclePrefix)) return;
  try {
    const { pid, binding, sequence, previousPageVisible, pageState } = JSON.parse(
      message.slice(lifecyclePrefix.length),
    );
    if (
      [pid, binding, sequence, pageState].every(Number.isSafeInteger) &&
      typeof previousPageVisible === 'boolean'
    )
      return { pid, binding, sequence, previousPageVisible, pageState };
  } catch {
    // Incomplete diagnostics cannot establish App or binding continuity.
  }
}

function readRunnerEvents(batch) {
  const tests = new Map();
  let done;
  let suiteFailure;
  return {
    get done() {
      return done;
    },
    get suiteFailure() {
      return suiteFailure;
    },
    read(line) {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return; // Flutter can write build progress alongside the Dart JSON reporter.
      }
      if (event?.type === 'done') {
        done = event.success;
        return;
      }
      if (event?.type === 'testStart') {
        const test = batch.cases.find(({ name }) => event.test?.name === `${group} ${name}`);
        if (test?.status === 'pending' && Number.isSafeInteger(event.test.id)) {
          test.status = 'running';
          test.runnerId = event.test.id;
          batch.phase = 'testing';
          tests.set(event.test.id, { test, started: event.time });
        }
        return;
      }
      const running = tests.get(event?.testID);
      if (!running && event?.type === 'error' && typeof event.error === 'string') {
        suiteFailure ||= event.error.slice(0, 4000);
      }
      if (!running || running.test.status !== 'running') return;
      const { test, started } = running;
      if (event.type === 'print') {
        const lifecycle = readLifecycle(event.message);
        if (lifecycle) test.lifecycle = lifecycle;
        if (typeof event.message === 'string') {
          const exception = /^The following (\w+) was thrown\b/.exec(event.message);
          if (exception) {
            running.exceptionType = exception[1];
            running.diagnostic = '';
            running.exceptionEnded = false;
          } else if (event.message.startsWith('When the exception') || event.message.startsWith('══')) {
            running.exceptionEnded = true;
          } else if (running.exceptionType && !running.exceptionEnded) {
            running.diagnostic = `${running.diagnostic}${event.message}\n`.slice(0, 4000);
          }
        }
      }
      if (event.type === 'error') {
        test.failure ||= (
          running.diagnostic?.trim() || String(event.error || 'Flutter Runner 报告测试错误。')
        ).slice(0, 4000);
      }
      if (event.type === 'testDone') {
        test.durationMs =
          Number.isFinite(started) && Number.isFinite(event.time) ? event.time - started : null;
        test.status = event.skipped
          ? 'skipped'
          : (running.exceptionType === 'TestFailure' && event.result === 'error'
              ? 'failed'
              : { success: 'passed', failure: 'failed', error: 'error' }[event.result]) || 'error';
        if (['failed', 'error'].includes(test.status)) test.failure ||= 'Flutter Runner 报告用例未通过。';
      }
    },
  };
}

export async function createFlutterBatch({
  workspace,
  flutterBin,
  device,
  cases,
  save,
  launch = spawn,
  openEnvironment,
}) {
  const cwd = join(workspace, 'apps', 'exio_app');
  if (!flutterBin || !device) return null;
  if (!isAbsolute(flutterBin)) throw new Error('Flutter SDK 命令需要绝对路径。');
  await Promise.all([access(flutterBin, constants.X_OK), access(join(cwd, suite), constants.R_OK)]);
  const args = [
    'test',
    '--no-pub',
    '--flavor',
    'dev',
    '--dart-define=EXIO_ENV=dev',
    '--reporter',
    'json',
    '-d',
    device,
    suite,
  ];
  let active;
  let child;
  let controller;
  let stopTimer;
  let last;
  const timeoutMs = 15 * 60 * 1000;

  function start() {
    if (active) throw new Error('已有 Flutter Integration Test 正在运行。');
    const batch = {
      id: randomUUID(),
      testId: 'Flutter Integration Test · 交易实验',
      source: 'flutter-runner',
      command: 'flutter test --reporter json',
      device,
      startedAt: new Date().toISOString(),
      phase: 'building',
      status: 'running',
      failure: null,
      exitCode: null,
      signal: null,
      stdout: '',
      stderr: '',
      cases: cases.map(({ name }) => ({ name, status: 'pending' })),
    };
    active = batch;
    controller = new AbortController();
    void run(batch).finally(() => {
      last = batch;
      active = null;
    });
    return batch.id;
  }

  function stop(id) {
    if (active?.id !== id || active.stopRequested || (!child && active.phase !== 'building')) return false;
    if (child && !child.kill('SIGINT')) return false;
    controller.abort();
    if (child) stopTimer = setTimeout(() => child?.kill('SIGKILL'), 15000);
    active.stopRequested = true;
    active.phase = 'stopping';
    return true;
  }

  async function run(batch) {
    const events = readRunnerEvents(batch);
    let lines;
    let errorLines;
    let timeout;
    let environment;
    try {
      if (openEnvironment) environment = await openEnvironment(batch, controller.signal);
      controller.signal.throwIfAborted();
      const commandArgs = environment ? [...args.slice(0, -1), ...environment.args, args.at(-1)] : args;
      child = launch(flutterBin, commandArgs, { cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
      lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
      lines.on('line', (line) => {
        environment?.readRunnerLine?.(line, () => child?.kill('SIGINT'));
        if (environment?.readRunnerLine && /^\[[ +\d]+(?:ms| ms)?\]/.test(line)) return;
        const safe = environment?.redact(line) ?? line;
        batch.stdout = `${batch.stdout}${safe}\n`.slice(-logLimit);
        events.read(safe);
      });
      errorLines = createInterface({ input: child.stderr, crlfDelay: Infinity });
      errorLines.on('line', (line) => {
        environment?.readRunnerLine?.(line, () => child?.kill('SIGINT'));
        const safe = environment?.redact(line) ?? line;
        batch.stderr = `${batch.stderr}${safe}\n`.slice(-logLimit);
      });
      timeout = setTimeout(() => {
        if (batch.stopRequested) return;
        batch.timedOut = true;
        stop(batch.id);
      }, timeoutMs);
      const closed = new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => {
          batch.exitCode = code;
          batch.signal = signal;
          resolve();
        });
      });
      await closed;
      if (batch.timedOut && events.done !== true) {
        batch.status = 'error';
        batch.failure = 'Flutter Runner 超过 15 分钟，进程已退出。';
      } else if (
        batch.stopRequested &&
        batch.cases.some(({ status }) => ['pending', 'running'].includes(status))
      ) {
        batch.status = 'cancelled';
        batch.failure = '用户请求停止，Flutter 进程已退出。';
      } else if (
        events.done === true &&
        batch.exitCode === 0 &&
        batch.cases.every((test) => test.status === 'passed')
      ) {
        batch.status = 'passed';
      } else {
        const complete = batch.cases.every((test) => ['passed', 'failed', 'error'].includes(test.status));
        const assertionFailure = complete && batch.cases.some((test) => test.status === 'failed');
        const executionError = batch.cases.some((test) => test.status === 'error');
        batch.status =
          events.done === false && batch.exitCode !== 0 && assertionFailure && !executionError
            ? 'failed'
            : 'error';
        batch.failure =
          batch.status === 'failed'
            ? 'Flutter Runner 报告存在未通过的用例。'
            : events.suiteFailure || 'Flutter Runner 未提供所选用例的完整结果，请查看运行日志。';
      }
    } catch (error) {
      batch.status = 'error';
      batch.failure = error.message;
    } finally {
      clearTimeout(timeout);
      clearTimeout(stopTimer);
      lines?.close();
      errorLines?.close();
      child = undefined;
      if (environment) {
        batch.stderr = environment.redact(batch.stderr);
        try {
          await environment.close();
        } catch (error) {
          batch.status = 'error';
          batch.failure = `Pilot 运行环境关闭失败：${error.message}`;
        }
      }
    }
    if (batch.pilot) {
      const binding = batch.cases.find((test) => test.lifecycle)?.lifecycle.binding;
      const pages = new Set();
      for (const [index, test] of batch.cases.entries()) {
        const evidence = test.environment;
        const lifecycle = test.lifecycle;
        if (!evidence) {
          const missing = !batch.pilot.failure && !batch.stopRequested && test.runnerId !== undefined;
          test.status = missing ? 'error' : 'skipped';
          test.failure = missing ? 'Flutter Runner 没有进入 Pilot 用例边界。' : undefined;
          continue;
        }
        const consistent =
          lifecycle &&
          evidence.vmPid === lifecycle.pid &&
          lifecycle.binding === binding &&
          lifecycle.sequence === index + 1 &&
          !lifecycle.previousPageVisible &&
          !pages.has(lifecycle.pageState);
        if (consistent) pages.add(lifecycle.pageState);
        if (evidence.phase !== 'completed' || !consistent) {
          const permitted = evidence.reset === 'completed';
          test.runnerStatus = test.status;
          test.runnerFailure = test.failure;
          test.status =
            permitted && (batch.stopRequested || evidence.cleanup === 'failed') ? 'uncertain' : 'error';
          test.failure =
            evidence.failure || evidence.cleanupFailure || 'Runner 生命周期与 Pilot 环境证据不完整。';
        }
      }
      if (batch.pilot.failure || batch.cases.some(({ status }) => ['error', 'uncertain'].includes(status))) {
        batch.status = batch.stopRequested && !batch.timedOut ? 'cancelled' : 'error';
        batch.failure = batch.pilot.failure || 'Flutter Pilot 未能确认完整的用例环境证据。';
      }
    }
    if (batch.stopRequested && batch.exitCode === null && !batch.timedOut && !batch.pilot?.failure) {
      batch.status = 'cancelled';
      batch.failure = '运行已停止。';
    }
    for (const test of batch.cases) {
      if (test.status === 'pending') test.status = 'skipped';
      if (test.status === 'running') test.status = 'uncertain';
    }
    batch.finishedAt = new Date().toISOString();
    batch.durationMs = Date.parse(batch.finishedAt) - Date.parse(batch.startedAt);
    try {
      await save(batch);
    } catch {
      batch.reportError = '无法保存 Flutter Runner 报告，请检查报告目录。';
    }
  }

  return { start, stop, device, getActive: () => active, getLast: () => last };
}
