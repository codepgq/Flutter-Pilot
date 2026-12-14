import { cp, mkdtemp, readFile, writeFile, rm, access } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect, afterEach } from 'vitest';
import {
  autoMigrateTests,
  debugSelection,
  executionContextHash,
  freezeDebugDefinition,
  migrateTests,
  readDebugDefinitions,
  readDebugProject,
  updateDebugDefinitions,
  saveTestCase,
  type DebugBatchReport,
} from '../src/testing/debug-runner';
import { createFlowIndex } from '../src/testing/flow';
import { hasDebugSuites, TestStore } from '../src/testing/store';
import { hash } from '../src/scene-files';
const roots: string[] = [];
async function fixture() {
  const workspace = await mkdtemp(join(tmpdir(), 'pilot-test-library-'));
  roots.push(workspace);
  const root = join(workspace, '.flutter-pilot');
  await cp('examples/flutter/.flutter-pilot', root, {
    recursive: true,
    filter: (path) => !/(reports|local.json|cache)$/.test(path),
  });
  await cp('examples/flutter/lib/pilot_debug_example.dart', join(workspace, 'lib/pilot_debug_example.dart'));
  return { root, workspace, file: join(root, 'tests.json'), index: join(root, 'tests/index.json') };
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
it('migrates once, checks conflicts, validates suite references and preserves a rollback copy', async () => {
  const { workspace, root, file, index } = await fixture();
  const original = await readFile(file, 'utf8');
  const before = await readDebugProject(workspace);
  await migrateTests(workspace, 'preview');
  await expect(access(index)).rejects.toThrow();
  expect(await autoMigrateTests(workspace)).toBeUndefined();
  expect(await hasDebugSuites(root)).toBe(true);
  expect(await readDebugProject(workspace)).toEqual(before);
  const first = await readDebugDefinitions(workspace);
  const document = JSON.parse(first.tests.raw);
  const patch = {
    file: 'tests.json',
    revision: first.tests.revision,
    raw: JSON.stringify({ ...document, tests: [] }),
  };
  await expect(updateDebugDefinitions(workspace, patch)).rejects.toMatchObject({ code: 'INVALID_SUITE' });
  document.tests[0].name = 'edited';
  patch.raw = JSON.stringify(document);
  const writes = await Promise.allSettled([
    updateDebugDefinitions(workspace, patch),
    updateDebugDefinitions(workspace, patch),
  ]);
  expect(writes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(writes.find((r) => r.status === 'rejected')?.reason.code).toBe('EDIT_CONFLICT');
  expect(await readFile(file, 'utf8')).toEqual(original);
  const result = await migrateTests(workspace, 'rollback');
  expect(result).toHaveProperty('backup');
  await autoMigrateTests(workspace);
  expect(new TestStore(root).file).toBe(file);
});
it('maps unique legacy action IDs and reports unresolved migrations without publishing partial files', async () => {
  const { workspace, file, root, index } = await fixture();
  await rm(join(root, 'suites.json'));
  const value = {
    version: 1,
    tests: [
      {
        id: 'old',
        name: 'Old',
        workflowId: 'absent',
        expect: { http: [{ id: 'r', match: { method: 'POST' } }] },
      },
    ],
  };
  await writeFile(file, JSON.stringify(value));
  expect(await autoMigrateTests(workspace)).toMatch(/workflowId.*Agent/);
  await expect(access(index)).rejects.toThrow();
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(value);
  value.tests[0].workflowId = 'fill';
  await writeFile(file, JSON.stringify(value));
  expect(await autoMigrateTests(workspace)).toBeUndefined();
  expect(await hasDebugSuites(root)).toBe(false);
  expect((await new TestStore(root).read()).tests[0].action).toEqual({
    sceneId: 'debug_actions',
    actionId: 'fill',
  });
});
it('invalidates report rows and shared steps when an action changes without editing the case', async () => {
  const { workspace, root } = await fixture();
  await migrateTests(workspace, 'apply');
  const project = await readDebugProject(workspace);
  const test = project.tests.tests[0];
  const suite = project.config.suites[0].id;
  const { cases } = debugSelection(project.config, project.tests, { testId: test.id, suite });
  const { snapshot } = await freezeDebugDefinition(project, cases);
  const flow = await createFlowIndex(project);
  try {
    flow.reports([
      {
        id: 'batch',
        suiteId: suite,
        status: 'passed',
        cases: [
          {
            testId: test.id,
            status: 'passed',
            caseHash: hash(JSON.stringify(test)),
            sceneHash: hash(JSON.stringify(snapshot.scenes)),
            contextHash: executionContextHash(project.config, suite, test.id),
            screenshots: [{ status: 'saved' }, { status: 'unavailable' }],
          },
        ],
      },
    ] as DebugBatchReport[]);
    const group = test.action.sceneId;
    const detail = await flow.get({ test: test.id, expand: 0 });
    expect(detail.selected).toMatchObject({ stale: false, screenshots: 1 });
    expect(detail.nodes[1].detail).not.toContain('symbol');
    const file = join(root, detail.actions[0].source);
    const action = JSON.parse(await readFile(file, 'utf8'));
    await writeFile(file, JSON.stringify({ ...action, name: 'Changed' }));
    await expect.poll(async () => (await flow.get({ group })).nodes[0].totals.stale).toBe(1);
    expect((await flow.get({})).rows[0].stale).toBe(true);
    expect((await flow.get({ test: test.id })).selected?.stale).toBe(true);
  } finally {
    flow.close();
  }
});
it('returns a reusable document revision even when the submitted field order differs', async () => {
  const { workspace } = await fixture();
  await migrateTests(workspace, 'apply');
  const { tests } = await readDebugDefinitions(workspace);
  const doc = JSON.parse(tests.raw);
  const saved = await updateDebugDefinitions(workspace, {
    file: 'tests.json',
    revision: tests.revision,
    raw: JSON.stringify({ tests: doc.tests, version: doc.version }),
  });
  expect(saved.revision).toBe((await readDebugDefinitions(workspace)).tests.revision);
});
it('combines shared paths, paginates and refreshes edits without exposing inputs or stale results', async () => {
  const { workspace, root, file, index } = await fixture();
  const source = JSON.parse(await readFile(file, 'utf8'));
  const sample = source.tests[0];
  for (let i = 0; i < 1000; i++)
    source.tests.push({
      ...sample,
      id: 'sample' + i,
      groupId: 'business',
      tags: ['order-' + i],
      inputs: { ...sample.inputs, symbol: 'secret-placeholder' },
    });
  await writeFile(file, JSON.stringify(source));
  expect(await autoMigrateTests(workspace)).toBeUndefined();
  const flow = await createFlowIndex(await readDebugProject(workspace));
  try {
    expect((await flow.get({ search: 'order-999' })).total).toBe(1);
    const view = await flow.get({ group: 'business' });
    expect(view.rows.length).toBe(50);
    expect(view.nodes[0].count).toBe(1000);
    expect(view.nodes.length).toBeLessThanOrEqual(100);
    const detail = await flow.get({ test: 'sample1', expand: 0 });
    expect(detail.actions.length).toBeGreaterThan(0);
    expect(JSON.stringify(detail)).not.toContain('secret-placeholder');
    flow.reports([
      { id: 'batch', cases: [{ testId: 'sample1', status: 'failed', caseHash: detail.selected?.digest }] },
    ] as DebugBatchReport[]);
    expect((await flow.get({ test: 'sample1' })).selected?.stale).toBe(false);
    flow.reports(
      ['first', 'second'].map((suiteId, i) => ({
        suiteId,
        id: suiteId,
        cases: [{ testId: 'sample1', occurrence: 'run' + i, status: i ? 'passed' : 'failed' }],
      })) as DebugBatchReport[],
    );
    expect((await flow.get({ test: 'sample1', suite: 'second' })).selected?.status).toBe('passed');
    expect(
      (await flow.get({ test: 'sample1', suite: 'first', occurrence: 'run1' })).selected?.batch,
    ).toBeUndefined();
    flow.reports([
      { id: 'batch', cases: [{ testId: 'sample1', status: 'failed', caseHash: detail.selected?.digest }] },
    ] as DebugBatchReport[]);
    const manifest = JSON.parse(await readFile(index, 'utf8'));
    const resource = join(
      root,
      'tests/cases',
      manifest.cases.find((item: { id: string }) => item.id === 'sample1').file,
    );
    const value = JSON.parse(await readFile(resource, 'utf8'));
    value.name = 'New name';
    await writeFile(resource, JSON.stringify(value));
    await expect
      .poll(async () => (await flow.get({ test: 'sample1' })).selected?.stale, { timeout: 5000 })
      .toBe(true);
    await writeFile(resource, '{');
    await expect(new TestStore(root).read()).rejects.toMatchObject({ code: 'INVALID_TEST_FILE' });
  } finally {
    flow.close();
  }
}, 30000);

it('merges independent resource revisions and rejects stale edits to the same resource', async () => {
  const { workspace } = await fixture();
  await migrateTests(workspace, 'apply');
  const { tests } = await readDebugDefinitions(workspace);
  const rows = JSON.parse(tests.raw).tests;
  const patches = [0, 1].map((i) => ({
    file: 'tests.json',
    resourceId: rows[i].id,
    revision: tests.revisions![i],
    raw: JSON.stringify({ ...rows[i], name: 'concurrent' + i }),
  }));
  await Promise.all(patches.map((patch) => updateDebugDefinitions(workspace, patch)));
  await expect(updateDebugDefinitions(workspace, patches[0])).rejects.toMatchObject({
    code: 'EDIT_CONFLICT',
  });
  const result = await readDebugProject(workspace);
  expect(result.tests.tests.slice(0, 2).map((t) => t.name)).toEqual(['concurrent0', 'concurrent1']);
});
it('reports duplicate ids before publishing resources', async () => {
  const { file, workspace, index } = await fixture();
  const doc = JSON.parse(await readFile(file, 'utf8'));
  doc.tests.push(doc.tests[0]);
  await writeFile(file, JSON.stringify(doc));
  expect(await autoMigrateTests(workspace)).toMatch(/重复.*Agent/);
  await expect(access(index)).rejects.toThrow();
});
it('preserves upstream identity across pages and aggregates step results independently of case results', async () => {
  const { workspace, file } = await fixture();
  const doc = JSON.parse(await readFile(file, 'utf8'));
  const test = doc.tests[0];
  test.groupId = 'long';
  test.steps.push(...Array.from({ length: 110 }, (_, i) => ({ id: 'step' + i, runtime: 'hot_reload' })));
  await writeFile(file, JSON.stringify(doc));
  const flow = await createFlowIndex(await readDebugProject(workspace));
  try {
    const first = await flow.get({ group: 'long' });
    const next = await flow.get({ group: 'long', page: 100 });
    expect(next.nodes[0].previous?.index).toBe(99);
    expect(next.nodes[0].ancestors).toContain(first.nodes[99].identity);
    flow.reports([
      {
        id: 'batch',
        cases: [
          {
            testId: test.id,
            caseHash: first.rows[0].digest,
            status: 'failed',
            run: {
              steps: [
                { path: 'fill/step', status: 'completed' },
                { path: 'confirm/first', status: 'uncertain' },
                { path: 'confirm/second', status: 'skipped' },
                { path: 'step0', status: 'failed' },
              ],
              events: [],
              assertions: [],
            },
          },
        ],
      },
    ] as unknown as DebugBatchReport[]);
    const result = await flow.get({ group: 'long' });
    expect(result.nodes[0].totals.completed).toBe(1);
    expect(result.nodes.find((node) => node.key === 'confirm')?.totals.uncertain).toBe(1);
    expect(result.nodes.find((node) => node.key === 'step0')?.totals.failed).toBe(1);
  } finally {
    flow.close();
  }
});

it('refreshes cached case files, searches references and tags, and filters history statistics', async () => {
  const { root, workspace, index } = await fixture();
  await migrateTests(workspace, 'apply');
  const first = await createFlowIndex(workspace);
  const sample = (await first.current()).tests.tests[0];
  const suite = (await first.get({ test: sample.id })).selected!.suites[0];
  first.close();
  const manifest = JSON.parse(await readFile(index, 'utf8'));
  const file = join(root, 'tests/cases', manifest.cases[0].file);
  const value = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify({ ...value, name: '查找更新后的标签', tags: ['混合Test'] }));
  const second = await createFlowIndex(workspace);
  try {
    expect((await second.get({ search: '混合TEST' })).rows[0].name).toBe('查找更新后的标签');
    for (const search of [suite, sample.action.actionId, sample.action.sceneId]) {
      expect((await second.get({ search })).rows.some((row) => row.id === sample.id)).toBe(true);
    }
    const rev = (await new TestStore(root).page(0, 1)).revisions[0];
    await saveTestCase(workspace, { ...value, name: '第二次更新' }, rev);
    await expect.poll(async () => (await second.get({ search: '第二次更新' })).total).toBe(1);
    expect((await second.get({ search: '混合TEST' })).total).toBe(0);
    second.reports(
      ['passed', 'failed', 'cancelled'].map((status, i) => ({
        id: 'batch' + i,
        suiteId: i ? 'other' : suite,
        status,
        cases: [{ testId: sample.id, status, run: { durationMs: 100 + i * 100 } }],
      })) as unknown as DebugBatchReport[],
    );
    expect((await second.get({ test: sample.id })).selected?.statistics).toEqual({
      completed: 2,
      passed: 1,
      averageMs: 150,
    });
    expect((await second.get({ test: sample.id, suite })).selected?.statistics).toEqual({
      completed: 1,
      passed: 1,
      averageMs: 100,
    });
  } finally {
    second.close();
  }
});
