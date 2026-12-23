import type { BatchSubset } from './business-selection';
import { spawn } from 'node:child_process';
import { flutterProcessEnv } from '../flutter-env';
import { createHash, randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { debugSelection, readDebugProject, resolveDebugDevice, type DebugBatchReport } from './debug-runner';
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

export async function debugCenterRequest(
  center: string,
  endpoint: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal } = {},
) {
  return fetch(`${center}${endpoint}`, {
    method: options.method ?? 'GET',
    redirect: 'error',
    signal: AbortSignal.any([AbortSignal.timeout(7000), ...(options.signal ? [options.signal] : [])]),
    headers: { 'x-pilot-center': '1', 'content-type': 'application/json' },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

export async function enqueueDebugBatch(
  center: string,
  selection: {
    subset?: BatchSubset;
    suiteIds?: string[];
    suiteId?: string;
    testId?: string;
    deviceId?: string;
    continueOnError?: boolean;
  },
  signal?: AbortSignal,
) {
  const response = await debugCenterRequest(
    center,
    selection.subset !== undefined ? 'enqueue-subset' : 'enqueue',
    { method: 'POST', body: selection, signal },
  );
  if (selection.subset && response.status === 404)
    throw new TestError('DEBUG_ENQUEUE_FAILED', '测试中心不支持部分用例，请更新并重启测试中心。');
  const result = await response.json();
  if (!response.ok || !uuidPattern.test(result.id) || result.status !== 'queued')
    throw new TestError('DEBUG_ENQUEUE_FAILED', result.error ?? '未确认测试中心受理批次，请查询队列再重试。');
  return { batchId: result.id as string, status: 'queued' as const };
}

export async function launchDebugProcess({ workspace, entry, node }: DebugLaunch, params: string[]) {
  const child = spawn(node, [entry, ...params, '--project', workspace], {
    cwd: workspace,
    stdio: 'ignore',
    windowsHide: true,
    detached: true,
    env: flutterProcessEnv(),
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
  selection: {
    subset?: BatchSubset;
    suiteIds?: string[];
    suiteId?: string;
    testId?: string;
    deviceId?: string;
    continueOnError?: boolean;
  },
  signal?: AbortSignal,
) {
  const { config, tests } = await readDebugProject(host.workspace);
  debugSelection(config, tests, {
    subset: selection.subset,
    suiteIds: selection.suiteIds,
    suite: selection.suiteId,
    testId: selection.testId,
  });
  const center = await findDebugCenter(host.workspace, signal);
  signal?.throwIfAborted();
  if (center) return enqueueDebugBatch(center, selection, signal);
  const device =
    config.runtime === 'web'
      ? 'chromium'
      : await resolveDebugDevice(selection.deviceId ?? process.env.PILOT_E2E_DEVICE ?? config.device, signal);
  signal?.throwIfAborted();
  const batchId = randomUUID();
  const child = await launchDebugProcess(host, [
    'run',
    '--batch-id',
    batchId,
    ...(selection.continueOnError ? ['--continue-on-error'] : []),
    ...(selection.testId ? ['--test', selection.testId] : []),
    ...(selection.subset ? ['--subset', JSON.stringify(selection.subset)] : []),
    ...(selection.suiteIds ? ['--suites', JSON.stringify(selection.suiteIds)] : []),
    ...(selection.suiteId ? ['--suite', selection.suiteId] : []),
    '--device',
    device,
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
        const response = await debugCenterRequest(center, path, { method }).catch(() => undefined);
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
