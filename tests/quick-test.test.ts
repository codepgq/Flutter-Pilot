import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  canContinue,
  caseProgress,
  confirmed,
  businessPicker,
  pickerSelection,
  runQuickTest,
  quickRevision,
  quickTimeline,
  quickGroups,
  quickPlan,
  saveBusinessSuites,
  renderQuickReport,
} from '../src/testing/quick-test';
import { batchSubset } from '../src/testing/business-selection';
import {
  listTestDefinitions,
  readDebugProject,
  debugSelection,
  type DebugBatchReport,
} from '../src/testing/debug-runner';
it('uses the explicit suite order without automatically running unrelated special cases', () => {
  expect(quickPlan(undefined, ['only'])).toEqual(['only']);
  expect(quickPlan('{"suites":["a","b"]}', ['b', 'special', 'a'])).toEqual(['a', 'b']);
  for (const raw of [undefined, '{"suites":[]}', '{"suites":["a","a"]}', '{"suites":["missing"]}'])
    expect(() => quickPlan(raw, ['a', 'b'])).toThrow();
});
it('validates the shipped quick-test example against the production schema', async () => {
  const raw = await readFile('resources/testing/docs/example/quick-test.json', 'utf8');
  expect(quickGroups(raw, ['navigation_smoke'])).toEqual({
    business: ['navigation_smoke'],
    selfCheck: [],
    all: ['navigation_smoke'],
  });
});
it('saves selected business suites in order and rejects stale or overlapping selections', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pilot-quick-'));
  const file = join(root, 'quick-test.json');
  const available = ['assets', 'orders', 'startup', 'special'];
  try {
    await saveBusinessSuites(root, undefined, available, ['orders']);
    expect(quickPlan(await readFile(file, 'utf8'), available)).toEqual(['orders']);
    const raw = JSON.stringify({ suites: ['orders'], selfCheck: ['startup'] });
    await writeFile(file, raw);
    await expect(saveBusinessSuites(root, raw, available, ['startup'])).rejects.toThrow(/重复/);
    await expect(saveBusinessSuites(root, raw, available, [])).rejects.toThrow(/至少/);
    await saveBusinessSuites(root, raw, available, ['orders', 'assets']);
    await expect(saveBusinessSuites(root, raw, available, ['special'])).rejects.toThrow(/已更改/);
    expect(quickPlan(await readFile(file, 'utf8'), available, 'all')).toEqual([
      'startup',
      'orders',
      'assets',
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
it('requires completed cases and confirmed cleanup', () => {
  const report = {
    status: 'passed',
    cases: [{ status: 'passed' }],
    cleanup: 'simulator_confirmed',
  } as DebugBatchReport;
  expect(confirmed(report)).toBe(true);
  expect(confirmed({ ...report, cleanup: 'unconfirmed' })).toBe(false);
  expect(confirmed({ ...report, cleanupFailures: ['error'] })).toBe(false);
  expect(confirmed({ ...report, cases: [] })).toBe(false);
  expect(confirmed({ ...report, status: 'uncertain' })).toBe(false);
});
it('distinguishes repeated executions from unique cases and escapes failure text', () => {
  const html = renderQuickReport(
    [
      {
        suite: 'suite',
        status: 'failed',
        cases: [
          { testId: 'a', status: 'passed' },
          { testId: 'a', status: 'failed' },
        ],
      },
    ],
    ['special'],
    '<script>alert(42)</script>',
  );
  expect(html).toContain('1 / 2 次执行通过 · 1 条不同用例');
  expect(html).toContain('special');
  expect(html).toContain('&lt;script&gt;alert(42)&lt;/script&gt;');
  expect(html).not.toContain('<script>alert(42)</script>');
});
it('keeps business as default and gates the combined plan on configured checks', () => {
  const raw = JSON.stringify({ suites: ['orders'], functional: ['network', 'storage'] });
  const legacy = JSON.stringify({ suites: ['orders'], selfCheck: ['network', 'storage'] });
  const available = ['orders', 'storage', 'network', 'special'];
  expect(quickPlan(raw, available)).toEqual(['orders']);
  expect(quickPlan(raw, available, 'selfCheck')).toEqual(['network', 'storage']);
  expect(quickPlan(raw, available, 'all')).toEqual(['network', 'storage', 'orders']);
  expect(quickPlan(legacy, available, 'all')).toEqual(quickPlan(raw, available, 'all'));
  expect(() =>
    quickPlan('{"suites":["orders"],"functional":["network"],"selfCheck":["storage"]}', available),
  ).toThrow(/只能配置一个/);
  expect(() => quickPlan('{"suites":["orders"]}', available, 'all')).toThrow(/functional/);
  expect(() => quickPlan('{"suites":["orders"],"selfCheck":["orders"]}', available)).toThrow(/重复/);
});
it('separates self-check counts from unstarted business cases', () => {
  const html = renderQuickReport(
    [
      {
        suite: 'probe',
        stage: 'selfCheck',
        status: 'failed',
        cases: [
          { testId: 'a', status: 'passed' },
          { testId: 'a', status: 'failed' },
        ],
      },
      { suite: 'order', stage: 'business', status: 'skipped', cases: [{ testId: 'b', status: 'skipped' }] },
    ],
    [],
    '停止',
    'all',
  );
  expect(html).toContain('功能验证</h2><strong>1 / 2');
  expect(html).toContain('业务测试</h2><strong>0 / 1');
});

it('keeps repeated executions distinct and continues after a clean failure', () => {
  const report = {
    status: 'failed',
    cleanup: 'machine_confirmed',
    activeIndex: 1,
    cases: [
      {
        testId: 'probe',
        status: 'failed',
        run: {
          cleanup: { status: 'completed' },
          durationMs: 1250,
          failure: { code: 'ASSERTION_FAILED', message: '<缺少响应>' },
        },
      },
      { testId: 'probe', status: 'skipped' },
    ],
  } as DebugBatchReport;
  const cases = caseProgress(
    [
      { testId: 'probe', status: 'pending' },
      { testId: 'probe', status: 'pending' },
    ],
    report,
    false,
  );
  expect(cases.map((item) => item.status)).toEqual(['failed', 'running']);
  expect(cases[0].reason).toContain('缺少响应');
  expect(canContinue(report)).toBe(false);
  report.cases[1].status = 'passed';
  expect(canContinue(report)).toBe(true);
  expect(confirmed(report)).toBe(false);
  const html = renderQuickReport(
    [{ suite: 'probe', status: 'failed', cases: caseProgress(cases, report, true) }],
    [],
    '完成',
    'business',
    63200,
  );
  expect(html).toContain('总耗时 1 分 3.2 秒');
  expect(html).toContain('1.3 秒');
  expect(html).toContain('ASSERTION_FAILED · &lt;缺少响应&gt;');
  expect(canContinue({ ...report, cleanup: 'unconfirmed' })).toBe(false);
  expect(canContinue({ ...report, status: 'cancelled' })).toBe(false);
});

it('preserves suite fixtures and report offsets when business suites share a batch', () => {
  const config = {
    suites: ['first', 'second'].map((id) => ({ id, commonScenes: [id], cases: ['shared'] })),
  } as Parameters<typeof debugSelection>[0];
  const tests = { tests: [{ id: 'shared' }] } as Parameters<typeof debugSelection>[1];
  const suiteIds = ['second', 'first'];
  const { cases } = debugSelection(config, tests, { suiteIds });
  expect(cases.map((item) => [item.suiteId, item.commonScenes])).toEqual([
    ['second', ['second']],
    ['first', ['first']],
  ]);
  expect(() => debugSelection(config, tests, { suiteIds: ['first', 'missing'] })).toThrow();
  const html = renderQuickReport(
    suiteIds.map((suite, offset) => ({
      suite,
      offset,
      status: 'passed',
      file: '/batch/report.html',
      cases: [{ testId: 'shared', status: 'passed' as const }],
    })),
    [],
    '完成',
    'business',
  );
  expect(html).toContain('/batch/1.html');
  expect(html).toContain('/batch/2.html');
});

it('renders only screenshots from the correct merged-suite position', () => {
  const shot = { status: 'saved', checkpoint: 'assertion', at: 1, runId: 'run' } as const;
  const html = renderQuickReport(
    [
      {
        suite: 'second',
        status: 'passed',
        offset: 2,
        file: '/tmp/demo/report.html',
        cases: [{ testId: 'repeat', status: 'passed' }],
        details: [
          {
            testId: 'repeat',
            occurrence: 'case3',
            status: 'passed',
            screenshots: [
              { ...shot, file: '3.screen-1.png' },
              { ...shot, file: '3.screen-2.png' },
              { ...shot, file: '1.screen-1.png' },
            ],
          },
        ],
      },
    ],
    [],
    '',
  );
  expect(html).toContain('src="file:///tmp/demo/3.screen-1.png"');
  expect(html).toContain('共 2 张');
  expect(html.match(/class="photo"/g)).toHaveLength(1);
  expect(html).not.toContain('1.screen-1.png');
});

it('searches diagnostics across batches without mixing up repeated case files', () => {
  const rows = ['probe', 'orders'].map((suite, index) => ({
    suite,
    stage: index === 0 ? ('selfCheck' as const) : ('business' as const),
    status: 'failed',
    file: `/tmp/${suite}/report.html`,
    offset: 0,
    startup: { validationMs: 100 },
    coldStarts: 1,
    cases: [{ testId: 'repeat', status: 'failed' as const, durationMs: 3100 }],
    details: [
      {
        testId: 'repeat',
        suiteId: suite,
        occurrence: suite,
        status: 'failed',
        run: {
          name: 'Repeat',
          status: 'failed',
          startedAt: 5,
          durationMs: 3100,
          failure: { code: 'TIMEOUT', message: `${suite} <failed>` },
          steps: [
            {
              status: 'failed',
              tool: 'wait_for_widget',
              path: 'check',
              target: `${suite}-key`,
              startedAt: 10,
            },
          ],
        },
      },
    ] as DebugBatchReport['cases'],
  }));
  const html = renderQuickReport(rows, [], '未通过', 'all', 6500);
  expect(html).toContain('type="search"');
  expect(html).toContain('批次启动耗时');
  expect(html).toContain('执行时间线');
  const articles = html.split('<article id="case-').slice(1);
  expect(articles).toHaveLength(2);
  for (const [i, row] of rows.entries()) {
    expect(articles[i]).toContain(`TIMEOUT · ${row.suite} &lt;failed&gt;`);
    expect(articles[i]).toContain(`${row.suite}-key`);
    expect(articles[i]).toContain(`href="file:///tmp/${row.suite}/1.jsonl"`);
    expect(articles[i]).not.toContain(`file:///tmp/${rows[1 - i].suite}/`);
  }
});

it('keeps the shared report layout on startup errors without presenting a fake execution', () => {
  const html = renderQuickReport([], [], '设备未连接', 'business', 16);
  expect(html).toContain('设备未连接');
  expect(html).toContain('class="stats"');
  expect(html).not.toContain('<article id="case-');
  expect(html).not.toContain('type="search"');
});

it('keeps the picker usable with a missing launch file, stale suites and ungrouped tests', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'pilot-picker-'));
  try {
    const root = join(workspace, '.flutter-pilot');
    await cp('resources/testing/docs/example/tests', join(root, 'tests'), { recursive: true });
    await expect(readDebugProject(workspace)).rejects.toThrow(/pilot_debug.dart/);
    const missing = await runQuickTest(workspace, 'unused', randomUUID());
    expect(missing.passed).toBe(false);
    expect(await readFile(missing.file, 'utf8')).toContain('pilot_debug.dart');
    const library = await listTestDefinitions(workspace, 0);
    await mkdir(join(workspace, 'lib'));
    await writeFile(join(workspace, 'lib/pilot_debug.dart'), 'void main(){}');
    const revision = quickRevision(undefined, library.suites);
    await writeFile(join(root, 'quick-test.json'), '{"suites":["navigation_smoke"]}');
    const stale = await runQuickTest(workspace, 'unused', randomUUID(), 'business', revision);
    expect(stale.message).toContain('保存后批次或选择已更改');
    expect(await readFile(stale.file, 'utf8')).toContain('未启动测试');
    const example = await readFile('resources/testing/docs/example/quick-test-partial.json', 'utf8');
    expect(
      quickTimeline(
        { config: library, tests: library },
        quickGroups(example, ['navigation_smoke']),
        'business',
      )[0].cases.map((c) => c.testId),
    ).toEqual(['help_mocked']);
    const picker = businessPicker(library, '{"suites":["removed","navigation_smoke"]}');
    expect(picker.warning).toContain('removed');
    expect(picker.ungrouped.map((t) => t.testId)).toEqual(['help_visible']);
    expect(picker.batches[0].cases[0].selected).toBe(true);
    expect(() => pickerSelection(picker, [{ suite: 'navigation_smoke', keys: ['help_visible'] }])).toThrow();
    expect(() => pickerSelection(picker, [{ suite: 'removed', keys: ['help_mocked'] }])).toThrow();
    expect(businessPicker(library).revision).not.toEqual(picker.revision);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
it('round trips partial business runs with repeated IDs, suite fixtures, functional isolation and worker validation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pilot-picker-'));
  try {
    const suites = [
      { id: 'pre', cases: ['one'] },
      {
        id: 'a',
        commonScenes: ['env'],
        cases: ['shared', { testId: 'shared', fixture: 'alternate' }, 'one'],
      },
      { id: 'b', cases: ['shared'] },
    ];
    const library = {
      suites,
      tests: [
        { id: 'shared', name: '共享' },
        { id: 'one', name: '其他' },
      ],
    } as unknown as Parameters<typeof businessPicker>[0];
    const raw = '{"suites":["b","a"],"functional":["pre"]}';
    await writeFile(join(root, 'quick-test.json'), raw);
    const picker = businessPicker(library, raw);
    expect(picker.batches.map((b) => b.id)).toEqual(['b', 'a']);
    const selection = pickerSelection(picker, [
      { suite: 'a', keys: ['shared#2'] },
      { suite: 'b', keys: ['shared'] },
    ]);
    const ids = suites.map((s) => s.id);
    await saveBusinessSuites(root, raw, ids, selection.suites, selection.filters);
    const saved = await readFile(join(root, 'quick-test.json'), 'utf8');
    const groups = quickGroups(saved, ids);
    expect(groups.filters).toEqual([{ suite: 'a', keys: ['shared#2'] }]);
    expect(businessPicker(library, saved).batches[1].cases.map((c) => c.selected)).toEqual([
      false,
      true,
      false,
    ]);
    const timeline = quickTimeline({ config: library, tests: library }, groups, 'all');
    expect(timeline.map((s) => [s.suite, s.cases.length])).toEqual([
      ['pre', 1],
      ['b', 1],
      ['a', 1],
    ]);
    const subset = batchSubset([library.suites[2], library.suites[1]], groups.filters);
    const config = library as unknown as Parameters<typeof debugSelection>[0];
    const tests = library as unknown as Parameters<typeof debugSelection>[1];
    const args = { suiteIds: groups.business, subset: JSON.parse(JSON.stringify(subset)) };
    expect(debugSelection(config, tests, args).cases).toMatchObject([
      { suiteId: 'b', testId: 'shared' },
      { suiteId: 'a', testId: 'shared', fixture: 'alternate', commonScenes: ['env'] },
    ]);
    expect(() =>
      debugSelection(config, tests, { ...args, subset: { ...args.subset, masks: ['1', '000'] } }),
    ).toThrow();
    config.suites[1].cases.pop();
    expect(() => debugSelection(config, tests, args)).toThrow(/已更改/);
    expect(() =>
      quickTimeline(
        { config: library, tests: library },
        { ...groups, filters: [{ suite: 'a', keys: ['gone'] }] },
        'business',
      ),
    ).toThrow(/失效/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
