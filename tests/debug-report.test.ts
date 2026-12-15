import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { recoverDebugReport, summarizeDebugBatch } from '../src/testing/debug-report';
import type { DebugBatchReport } from '../src/testing/debug-runner';

it('reads persisted cases after a crash without relying on position alone or inferring completion', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pilot-recover-'));
  try {
    const snapshot: DebugBatchReport = {
      id: randomUUID(),
      status: 'running',
      startedAt: 1,
      activeIndex: 0,
      projectKey: 'example',
      configHash: 'example',
      device: 'isolated',
      coldStarts: 1,
      cases: ['buy', 'deposit', 'buy'].map((testId) => ({
        testId,
        occurrence: randomUUID(),
        status: 'skipped',
      })),
    };
    const [buy, deposit, repeat] = snapshot.cases;
    await writeFile(join(dir, '1.json'), JSON.stringify({ ...buy, status: 'running' }));
    await writeFile(join(dir, '2.json'), '{');
    // A reordered case can have the same definition ID, but never the same execution identity.
    await writeFile(join(dir, '3.json'), JSON.stringify({ ...buy, status: 'passed' }));
    const result = await recoverDebugReport(dir, snapshot);
    expect(result.status).toBe('running');
    expect(result.cleanup).toBeUndefined();
    expect(result.cases).toEqual([{ ...buy, status: 'running' }, deposit, repeat]);
    expect(snapshot.cases[0].status).toBe('skipped');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('keeps a 2000-case batch index within the reader budget while retaining the active case details', () => {
  const detail = {
    runId: randomUUID(),
    name: '资产查询',
    status: 'passed',
    durationMs: 2300,
    cleanup: { status: 'completed' },
    steps: Array.from({ length: 40 }, (_, i) => ({
      path: 'Assets path '.repeat(16) + i,
      status: 'completed',
      durationMs: 45,
    })),
    assertions: [{ id: 'asset', status: 'passed' }],
  };
  const batch = {
    cases: Array.from({ length: 2000 }, (_, i) => ({
      testId: 'assets',
      occurrence: randomUUID(),
      status: 'passed',
      run: { ...detail, runId: String(i) },
    })),
  } as unknown as DebugBatchReport;
  const compact = summarizeDebugBatch(batch, 1999);
  expect(Buffer.byteLength(JSON.stringify(compact))).toBeLessThan(8 * 1024 * 1024);
  expect(compact.cases).toHaveLength(2000);
  expect(compact.cases[0].run).toMatchObject({
    durationMs: 2300,
    cleanup: { status: 'completed' },
    steps: [],
  });
  expect(compact.cases[1999]).toBe(batch.cases[1999]);
  expect(batch.cases[0].run?.steps).toHaveLength(40);
});
