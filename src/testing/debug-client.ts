import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { debugSelection, readDebugProject, type DebugBatchReport } from './debug-runner';
import { TestError } from './model';

import {
  debugBatchId as uuidPattern,
  offlineReportNote,
  readDebugReportFile as readBound,
  recoverDebugReport,
} from './debug-report';

export { uuidPattern };
const loopback = /^http:\/\/127\.0\.0\.1:\d{1,5}$/;
const rootReports = (workspace: string) => join(workspace, '.flutter-pilot', 'reports');

export async function findDebugCenter(workspace: string, signal?: AbortSignal) {
  const root = await realpath(workspace);
  const data = await readBound<{ url?: string }>(
    join(root, '.flutter-pilot', 'test-center.local.json'),
    4096,
  ).catch(() => undefined);
  if (!data?.url || !/^http:\/\/127\.0\.0\.1:\d{1,5}\/[a-f0-9-]{36}\/$/.test(data.url)) return;
  const result = await fetch(`${data.url}api`, {
    signal: AbortSignal.any([AbortSignal.timeout(2000), ...(signal ? [signal] : [])]),
    redirect: 'error',
  }).catch(() => undefined);
  if (result?.ok && (await result.json()).projectKey === createHash('sha256').update(root).digest('hex'))
    return data.url;
}

interface DebugLaunch {
  workspace: string;
  entry: string;
  node: string;
}

export async function launchDebugProcess({ workspace, entry, node }: DebugLaunch, params: string[]) {
  const child = spawn(node, [entry, ...params, '--project', workspace], {
    cwd: workspace,
    stdio: 'ignore',
    windowsHide: true,
    detached: true,
    env: process.env,
  });
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  child.unref();
  return child;
}

export async function startDebugBatch(
  host: DebugLaunch,
  selection: { suiteId?: string; testId?: string; deviceId?: string },
  signal?: AbortSignal,
) {
  const { config, tests } = await readDebugProject(host.workspace);
  debugSelection(config, tests, { suite: selection.suiteId, testId: selection.testId });
  if (!(selection.deviceId ?? config.device ?? process.env.PILOT_E2E_DEVICE))
    throw new TestError('DEVICE_REQUIRED', '请选择精确设备 ID。');
  signal?.throwIfAborted();
  const batchId = randomUUID();
  const child = await launchDebugProcess(host, [
    'run',
    '--batch-id',
    batchId,
    ...(selection.testId ? ['--test', selection.testId] : []),
    ...(selection.suiteId ? ['--suite', selection.suiteId] : []),
    ...(selection.deviceId ? ['--device', selection.deviceId] : []),
  ]);
  // After dispatch, do not tie the independent batch to the MCP request's lifetime.
  for (let i = 0; i < 40; i++) {
    const state = await debugBatch(host.workspace, batchId).catch(() => undefined);
    if (state) return { batchId, status: state.report.status };
    if (child.exitCode !== null || child.signalCode !== null)
      throw new TestError('DEBUG_START_FAILED', '独立运行器在创建报告前退出；请从终端检查项目配置和设备。');
    await delay(50);
  }
  return { batchId, status: 'launch_unconfirmed' };
}

export async function debugBatch(
  workspace: string,
  id: string,
  operation: 'status' | 'cancel' | 'report' = 'status',
) {
  if (!uuidPattern.test(id)) throw new TestError('INVALID_BATCH', '批次 ID 无效。');
  const root = await realpath(workspace);
  const dir = join(rootReports(root), id);
  const report = await readBound<DebugBatchReport>(join(dir, 'batch.json'), 8 * 1024 * 1024).catch(
    () => undefined,
  );
  const projectKey = createHash('sha256').update(root).digest('hex');
  if (!report || report.id !== id || report.projectKey !== projectKey) {
    const center = await findDebugCenter(root);
    if (center) {
      const request = async (path: string, method: 'GET' | 'POST' = 'GET') => {
        const response = await fetch(`${center}${path}`, {
          method,
          redirect: 'error',
          signal: AbortSignal.timeout(7000),
          headers: { 'x-pilot-center': '1' },
        }).catch(() => undefined);
        return response?.ok ? response.json().catch(() => undefined) : undefined;
      };
      const current = await request(`batch/${id}`);
      if (current?.report?.id === id && current.report.projectKey === projectKey) {
        if (operation !== 'cancel') return current;
        const cancelled = await request(`cancel/${id}`, 'POST');
        if (cancelled?.id === id && cancelled.projectKey === projectKey)
          return { live: true, report: cancelled };
        throw new TestError('RUNNER_UNREACHABLE', '未确认本批次运行器在线；未确认取消。');
      }
    }
    throw new TestError('BATCH_NOT_FOUND', '当前项目没有此批次报告。');
  }
  const owner =
    report.status === 'running' && operation !== 'report'
      ? await readBound<{ base?: string; path?: string; token?: string }>(
          join(dir, 'runner.json'),
          4096,
        ).catch(() => undefined)
      : undefined;
  const path = owner && (owner.path ?? `/${id}`);
  if (
    owner?.base &&
    loopback.test(owner.base) &&
    owner.token &&
    uuidPattern.test(owner.token) &&
    (path === `/${id}` || new RegExp(`^/[a-f0-9-]{36}/control/${id}$`).test(path ?? ''))
  ) {
    const response = await fetch(`${owner.base}${path}`, {
      method: operation === 'cancel' ? 'POST' : 'GET',
      redirect: 'error',
      headers: { authorization: `Bearer ${owner.token}` },
      signal: AbortSignal.timeout(2000),
    }).catch(() => undefined);
    if (response?.ok) return { live: true, report: (await response.json()) as DebugBatchReport };
  }
  if (operation === 'cancel')
    throw new TestError('RUNNER_UNREACHABLE', '未确认本批次运行器在线；未发送取消。');
  if (report.status === 'running')
    return { live: false, report: await recoverDebugReport(dir, report), note: offlineReportNote };
  return { live: false, report, reportPath: join(dir, 'report.html') };
}
