import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';

export async function openPilot(workspace) {
  const bridge = process.env.FLUTTER_PILOT_MCP_ROOT || join(homedir(), '.flutter-pilot', 'mcp');
  const client = new Client({ name: 'flutter-pilot-test-dashboard', version: '1.0.0' });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(bridge, 'bridge.cjs'), '--registry', join(bridge, 'sessions'), '--workspace', workspace],
        stderr: 'ignore',
      }),
      { timeout: 10000 },
    );
  } catch {
    await client.close();
    throw new Error('无法连接 Flutter Pilot MCP，请检查目标工作区的工作台配置。');
  }
  return {
    async call(name, args = {}) {
      const result = await client.callTool({ name, arguments: args }, CallToolResultSchema, {
        timeout: 15000,
      });
      const { structuredContent: data } = result;
      if (result.isError || !data || data.ok === false) {
        throw new Error(data?.error?.message || 'Flutter Pilot 返回了无效结果。');
      }
      return data;
    },
    close: () => client.close(),
  };
}

async function discoverTarget(pilot, workspace) {
  const { sessions } = await pilot.call('list_sessions');
  const projects = (sessions || []).filter((session) => session.workspace === workspace);
  const targets = projects
    .filter((session) => session.vmConnected)
    .flatMap(({ sessionId, runtimeTargets }) =>
      (runtimeTargets || [])
        .filter(
          (target) =>
            target.kind === 'flutter' &&
            target.connected &&
            typeof target.runtimeId === 'string' &&
            Number.isInteger(target.generation),
        )
        .map(({ runtimeId, generation }) => ({ sessionId, target: { runtimeId, generation } })),
    );
  if (targets.length === 1) return { status: 'connected', scope: targets[0] };
  if (targets.length > 1) {
    return { status: 'ambiguous', message: '连接了多个 Flutter App，请在工作台只保留一个实验 App。' };
  }
  if (!projects.length) {
    return { status: 'offline', message: '工作台未连接。请在实验工作区打开 Flutter Pilot 并启用 MCP。' };
  }
  if (
    projects.some(
      ({ capabilities }) => capabilities?.appLaunch?.busy || capabilities?.appLaunch?.sessions?.length,
    )
  ) {
    return { status: 'connecting', message: '检测到 Flutter 调试会话，正在等待 VM 连接。' };
  }
  return {
    status: 'disconnected',
    message: 'Flutter App 未连接。请在实验工作区用 exio_app 配置启动并连接 Flutter Pilot。',
  };
}

export function createPilotBatch({
  workspace,
  cases,
  save,
  connect = openPilot,
  wait = sleep,
  timeoutMs = 180000,
}) {
  let active = null;
  let last = null;
  let connectionProbe;
  let nextProbeAt = 0;

  async function probeConnection() {
    let pilot;
    try {
      const path = await realpath(workspace);
      pilot = await connect(path);
      const { status, message } = await discoverTarget(pilot, path);
      return { status, message };
    } catch {
      return {
        status: 'unavailable',
        message: '无法读取 Flutter Pilot 连接。请确认实验工作区的 MCP 服务仍在运行。',
      };
    } finally {
      await pilot?.close().catch(() => undefined);
    }
  }

  function getConnection() {
    if (!connectionProbe || Date.now() >= nextProbeAt) {
      nextProbeAt = Infinity;
      connectionProbe = probeConnection().finally(() => {
        nextProbeAt = Date.now() + 2000;
      });
    }
    return connectionProbe;
  }

  function start() {
    if (active) throw new Error('已有 Flutter Pilot 批次正在运行。');
    const batch = {
      id: randomUUID(),
      testId: 'Flutter Pilot 实验批次',
      source: 'flutter-pilot',
      command: 'Flutter Pilot MCP',
      startedAt: new Date().toISOString(),
      status: 'running',
      phase: 'checking-connection',
      failure: null,
      cases: cases.map(({ id, name }) => ({ id, name, status: 'pending' })),
    };
    active = batch;
    void run(batch).finally(() => {
      last = batch;
      active = null;
    });
    return batch.id;
  }

  function stop(id) {
    if (active?.id !== id || active.status !== 'running' || active.stopRequested) return false;
    active.stopRequested = true;
    return true;
  }

  async function run(batch) {
    let pilot;
    let current;
    try {
      const path = await realpath(workspace);
      pilot = await connect(path);
      const { scope, message } = await discoverTarget(pilot, path);
      if (!scope) throw new Error(message);
      batch.scope = scope;
      batch.phase = 'checking-page';
      const { ok } = await pilot
        .call('wait_for_widget', {
          ...scope,
          backend: 'flutter',
          selector: { source: 'flutter', key: 'reset-test-state' },
          state: 'actionable',
          timeoutMs: 3000,
        })
        .catch(() => ({ ok: false }));
      if (!ok)
        throw new Error(
          '已连接 Flutter。请在模拟器中打开「头像 → Develop → 交易实验台」，确认交易页可操作后再运行。',
        );
      const inventory = await pilot.call('list_tests', scope);
      if (inventory.activeRunId) throw new Error('Flutter Pilot 工作台已有测试正在执行。');
      for (const test of batch.cases) {
        if (
          !inventory.tests?.some(
            ({ id, action }) => id === test.id && action?.sceneId === 'long-lifecycle-e2e-lab',
          )
        )
          throw new Error(`工作区缺少用例 ${test.id}，请检查工作台中的实验配置。`);
      }
      batch.phase = 'testing';
      let previousFailure;
      for (const test of batch.cases) {
        if (batch.stopRequested) break;
        if (previousFailure) test.previousFailure = previousFailure;
        current = test;
        test.status = 'running';
        const { runId } = await pilot.call('run_test', {
          ...scope,
          testId: test.id,
          backend: 'flutter',
        });
        if (!runId) throw new Error('Flutter Pilot 未返回运行编号。');
        test.runId = runId;
        const deadline = Date.now() + timeoutMs;
        let run;
        let cancellationSent = false;
        do {
          if (Date.now() >= deadline) throw new Error('等待 Pilot 终态超时，请在工作台核对该运行。');
          ({ run } = await pilot.call('get_test_run', { ...scope, runId }));
          if (run?.runId !== runId || run.testId !== test.id)
            throw new Error('Pilot 返回的运行与当前用例不匹配。');
          test.steps = (run.steps || []).map(({ path, tool, status, durationMs, failure }) => ({
            path,
            tool,
            status,
            durationMs,
            failure: failure?.message,
          }));
          if (run.status === 'running') {
            if (batch.stopRequested && !cancellationSent) {
              cancellationSent = true;
              await pilot.call('cancel_test_run', { ...scope, runId });
            }
            await wait(300);
          }
        } while (run.status === 'running');
        if (!['passed', 'failed', 'error', 'cancelled', 'uncertain'].includes(run.status))
          throw new Error('Pilot 返回未知测试状态。');
        const clean = ['completed', 'skipped'].includes(run.cleanup?.status);
        test.status = run.status === 'passed' && !clean ? 'error' : run.status;
        test.durationMs = run.durationMs;
        test.assertionsPassed = run.assertions?.filter(({ status }) => status === 'passed').length ?? 0;
        test.assertionsTotal = run.assertions?.length ?? 0;
        test.cleanup = run.cleanup?.status;
        test.definitionHash = run.definitionHash;
        test.mockSceneId = run.mockSceneId;
        test.startedAt = run.startedAt;
        test.finishedAt = run.finishedAt;
        test.failureCode = run.failure?.code;
        const setup = test.steps.filter(({ path }) => path?.startsWith('setup1/'));
        test.reset = setup.length
          ? setup.every(({ status }) => status === 'completed')
            ? 'completed'
            : 'incomplete'
          : 'unobserved';
        test.pilotEvidence = {
          assertions: (run.assertions || []).map(({ id, kind, status, message, evidence }) => ({
            id,
            kind,
            status,
            message,
            evidence,
          })),
          failureUi: run.evidence?.ui,
        };
        if (test.status !== 'passed') {
          test.failure = [
            run.failure?.code,
            run.failure?.message || run.message,
            ...(run.assertions || [])
              .filter(({ status }) => status === 'failed')
              .map(({ id, message }) => `${id}: ${message || '断言未通过'}`),
            run.cleanup?.message,
          ]
            .filter(Boolean)
            .join(' · ');
        }
        current = null;
        if (test.status === 'failed') previousFailure = test.id;
        if (batch.stopRequested && test.status === 'cancelled' && clean) break;
        if (!['passed', 'failed'].includes(test.status) || !clean) {
          batch.failure = '批次已停止。请检查当前用例与临时环境清理结果。';
          break;
        }
      }
    } catch (error) {
      batch.failure = error.message;
      if (current) {
        current.status = 'uncertain';
        current.failure = error.message;
      }
    } finally {
      await pilot?.close().catch(() => undefined);
    }
    for (const test of batch.cases) if (test.status === 'pending') test.status = 'skipped';
    batch.finishedAt = new Date().toISOString();
    batch.durationMs = Date.parse(batch.finishedAt) - Date.parse(batch.startedAt);
    if (!batch.failure && batch.cases.every(({ status }) => status === 'passed')) {
      batch.status = 'passed';
    } else if (!batch.failure && batch.stopRequested) {
      batch.status = 'cancelled';
      batch.failure = '已停止后续用例，已完成的操作和断言见逐例报告。';
    } else {
      batch.status = 'failed';
    }
    try {
      await save(batch);
    } catch {
      batch.reportError = '无法保存批次报告，请检查报告目录。';
    }
  }

  return { start, stop, getConnection, getActive: () => active, getLast: () => last };
}
