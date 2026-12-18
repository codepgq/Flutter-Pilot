import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  flutterScreenshotPolicy,
  recoverDebugReport,
  renderDebugReport,
  summarizeDebugBatch,
  summarizeDebugCaseForHtml,
} from '../src/testing/debug-report';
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

it('shows Web results and only links to captured failure logs', () => {
  const batch = {
    id: randomUUID(),
    status: 'failed',
    startedAt: 1,
    projectKey: 'demo',
    configHash: 'demo',
    device: 'browser',
    coldStarts: 0,
    cleanup: 'browser_confirmed',
    cases: (['failed', 'error', 'uncertain'] as const).map((status, i) => ({
      testId: 'web-' + i,
      status,
      occurrence: randomUUID(),
      skippedReason: 'test',
      ...(i === 0 ? { failureTrace: '1.jsonl' } : {}),
    })),
  } satisfies DebugBatchReport;
  const html = renderDebugReport(batch);
  expect(html).toContain('WEB / 批次报告');
  expect(html).toContain('2 / 1');
  expect(html).not.toContain('批次 App 冷启动');
  expect(html).toContain('href="1.jsonl"');
  expect(html).not.toContain('href="2.jsonl"');
  expect(renderDebugReport(batch, 2)).toContain('0 / 1');
});

it('keeps previews and capture failures across repeated HTML compaction without bloating the index', () => {
  const batch = {
    id: randomUUID(),
    startedAt: 1,
    status: 'failed',
    coldStarts: 1,
    cases: [
      { testId: 'first', status: 'skipped' },
      {
        testId: 'second',
        status: 'failed',
        run: { name: 'OTC', steps: [], assertions: [] },
        screenshots: [
          { status: 'saved', checkpoint: 'assertion', at: 1, file: '2.screen-1.png' },
          { status: 'unavailable', checkpoint: 'failure', at: 2, reason: 'UI_UNAVAILABLE' },
        ],
      },
    ],
  } as unknown as DebugBatchReport;
  batch.cases = batch.cases.map(summarizeDebugCaseForHtml);
  const html = renderDebugReport({ ...batch, cases: batch.cases.map(summarizeDebugCaseForHtml) });
  expect(html).toContain('src="2.screen-1.png"');
  expect(html).toContain('UI_UNAVAILABLE');
  expect(html).toContain('用例未执行');
  expect(summarizeDebugBatch(batch).cases[1].screenshots).toBeUndefined();
});

it('keeps unmasked screenshots out of batches with secret inputs, even for explicit captures', () => {
  const scenes = [{}, { actions: [{ inputs: { pin: { secret: true } } }] }];
  for (const mode of [undefined, true, 'failure', 'case_end'] as const)
    expect(flutterScreenshotPolicy(mode, scenes)).toBe(false);
  expect(flutterScreenshotPolicy(undefined, [])).toBe(true);
  expect(flutterScreenshotPolicy(false, [])).toBe(false);
  expect(flutterScreenshotPolicy('failure', [])).toBe('failure');
});
