import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { recoverDebugReport } from '../src/testing/debug-report';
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
