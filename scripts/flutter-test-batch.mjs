import { checkFlutterTestDevice, simulatorId } from './test-simulator.cjs';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, constants, mkdir, realpath, rmdir, writeFile, unlink } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';

const logLimit = 200_000;
const lifecyclePrefixes = ['FLUTTER_E2E_LIFECYCLE ', 'EXIO_E2E_LIFECYCLE '];

async function acquireLease(kind, target) {
  const key = createHash('sha256').update(`${kind}:${target}`).digest('hex').slice(0, 24);
  const lock = join(tmpdir(), `flutter-pilot-e2e-${userInfo().uid}-${key}.lock`);
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST')
      throw new Error(`Flutter E2E ${kind === 'device' ? '设备' : '项目构建目录'}已被其他批次锁定：${lock}`);
    throw error;
  }
  const owner = join(lock, 'owner');
  try {
    await writeFile(owner, `${process.pid}\n`, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    await rmdir(lock).catch(() => undefined);
    throw error;
  }
  return async () => {
    await unlink(owner);
    await rmdir(lock);
  };
}

async function acquireRunLeases(cwd, device) {
  const folder = await realpath(cwd);
  const deviceKey = simulatorId.test(device) ? device.toLowerCase() : device;
  const releaseDevice = await acquireLease('device', deviceKey);
  try {
    const releaseFolder = await acquireLease('app', folder);
    return async () => {
      try {
        await releaseFolder();
      } finally {
        await releaseDevice();
      }
    };
  } catch (error) {
    await releaseDevice();
    throw error;
  }
}

function readLifecycle(message) {
  const lifecyclePrefix = typeof message === 'string' && lifecyclePrefixes.find((p) => message.startsWith(p));
  if (!lifecyclePrefix) return;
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

function readRunnerEvents(batch, suite) {
  const tests = new Map();
  let done;
  let suiteFailure;
  const expected = new Map(suite.cases.map(({ runnerName }, index) => [runnerName, batch.cases[index]]));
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
        const { id, name } = event.test ?? {};
        if (!Number.isSafeInteger(id) || typeof name !== 'string' || tests.has(id)) return;
        if (event.test.groupIDs?.length === 0 || /(?:^| )\((?:setUpAll|tearDownAll)\)$/.test(name)) return;
        let test = expected.get(name);
        if (suite.mode === 'runner') {
          if (batch.cases.length >= 2000) {
            suiteFailure ||= 'Flutter Runner 返回超过 2000 条用例。';
            return;
          }
          test = { name, status: 'pending' };
          batch.cases.push(test);
        }
        if (test?.status !== 'pending') {
          suiteFailure ||= `Flutter Runner 执行了未登记或重复的用例：${name}`;
          return;
        }
        test.status = 'running';
        test.runnerId = id;
        batch.phase = 'testing';
        tests.set(id, {
          test,
          started: event.time,
          skipReason:
            typeof event.test.metadata?.skipReason === 'string'
              ? event.test.metadata.skipReason.slice(0, 4000)
              : undefined,
        });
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
        if (test.status === 'skipped' && running.skipReason) test.failure = running.skipReason;
      }
    },
  };
}

export async function createFlutterBatch({
  cwd,
  suite,
  flutterArgs = [],
  flutterBin,
  device,
  save,
  launch = spawn,
  openEnvironment,
}) {
  if (!flutterBin || !device) return null;
  if (!isAbsolute(flutterBin)) throw new Error('Flutter SDK 命令需要绝对路径。');
  await Promise.all([access(flutterBin, constants.X_OK), access(join(cwd, suite.file), constants.R_OK)]);
  const selected = suite.cases.map(({ runnerName }) => runnerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const filter = suite.mode === 'pilot' ? [`--name=^(?:${selected.join('|')})$`] : [];
  const args = ['test', ...flutterArgs, '--reporter', 'json', '-d', device, ...filter, suite.file];
  let active;
  let child;
  let controller;
  let stopTimer;
  let last;
  let completion;
  const timeoutMs = 15 * 60 * 1000;

  function start() {
    if (active) throw new Error('已有 Flutter Integration Test 正在运行。');
    const batch = {
      id: randomUUID(),
      testId: suite.label,
      suiteId: suite.id,
      suiteFile: suite.file,
      mode: suite.mode,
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
      cases: suite.cases.map(({ name }) => ({ name, status: 'pending' })),
    };
    active = batch;
    controller = new AbortController();
    completion = run(batch).finally(() => {
      last = batch;
      active = null;
    });
    return batch.id;
  }

  function interruptChild() {
    if (!child || stopTimer || !child.kill('SIGINT')) return false;
    stopTimer = setTimeout(() => child?.kill('SIGKILL'), 15000);
    return true;
  }

  function stop(id) {
    if (active?.id !== id || active.stopRequested || (!child && active.phase !== 'building')) return false;
    if (child && !interruptChild() && !stopTimer) return false;
    controller.abort();
    active.stopRequested = true;
    active.phase = 'stopping';
    return true;
  }

  async function run(batch) {
    const events = readRunnerEvents(batch, suite);
    let lines;
    let errorLines;
    let timeout;
    let environment;
    let releaseLeases;
    try {
      if (launch === spawn) {
        releaseLeases = await acquireRunLeases(cwd, device);
        await checkFlutterTestDevice(flutterBin, cwd, device, controller.signal);
      }
      if (openEnvironment) environment = await openEnvironment(batch, controller.signal);
      controller.signal.throwIfAborted();
      const commandArgs = environment ? [...args.slice(0, -1), ...environment.args, args.at(-1)] : args;
      child = launch(flutterBin, commandArgs, { cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
      lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
      lines.on('line', (line) => {
        environment?.readRunnerLine?.(line, interruptChild);
        if (environment?.readRunnerLine && /^\[[ +\d]+(?:ms| ms)?\]/.test(line)) return;
        const safe = environment?.redact(line) ?? line;
        batch.stdout = `${batch.stdout}${safe}\n`.slice(-logLimit);
        events.read(safe);
      });
      errorLines = createInterface({ input: child.stderr, crlfDelay: Infinity });
      errorLines.on('line', (line) => {
        environment?.readRunnerLine?.(line, interruptChild);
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
        (!batch.cases.length || batch.cases.some(({ status }) => ['pending', 'running'].includes(status)))
      ) {
        batch.status = 'cancelled';
        batch.failure = '用户请求停止，Flutter 进程已退出。';
      } else if (
        events.done === true &&
        batch.exitCode === 0 &&
        !events.suiteFailure &&
        batch.cases.length > 0 &&
        batch.cases.every(
          (test) => test.status === 'passed' || (suite.mode === 'runner' && test.status === 'skipped'),
        )
      ) {
        batch.status = batch.cases.some(({ status }) => status === 'passed') ? 'passed' : 'skipped';
      } else {
        const complete = batch.cases.every((test) =>
          ['passed', 'failed', 'error', ...(suite.mode === 'runner' ? ['skipped'] : [])].includes(
            test.status,
          ),
        );
        const assertionFailure = complete && batch.cases.some((test) => test.status === 'failed');
        const executionError = batch.cases.some((test) => test.status === 'error');
        batch.status =
          events.done === false &&
          batch.exitCode !== 0 &&
          assertionFailure &&
          !executionError &&
          !events.suiteFailure
            ? 'failed'
            : 'error';
        batch.failure =
          batch.status === 'failed'
            ? 'Flutter Runner 报告存在未通过的用例。'
            : events.suiteFailure ||
              batch.stderr
                .split(/\r?\n/)
                .findLast((line) => /error:|failed|exception|无法|失败/i.test(line))
                ?.trim()
                .slice(0, 1000) ||
              'Flutter Runner 未提供所选用例的完整结果，请查看运行日志。';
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
      if (batch.phase === 'building') batch.phase = 'finishing';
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
    let previousFailure;
    for (const test of batch.cases) {
      if (test.status === 'pending') test.status = 'skipped';
      if (test.status === 'running') test.status = 'uncertain';
      if (previousFailure && test.runnerId !== undefined) test.previousFailure = previousFailure;
      if (test.status === 'failed') previousFailure = test.name;
    }
    batch.summary = Object.fromEntries(
      ['passed', 'failed', 'error', 'uncertain', 'skipped'].map((status) => [
        status,
        batch.cases.filter((test) => test.status === status).length,
      ]),
    );
    batch.finishedAt = new Date().toISOString();
    batch.durationMs = Date.parse(batch.finishedAt) - Date.parse(batch.startedAt);
    try {
      await save(batch);
    } catch {
      batch.reportError = '无法保存 Flutter Runner 报告，请检查报告目录。';
    } finally {
      await releaseLeases?.().catch(() => {
        batch.lockError = '无法释放设备锁，请检查本机锁目录。';
      });
    }
  }

  return { start, stop, device, suite, wait: () => completion, getActive: () => active, getLast: () => last };
}
