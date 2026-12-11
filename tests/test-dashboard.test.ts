import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTestRunner,
  discoverTests,
  renderReport,
  renderExperimentReport,
  redactSecrets,
  summarizeFailure,
  startDashboard,
} from '../scripts/test-dashboard.mjs';

let temp = '';
afterEach(async () => {
  if (temp) await rm(temp, { recursive: true, force: true });
  temp = '';
});

describe('test dashboard', () => {
  it('只发现测试脚本并排除 dashboard 自身', async () => {
    temp = await mkdtemp(join(tmpdir(), 'pilot-dashboard-'));
    const pkg = join(temp, 'package.json');
    await writeFile(
      pkg,
      JSON.stringify({
        scripts: {
          test: 'vitest',
          'test:web:e2e': 'node e2e.js',
          'test:dashboard': 'node dashboard.js',
          build: 'tsc',
        },
      }),
    );
    expect(await discoverTests(pkg)).toEqual([
      { id: 'test', command: 'vitest' },
      { id: 'test:web:e2e', command: 'node e2e.js' },
    ]);
  });

  it('从测试进程错误输出提取失败原因并保留 JSON/HTML 报告', async () => {
    temp = await mkdtemp(join(tmpdir(), 'pilot-dashboard-'));
    const child = {
      stdout: {
        setEncoding() {},
        on(event: string, cb: (...args: any[]) => void) {
          if (event === 'data') cb('test output\n');
        },
      },
      stderr: {
        setEncoding() {},
        on(event: string, cb: (...args: any[]) => void) {
          if (event === 'data') cb('AssertionError: expected 2 to equal 1\n');
        },
      },
      once(event: string, cb: (...args: any[]) => void) {
        if (event === 'close') queueMicrotask(() => cb(1, null));
      },
    };
    const runner = createTestRunner({
      tests: [{ id: 'test:sample' }],
      reportDir: temp,
      cwd: temp,
      spawn: vi.fn(() => child),
    });
    const result = await runner.run('test:sample');
    expect(result.status).toBe('failed');
    expect(result.failure).toContain('AssertionError');
    expect(JSON.parse(await readFile(join(temp, `${result.id}.json`), 'utf8')).exitCode).toBe(1);
    expect(await readFile(join(temp, `${result.id}.html`), 'utf8')).toContain('AssertionError');
  });

  it('拒绝并发运行和未登记脚本', async () => {
    temp = await mkdtemp(join(tmpdir(), 'pilot-dashboard-'));
    let finish: ((code: number, signal: null) => void) | undefined;
    const child = {
      stdout: { setEncoding() {}, on() {} },
      stderr: { setEncoding() {}, on() {} },
      once(event: string, cb: (...args: any[]) => void) {
        if (event === 'close') finish = cb;
      },
    };
    const runner = createTestRunner({
      tests: [{ id: 'test:slow' }],
      reportDir: temp,
      cwd: temp,
      spawn: () => child,
    });
    const running = runner.run('test:slow');
    await expect(runner.run('test:slow')).rejects.toThrow('已有测试正在运行');
    await new Promise((resolve) => setTimeout(resolve, 0));
    finish?.(0, null);
    await running;
    await expect(runner.run('arbitrary-command')).rejects.toThrow('测试项不存在');
  });

  it('报告对日志中的 HTML 做转义', () => {
    const html = renderReport({
      testId: '<script>',
      status: 'failed',
      command: 'npm run test',
      startedAt: '',
      finishedAt: '',
      durationMs: 1,
      exitCode: 1,
      failure: '<img src=x>',
      stderr: '',
      stdout: '',
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('报告日志中的常见凭证字段会脱敏', () => {
    const sanitized = redactSecrets('Authorization: Bearer abc.def password=hunter2');
    expect(sanitized).toContain('[已脱敏]');
    expect(sanitized).not.toContain('hunter2');
  });

  it('展示已完成的 Flutter Pilot 实验结果并转义动态内容', () => {
    const html = renderExperimentReport({
      date: '2026-12-10',
      project: '<script>app</script>',
      device: 'iPhone 17',
      flutter: '3.47.8',
      flutterPilot: '0.0.32',
      summary: { passed: 1, failed: 0, assertionsPassed: 2, assertionsTotal: 2 },
      integration: {
        passed: 1,
        failed: 0,
        total: 1,
        assertionsPassed: 1,
        tests: [{ name: 'integration', status: 'passed', assertions: 1 }],
      },
      pilot: {
        tests: [
          {
            name: 'pilot case',
            status: 'passed',
            assertionsPassed: 2,
            assertionsTotal: 2,
            durationMs: 100,
            runId: 'run-1',
          },
        ],
      },
      boundary: '历史记录，不是实时状态',
    });
    expect(html).toContain('run-1');
    expect(html).toContain('0 失败');
    expect(html).toContain('&lt;script&gt;app&lt;/script&gt;');
    expect(html).not.toContain('<script>app</script>');
  });

  it('仪表盘实验记录与归档的 Flutter/Pilot 结果一致', async () => {
    const reportPath = join(process.cwd(), 'docs/roadmap/long-lifecycle-e2e/flutter-pilot-experiment.json');
    const experiment = JSON.parse(await readFile(reportPath, 'utf8'));
    const html = renderExperimentReport(experiment);
    expect(experiment.integration).toMatchObject({ passed: 3, failed: 0, assertionsPassed: 14 });
    expect(experiment.pilot).toMatchObject({ passed: 3, failed: 0, assertionsPassed: 6, assertionsTotal: 6 });
    expect(experiment.pilot.tests).toHaveLength(3);
    expect(experiment.latestBatch).toMatchObject({
      id: 'aef96bbf-b4f4-467b-8dd7-45af77b4814e',
      status: 'passed',
    });
    expect(html).toContain('5cedd972-5eb2-469f-9825-c76b1ba9919f');
    expect(html).toContain('518c0e46-5529-4061-baf1-86f3d09e732b');
  });

  it('对无日志失败提供退出码原因', () => {
    expect(summarizeFailure(2, null, '', '')).toBe('测试进程退出码：2');
  });

  it('报告 Flutter 断开并在连接恢复后更新状态', async () => {
    temp = await mkdtemp(join(tmpdir(), 'pilot-dashboard-'));
    await writeFile(join(temp, 'package.json'), '{"scripts":{"test":"node noop"}}');
    let connected = false;
    let pilotRoot: string;
    const call = vi.fn(async (_name: string) => ({
      sessions: [
        {
          workspace: pilotRoot,
          vmConnected: connected,
          sessionId: 'pilot',
          runtimeTargets: [{ runtimeId: 'runtime', generation: 11, kind: 'flutter', connected }],
        },
      ],
    }));
    const server = await startDashboard({
      cwd: temp,
      reportDir: join(temp, 'reports'),
      pilotWorkspace: temp,
      listenPort: 0,
      pilotConnect: async (workspace) => {
        pilotRoot = workspace;
        return { call, close: async () => {} };
      },
    });
    const base = `http://127.0.0.1:${server.port}`;
    const getConnection = async () => (await fetch(`${base}/api/pilot/connection`)).json();
    const clock = vi.spyOn(Date, 'now');
    try {
      expect(await getConnection()).toMatchObject({
        status: 'disconnected',
        message: expect.stringContaining('Flutter App 未连接'),
      });
      const { id } = await fetch(`${base}/api/pilot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }).then((response) => response.json());
      await vi.waitFor(async () => {
        const { last } = await fetch(`${base}/api/pilot`).then((response) => response.json());
        expect(last).toMatchObject({ id, status: 'failed', phase: 'checking-connection' });
        expect(last.cases.every(({ status }: { status: string }) => status === 'skipped')).toBe(true);
      });
      expect(call.mock.calls).toEqual([['list_sessions'], ['list_sessions']]);
      connected = true;
      expect(await getConnection()).toMatchObject({ status: 'disconnected' });
      clock.mockReturnValue(Date.now() + 3000);
      expect(await getConnection()).toEqual({ status: 'connected' });
    } finally {
      clock.mockRestore();
      await server.close();
    }
  });

  it.each(['failed', 'uncertain', 'error', 'cancelled'])(
    '使用固定目标串行执行，记录 %s 并生成批次报告',
    async (middleStatus) => {
      temp = await mkdtemp(join(tmpdir(), 'pilot-dashboard-'));
      await writeFile(join(temp, 'package.json'), '{"scripts":{"test":"node noop"}}');
      const testIds = ['e2e-order-success', 'e2e-insufficient-balance', 'e2e-reset-within-session'];
      const target = { runtimeId: 'runtime', generation: 11 };
      const calls: string[] = [];
      let cancellationSent = false;
      const root = join(temp, 'reports');
      const server = await startDashboard({
        cwd: temp,
        reportDir: root,
        pilotWorkspace: temp,
        listenPort: 0,
        pilotConnect: async (workspace) => ({
          close: async () => {},
          async call(name, args) {
            if (name === 'list_sessions')
              return {
                sessions: [
                  {
                    workspace,
                    vmConnected: true,
                    sessionId: 'pilot',
                    runtimeTargets: [{ ...target, kind: 'flutter', connected: true }],
                  },
                ],
              };
            expect(args?.target).toEqual(target);
            expect(args?.sessionId).toBe('pilot');
            if (name === 'wait_for_widget') {
              expect(args?.selector).toEqual({ source: 'flutter', key: 'reset-test-state' });
              expect(args?.state).toBe('actionable');
              return { ok: true };
            }
            if (name === 'list_tests')
              return { tests: testIds.map((id) => ({ id, action: { sceneId: 'long-lifecycle-e2e-lab' } })) };
            if (name === 'run_test') {
              const id = String(args?.testId);
              calls.push(`start:${id}`);
              return { runId: id };
            }
            const id = String(args?.runId);
            if (name === 'cancel_test_run') {
              expect(id).toBe(testIds[1]);
              cancellationSent = true;
              return { runId: id, status: 'running' };
            }
            expect(name).toBe('get_test_run');
            if (id === testIds[1] && middleStatus === 'cancelled' && !cancellationSent) {
              return { run: { runId: id, testId: id, status: 'running' } };
            }
            calls.push(`finish:${id}`);
            const status = id === testIds[1] ? middleStatus : 'passed';
            return {
              run: {
                runId: id,
                testId: id,
                status,
                durationMs: 20,
                cleanup: { status: 'completed' },
                definitionHash: 'definition-hash',
                failure: status === 'error' ? { code: 'WAIT_TIMEOUT', message: '重置状态未就绪' } : undefined,
                steps: [
                  {
                    path: 'setup1/reset/submit-example-order',
                    tool: 'tap',
                    status: status === 'error' ? 'failed' : 'completed',
                  },
                ],
                assertions: [{ id: 'balance', status, message: '余额不符，password=example-sensitive' }],
              },
            };
          },
        }),
      });
      const base = `http://127.0.0.1:${server.port}`;
      const start = (origin?: string) =>
        fetch(`${base}/api/pilot`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) },
          body: '{}',
        });
      try {
        expect((await start('http://other.example')).status).toBe(403);
        const response = await start(base);
        expect(response.status).toBe(202);
        const { id } = await response.json();
        if (middleStatus === 'cancelled') {
          await vi.waitFor(async () => {
            const state = await (await fetch(`${base}/api/pilot`)).json();
            expect(state.active?.cases[1]?.runId).toBe(testIds[1]);
          });
          expect(
            (
              await fetch(`${base}/api/pilot/${id}/stop`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: '{}',
              })
            ).status,
          ).toBe(202);
        }
        await vi.waitFor(async () => {
          const response = await fetch(`${base}/api/pilot`);
          expect((await response.json()).last?.id).toBe(id);
        });
        const report = await (await fetch(`${base}/reports/${id}.json`)).json();
        const executed = middleStatus === 'failed' ? testIds : testIds.slice(0, 2);
        expect(calls).toEqual(executed.flatMap((id) => [`start:${id}`, `finish:${id}`]));
        expect(report.cases.map((test: { status: string }) => test.status)).toEqual([
          'passed',
          middleStatus,
          middleStatus === 'failed' ? 'passed' : 'skipped',
        ]);
        const caseTwo = await (await fetch(`${base}/reports/${id}/2.json`)).json();
        expect(caseTwo).toMatchObject({
          batchId: id,
          source: 'flutter-pilot',
          scope: { target },
          test: {
            reset: middleStatus === 'error' ? 'incomplete' : 'completed',
            status: middleStatus,
            definitionHash: 'definition-hash',
          },
        });
        if (middleStatus === 'failed') expect(report.cases[2].previousFailure).toBe(testIds[1]);
        if (middleStatus === 'error') expect(caseTwo.test.failure).toContain('重置状态未就绪');
        if (middleStatus === 'cancelled') expect(report.status).toBe('cancelled');
        const html = await (await fetch(`${base}/reports/${id}.html`)).text();
        expect(html).toContain('Flutter Pilot 批次报告');
        expect(html).toContain(`${id}/2.json`);
        expect(html).toContain('reset/submit-example-order');
        if (middleStatus === 'failed') expect(html).toContain('余额不符');
        expect(html).not.toContain('example-sensitive');
        expect((await (await fetch(`${base}/api/runs`)).json()).runs[0].id).toBe(id);
      } finally {
        await server.close();
      }
    },
  );

  it.each(['failed', 'cancelled', 'error', 'passed', 'reset-failed', 'vm-disconnected', 'missing-boundary'])(
    'Dart Runner 的 %s 结果按用例保留并释放运行锁',
    async (expected) => {
      temp = await mkdtemp(join(tmpdir(), 'pilot-dashboard-'));
      const cwd = join(temp, 'apps', 'exio_app');
      await mkdir(join(cwd, 'integration_test'), { recursive: true });
      await writeFile(join(cwd, 'integration_test', 'long_lifecycle_session_test.dart'), '');
      await writeFile(join(temp, 'package.json'), '{"scripts":{"test":"node noop"}}');
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: vi.fn(() => true),
      });
      const launch = vi.fn(() => child);
      let batch: any;
      const fault = expected === 'reset-failed' || expected === 'vm-disconnected';
      const close = vi.fn(async () => {
        if (expected === 'cancelled') {
          Object.assign(batch.cases[0].environment, {
            phase: 'failed',
            cleanup: 'completed',
            failure: 'Stopped',
          });
          batch.pilot.failure = 'Stopped';
        }
      });
      const server = await startDashboard({
        cwd: temp,
        pilotWorkspace: temp,
        reportDir: join(temp, 'reports'),
        listenPort: 0,
        flutterBin: process.execPath,
        flutterDevice: 'test-device',
        flutterLaunch: launch,
        flutterEnvironment: async (run) => {
          batch = run;
          run.pilot = { vmPid: 1, targetId: 'target', sceneDigest: 'digest' };
          return { args: ['--start-paused'], redact: (line: string) => line, close };
        },
      });
      const base = `http://127.0.0.1:${server.port}`;
      const post = (path: string, body = {}) =>
        fetch(`${base}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
      try {
        const response = await post('/api/flutter', { args: ['user-input-must-be-ignored'] });
        expect(response.status).toBe(202);
        const { id } = await response.json();
        expect((await post('/api/run', { testId: 'test' })).status).toBe(409);
        expect((await post('/api/pilot')).status).toBe(409);
        expect(launch).toHaveBeenCalledWith(
          process.execPath,
          [
            'test',
            '--no-pub',
            '--flavor',
            'dev',
            '--dart-define=EXIO_ENV=dev',
            '--reporter',
            'json',
            '-d',
            'test-device',
            '--start-paused',
            'integration_test/long_lifecycle_session_test.dart',
          ],
          expect.objectContaining({ cwd, shell: false }),
        );
        const state = await (await fetch(`${base}/api/flutter`)).json();
        const event = (record: object) => child.stdout.write(JSON.stringify(record) + '\n');
        child.stdout.write('Running Xcode build...\n');
        if (expected === 'error') {
          child.stderr.write('Xcode build failed\n');
        } else {
          for (const [index, test] of state.batch.cases.entries()) {
            const testID = index + 4;
            if (expected !== 'missing-boundary' && (index < 2 || !fault)) {
              batch.cases[index].environment = {
                targetId: 'target',
                sceneId: 'fixture',
                vmPid: 1,
                phase: 'completed',
                reset: 'completed',
                cleanup: 'completed',
                http: [{ mocked: true }],
                ws: [{ outcome: 'replaced' }],
              };
            }
            if (fault && index === 1) {
              Object.assign(batch.cases[index].environment, {
                phase: 'failed',
                reset: expected === 'reset-failed' ? 'failed' : 'completed',
                cleanup: expected === 'reset-failed' ? 'completed' : 'failed',
                failure: expected,
              });
              batch.pilot.failure = expected;
            }
            event({
              type: 'testStart',
              time: index * 100,
              test: { id: testID, name: `long-lifecycle trading session ${test.name}` },
            });
            event({
              type: 'print',
              testID,
              message: `EXIO_E2E_LIFECYCLE {"pid":1,"binding":2,"sequence":${index + 1},"previousPageVisible":false,"pageState":${index + 3}}`,
            });
            if (expected === 'cancelled') break;
            const failed = expected === 'failed' && index === 1;
            if (failed) {
              event({
                type: 'print',
                testID,
                message: 'The following TestFailure was thrown running a test:',
              });
              event({ type: 'print', testID, message: 'Unexpected balance, password=example-sensitive' });
              event({ type: 'print', testID, message: 'When the exception was thrown, this was the stack:' });
              event({ type: 'error', testID, error: 'Test failed. See exception logs above.' });
            }
            event({ type: 'testDone', testID, time: index * 100 + 40, result: failed ? 'error' : 'success' });
          }
        }
        if (expected === 'cancelled') {
          expect((await post(`/api/flutter/${id}/stop`)).status).toBe(202);
          expect(child.kill).toHaveBeenCalledWith('SIGINT');
          expect((await post(`/api/flutter/${id}/stop`)).status).toBe(409);
        } else if (expected !== 'error') {
          event({ type: 'done', success: ['passed', 'missing-boundary'].includes(expected) });
        }
        child.stdout.end();
        child.stderr.end();
        child.emit('close', ['passed', 'missing-boundary'].includes(expected) ? 0 : 1, null);
        await vi.waitFor(async () => {
          const result = await (await fetch(`${base}/api/flutter`)).json();
          expect(result).toMatchObject({
            active: false,
            busy: false,
            batch: { id, status: fault || expected === 'missing-boundary' ? 'error' : expected },
          });
        });
        const record = await (await fetch(`${base}/reports/${id}.json`)).json();
        expect(record.cases.map(({ status }: { status: string }) => status)).toEqual(
          {
            failed: ['passed', 'failed', 'passed'],
            cancelled: ['uncertain', 'skipped', 'skipped'],
            error: ['skipped', 'skipped', 'skipped'],
            passed: ['passed', 'passed', 'passed'],
            'reset-failed': ['passed', 'error', 'skipped'],
            'vm-disconnected': ['passed', 'uncertain', 'skipped'],
            'missing-boundary': ['error', 'error', 'error'],
          }[expected],
        );
        const html = await (await fetch(`${base}/reports/${id}.html`)).text();
        expect(html).toContain('Flutter Integration Test 报告');
        expect(html).toContain(`${id}/2.json`);
        expect(html).toContain('Pilot 目标 target');
        expect(close).toHaveBeenCalledTimes(1);
        if (fault) expect(html).toContain(expected);
        if (expected === 'failed') {
          const second = await (await fetch(`${base}/reports/${id}/2.json`)).json();
          expect(second.test.failure).toContain('Unexpected balance');
          expect(html).toContain('Unexpected balance');
          expect(html).not.toContain('example-sensitive');
        }
      } finally {
        await server.close();
      }
    },
  );
});
