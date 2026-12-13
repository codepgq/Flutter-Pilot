import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const device = process.env.PILOT_E2E_DEVICE;
if (!device) throw Error('设置 PILOT_E2E_DEVICE 为专用示例设备的精确 ID。');
const cli = resolve('dist/pilot-debug.mjs');
const project = ['--project', resolve('examples/flutter')];
const args = [...project, '--reports', resolve('artifacts/debug-runner')];
const headers = { 'x-pilot-center': '1' };
async function waitFor(work, ms = 90000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const value = await work();
    if (value) return value;
    await delay(150);
  }
  throw Error('未在时限内观测到批次状态。');
}
async function open() {
  const child = spawn(process.execPath, [cli, 'center', ...args, '--device', device], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const stopped = once(child, 'exit');
  const url = await Promise.race([
    once(child.stdout, 'data').then(([line]) => String(line).trim()),
    stopped.then(() => {
      throw Error('测试中心未启动。');
    }),
  ]);
  return {
    api: (path, init) => fetch(url + path, { ...init, signal: AbortSignal.timeout(7000) }),
    stop: async () => {
      if (child.exitCode === null) child.kill('SIGTERM');
      await stopped;
    },
  };
}
async function launch(center) {
  const response = await center.api('suite/trading', { method: 'POST', headers });
  const payload = await response.json();
  assert.equal(response.status, 202, JSON.stringify(payload));
  console.log(`BATCH ${payload.id}`);
  return payload.id;
}
const status = (id) =>
  JSON.parse(execFileSync(process.execPath, [cli, 'status', id, ...args], { encoding: 'utf8' }));
const terminal = (id) =>
  waitFor(() => {
    try {
      const current = status(id);
      return !['queued', 'launching', 'running'].includes(current.status) ? current : undefined;
    } catch (error) {
      // Dispatch is acknowledged before the child's first atomic report write.
      if (!String(error.stderr ?? '').includes('操作失败')) throw error;
    }
  });

let center = await open();
try {
  const id = await launch(center);
  const occurrence = await waitFor(async () => {
    const { active } = await (await center.api('api')).json();
    if (active?.id === id && active.activeIndex === 0 && active.cases[2]?.testId === 'btc_pending')
      return active.cases[2].occurrence;
    if (active?.id === id && active.activeIndex > 0) throw Error('首例已完成，未调整队列。');
  });
  const result = await center.api(`next/${id}`, {
    method: 'POST',
    headers: { ...headers, 'x-pilot-next': '2', 'x-pilot-occurrence': occurrence },
  });
  assert.equal(result.status, 202, await result.text());
  await center.stop(); // Neither the browser nor the center service owns the Flutter child.
  const finished = await terminal(id);
  assert.equal(finished.status, 'passed');
  assert.equal(finished.coldStarts, 1);
  assert.deepEqual(
    finished.cases.map(({ testId }) => testId),
    ['btc_filled', 'btc_pending', 'deposit'],
  );
  console.log(`DETACHED_CENTER_QUEUE_PASS ${id} ${finished.cleanup}`);

  center = await open();
  const cancelled = await launch(center);
  await waitFor(async () => {
    const { active } = await (await center.api('api')).json();
    return active?.id === cancelled && active.status === 'running' && active.activeIndex === 0;
  });
  const cancel = await center.api(`cancel/${cancelled}`, { method: 'POST', headers });
  assert.equal(cancel.status, 202, await cancel.text());
  const cancelledReport = await terminal(cancelled);
  assert.match(cancelledReport.status, /^(cancelled|uncertain)$/);
  assert.equal(cancelledReport.cases[2].status, 'skipped');
  console.log(`DETACHED_CENTER_CANCEL_PASS ${cancelled} ${cancelledReport.status}`);

  const first = await launch(center);
  await waitFor(async () => (await (await center.api('api')).json()).active?.id === first);
  const enqueue = async (testId) => {
    const res = await center.api(`test/${testId}?suite=trading`, { method: 'POST', headers });
    assert.equal(res.status, 202);
    return (await res.json()).id;
  };
  const cliRun = (...params) =>
    JSON.parse(execFileSync(process.execPath, [cli, ...params, ...project], { encoding: 'utf8' }));
  const { id: pending, status: queued } = cliRun('run', '--test', 'deposit', '--suite', 'trading');
  assert.equal(queued, 'queued');
  assert.equal(cliRun('status', pending).status, 'queued');
  const removed = await enqueue('btc_pending');
  assert.deepEqual(
    (await (await center.api('api')).json()).queue.map(({ id }) => id),
    [pending, removed],
  );
  assert.equal(cliRun('cancel', removed).status, 'cancelled');
  assert.deepEqual(
    (await (await center.api('api')).json()).queue.map(({ id }) => id),
    [pending],
  );
  const firstReport = await terminal(first);
  assert.equal(firstReport.status, 'passed');
  await waitFor(async () =>
    (await (await center.api('api')).json()).history.some(({ id }) => id === pending),
  );
  const secondReport = await terminal(pending);
  assert.equal(secondReport.status, 'passed');
  assert.ok(secondReport.startedAt >= firstReport.finishedAt);
  assert.equal(secondReport.coldStarts, 1);
  assert.deepEqual(
    secondReport.cases.map(({ testId }) => testId),
    ['deposit'],
  );
  assert.equal((await center.api(`batch/${removed}`)).status, 404);
  console.log(`CENTER_BATCH_FIFO_PASS ${first} ${pending}`);
} finally {
  await center.stop();
}
