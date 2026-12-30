import { ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SceneStore } from '../src/scenes';
import { validateSceneDocument } from '../src/scene-model';
import * as client from '../src/testing/debug-client';
import * as runner from '../src/testing/debug-runner';
import { candidates, explore, pageState, type Adapter, type Recorder } from '../src/testing/monkey/engine';
import {
  monkeyProfile,
  resolveMonkeyProfile,
  type Observation,
  type Trace,
} from '../src/testing/monkey/model';
import { adapt, focusScene } from '../src/testing/monkey/runtime';
import {
  controlMonkey,
  exportMonkeyCase,
  getMonkeyRun,
  monkeyEvidence,
  monkeyReportResource,
  preflightMonkey,
  runMonkeyWorker,
  startMonkey,
} from '../src/testing/monkey/service';
import { formatDuration } from '../src/testing/quick-modes';

const verify = { sceneId: 'ui', actionId: 'verify' };
const screen: Observation = {
  elements: [
    {
      type: 'button',
      testId: 'submit',
      selector: { source: 'web', ref: 'temporary' },
      actions: ['tap'],
      enabled: true,
      actionable: true,
    },
  ],
};
const profile = monkeyProfile.parse({
  id: 'fixture',
  name: 'Fixture',
  runtime: 'web',
  mode: 'stress',
  verify,
  webAssets: ['/'],
  limits: { maxSteps: 2 },
});
function fixture(patch: Partial<Adapter> = {}): Adapter {
  return {
    observe: async () => screen,
    capabilities: new Set(['tap']),
    perform: async () => ({ ok: true }),
    diagnostics: () => [],
    ...patch,
  };
}
const recorder = (): Recorder => ({
  trace: async () => {},
  checkpoint: async () => {},
  control: async () => 'run',
});

describe('Monkey step boundaries', () => {
  it.each(['unavailable', 'entered', 'blocked', 'uncertain'] as const)(
    'journals a Scene focus only after its precondition, outcome %s',
    async (outcome) => {
      const target = { source: 'web' as const, testId: 'submit' };
      const entry = { action: { sceneId: 'ui', actionId: 'enter' }, verify };
      const scene = validateSceneDocument({
        version: 1,
        activeSceneId: null,
        scenes: [
          {
            id: 'ui',
            name: 'Fixture',
            httpRules: [],
            wsRules: [],
            targets: { submit: target },
            actions: [
              {
                id: 'enter',
                name: 'Enter',
                steps: [
                  { id: 'start', type: 'wait_for_widget', target: 'submit', state: 'visible' },
                  { id: 'go', type: 'tap', target: 'submit' },
                  { id: 'later', type: 'tap', target: 'submit' },
                ],
              },
              {
                id: 'verify',
                name: 'Verify',
                steps: [{ id: 'end', type: 'wait_for_widget', target: 'submit', state: 'visible' }],
              },
            ],
          },
        ],
      });
      const execute = vi.fn(async (tool: string) => {
        if (outcome === 'unavailable' || (outcome === 'blocked' && execute.mock.calls.length === 5))
          return { ok: false, code: 'WAIT_TIMEOUT' };
        if (outcome === 'uncertain' && tool === 'tap')
          return { ok: false, dispatched: true, code: 'NOT_FOUND' };
        return { ok: true };
      });
      const journal = { dispatch: vi.fn(async () => {}), confirm: vi.fn(async () => {}) };
      const action = focusScene(
        { ...profile, mode: 'planned', planning: { focus: [{ name: 'Detail', entry }] } },
        scene,
        execute,
      )!;
      const result = action(0, AbortSignal.timeout(5000), 2, journal);
      if (outcome === 'uncertain') await expect(result).rejects.toMatchObject({ uncertain: true });
      else
        await expect(result).resolves.toEqual({ result: outcome, steps: outcome === 'unavailable' ? 0 : 2 });
      const dispatched = outcome === 'unavailable' ? 0 : outcome === 'uncertain' ? 1 : 2;
      expect(journal.dispatch).toHaveBeenCalledTimes(dispatched);
      expect(journal.confirm).toHaveBeenCalledTimes(dispatched);
    },
  );
  it('keeps a nested steps-only override independent of saved duration', () => {
    const resolved = resolveMonkeyProfile(
      'web',
      { limits: { maxSteps: 10 } },
      { ...profile, limits: { durationSeconds: 10 } },
    );
    expect(resolved.limits).toEqual({ maxSteps: 10 });
  });
  it('verifies the observed entry before any input and preserves startup isolation failures', async () => {
    const perform = vi.fn(async () => ({ ok: true }));
    const adapter = fixture({ perform });
    const log = recorder();
    let fingerprint: string | undefined;
    log.start = {
      verified: async (receipt) => {
        expect(receipt.samples).toBe(3);
        expect(receipt.controls).toBe(1);
        expect(perform).not.toHaveBeenCalled();
        fingerprint = receipt.fingerprint;
      },
    };
    const auto = { ...profile, verify: undefined, start: 'observe' as const, limits: { maxSteps: 1 } };
    await explore(adapter, auto, 1, log, AbortSignal.timeout(5000));
    expect(perform).toHaveBeenCalledTimes(1);
    expect(fingerprint).toMatch(/^[a-f0-9]{24}$/);
    perform.mockClear();
    await expect(
      explore(
        fixture({ perform, diagnostics: () => [{ kind: 'EGRESS_BLOCKED', severity: 'environment' }] }),
        auto,
        1,
        log,
        AbortSignal.timeout(5000),
      ),
    ).rejects.toMatchObject({ code: 'EGRESS_BLOCKED' });
    expect(perform).not.toHaveBeenCalled();
  });

  it('stops on a dispatched edit even if its error would normally be safe to skip', async () => {
    const execute = vi.fn(async () => ({ ok: false, code: 'NOT_FOUND', dispatched: true }));
    const adapter = adapt(profile, {
      execute,
      inspect: async () => ({ elements: [{ ...screen.elements[0], actions: ['enter_text'] }] }),
    });
    await expect(explore(adapter, profile, 1, recorder(), AbortSignal.timeout(5000))).rejects.toMatchObject({
      uncertain: true,
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it('treats adapter uncertainty as terminal even alongside an environment event', async () => {
    const perform = vi.fn(async () => ({ ok: true }));
    const adapter = fixture({
      perform,
      diagnostics: () => [
        { kind: 'MISSING_MOCK', severity: 'environment' },
        { kind: 'UNKNOWN', severity: 'uncertain' },
      ],
    });
    await expect(explore(adapter, profile, 1, recorder(), AbortSignal.timeout(5000))).rejects.toMatchObject({
      code: 'UNKNOWN',
      uncertain: true,
    });
    expect(perform).not.toHaveBeenCalled();
  });
  it('checks cancellation before a replay reset, not just before ordinary inputs', async () => {
    const log = recorder();
    let checks = 0;
    log.control = async () => (++checks === 1 ? 'run' : 'cancel');
    const recover = vi.fn(async () => {});
    const reset: Trace = {
      step: 1,
      at: 1,
      before: pageState(screen),
      status: 'executed',
      action: { tool: 'scene_reset', identity: 'verified-reset' },
    };
    await expect(
      explore(fixture({ recover }), profile, 1, log, AbortSignal.timeout(5000), {
        issue: 'absent',
        strict: true,
        steps: [reset],
      }),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(recover).not.toHaveBeenCalled();
  });
  it('does not treat time spent paused as a visual stall', async () => {
    const log = recorder();
    let checks = 0;
    log.control = async () => (++checks === 3 ? 'pause' : 'run');
    const kinds = new Set<string>();
    log.checkpoint = async (_graph, issues) => {
      for (const row of issues) kinds.add(row.kind);
    };
    await explore(
      fixture({ observe: async () => ({ ...screen, loading: true }) }),
      { ...profile, detectors: { ...profile.detectors, loadingMs: 150 } },
      1,
      log,
      AbortSignal.timeout(5000),
    );
    expect(checks).toBeGreaterThan(3);
    expect([...kinds]).not.toContain('SUSPECTED_LOADING');
  });
  it('rejects unconfirmed replay steps without touching the target', async () => {
    const perform = vi.fn(async () => ({ ok: true }));
    const step: Trace = {
      step: 1,
      at: 1,
      before: pageState(screen),
      status: 'uncertain',
      action: candidates(screen, new Set(['tap']))[0].action,
    };
    await expect(
      explore(fixture({ perform }), profile, 1, recorder(), AbortSignal.timeout(5000), {
        issue: 'absent',
        strict: true,
        steps: [step],
      }),
    ).rejects.toMatchObject({ code: 'MONKEY_TRACE_UNCONFIRMED' });
    expect(perform).not.toHaveBeenCalled();
  });
});

// Real Scene compiler, task files, explorer and unified HTML; replace only the
// detached launcher and device/browser batch with a synthetic local UI.
describe('Monkey worker terminal states and replay receipts', () => {
  let root: string;
  let project: string;
  let launches: number;
  let stopAt: number;
  let outcome: runner.DebugBatchReport['status'];
  let issueAt: number;
  let focusExecute: Parameters<typeof focusScene>[2] | undefined;
  const host = () => ({ workspace: root, node: 'unused', entry: 'unused' });
  const run = (id: string) => runMonkeyWorker(root, id, 'unused', AbortSignal.timeout(10000));
  const queue = (options: Parameters<typeof startMonkey>[1] = {}) =>
    startMonkey(host(), { profileId: 'fixture', ...options });
  const replay = (sourceRunId: string, issueId: string, minimize = false) =>
    startMonkey(host(), {}, undefined, { sourceRunId, issueId, minimize });
  const path = (id: string, file: string) => join(project, 'reports', id, file);
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'monkey-review-'));
    project = join(root, '.flutter-pilot');
    await mkdir(project);
    await writeFile(join(project, 'tests.json'), JSON.stringify({ version: 2, tests: [] }));
    await writeFile(
      join(project, 'suites.json'),
      JSON.stringify({
        version: 1,
        runtime: 'web',
        webUrl: 'http://127.0.0.1:34567/',
        monkeyProfiles: [profile],
        suites: [],
      }),
    );
    const store = new SceneStore(project);
    await store.load();
    await store.importPackage(
      {
        version: 2,
        scenes: ['ui', 'other', 'last'].map((id) => ({
          id,
          name: id,
          targets: { submit: { source: 'web', testId: 'submit' } },
          actions: [
            ...(['visible', 'absent'] as const).map((state) => ({
              id: state === 'visible' ? 'verify' : 'negative',
              name: state,
              steps: [{ id: 'check', type: 'wait_for_widget' as const, target: 'submit', state }],
            })),
            {
              id: 'enter',
              name: 'Enter',
              steps: ['open', 'continue'].map((id) => ({ id, type: 'tap', target: 'submit' })),
            },
          ],
          httpRules: [],
          wsRules: [],
        })),
      },
      false,
    );
    launches = 0;
    stopAt = -1;
    outcome = 'uncertain';
    issueAt = 2;
    focusExecute = undefined;
    vi.spyOn(client, 'launchDebugProcess').mockResolvedValue(new ChildProcess());
    vi.spyOn(runner, 'runDebugSuite').mockImplementation(async (options) => {
      const batch: runner.DebugBatchReport = {
        id: options.batchId!,
        status: 'passed',
        startedAt: Date.now(),
        device: 'chromium',
        coldStarts: 1,
        configHash: options.monkey!.expectedHash,
        projectKey: 'fixture',
        cases: [],
        cleanup: 'browser_confirmed',
      };
      if (++launches === stopAt) {
        batch.status = outcome;
        return batch;
      }
      let taps = 0;
      const monkey = options.monkey!;
      const snapshot = {
        version: 1 as const,
        activeSceneId: null,
        scenes: focusExecute ? (await store.exportPackage()).scenes : [],
      };
      const adapter = fixture({
        focus: focusExecute && focusScene(monkey.config, snapshot, focusExecute),
        perform: async () => {
          taps++;
          return { ok: true };
        },
        diagnostics: () =>
          taps >= issueAt ? [{ kind: 'WEB_PAGE_ERROR', severity: 'error', fingerprint: 'fixture' }] : [],
      });
      await monkey.run(adapter, snapshot, batch, options.signal);
      return batch;
    });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });
  it('refuses a negative-only start marker and incompatible device parameters before launching', async () => {
    await expect(
      preflightMonkey(root, { profileId: 'fixture', verify: { ...verify, actionId: 'negative' } }),
    ).rejects.toMatchObject({ code: 'MONKEY_VERIFY_REQUIRED' });
    await expect(queue({ deviceId: 'emulator-1234' })).rejects.toMatchObject({
      code: 'WRONG_MONKEY_RUNTIME',
    });
    expect(client.launchDebugProcess).not.toHaveBeenCalled();
  });
  it('rejects a changed budget or seed before launching and preserves the replay configuration hash', async () => {
    const request = {
      profileId: 'fixture',
      mode: 'planned' as const,
      maxSteps: 15,
      planning: { focus: [{ name: '帮助', entry: { route: '/help' }, weight: 3 }] },
    };
    const unseeded = await preflightMonkey(root, request);
    const { definitionHash, review } = await preflightMonkey(root, { ...request, seed: 0 });
    expect(review.join(' ')).toMatch(/15 步.*深度探索 80%.*帮助 · 路由 \/help · 权重 3/);
    expect(definitionHash).not.toBe(unseeded.definitionHash);
    const confirmed = { ...host(), confirmedPlanHash: definitionHash };
    await expect(startMonkey(confirmed, { ...request, seed: 0, maxSteps: 16 })).rejects.toMatchObject({
      code: 'EDIT_CONFLICT',
    });
    await expect(startMonkey(confirmed, { ...request, seed: 1 })).rejects.toMatchObject({
      code: 'EDIT_CONFLICT',
    });
    await expect(startMonkey(confirmed, request)).rejects.toMatchObject({ code: 'EDIT_CONFLICT' });
    expect(client.launchDebugProcess).not.toHaveBeenCalled();
    const queued = await startMonkey(confirmed, { ...request, seed: 0 });
    await expect(getMonkeyRun(root, queued.runId)).resolves.toMatchObject({
      seed: 0,
      configHash: unseeded.definitionHash,
    });
  });
  it('uses the reviewed external phase budget in the final report for visibility cycling', async () => {
    const request = {
      profileId: 'fixture',
      mode: 'planned' as const,
      headless: false,
      webCycleVisibility: true,
      maxSteps: 100,
    };
    const { definitionHash, review } = await preflightMonkey(root, request);
    expect(review).toContain('最终外跳 1% · 1 步');
    const { runId } = await startMonkey({ ...host(), confirmedPlanHash: definitionHash }, request);
    stopAt = 1;
    outcome = 'error';
    await run(runId);
    const html = await readFile(path(runId, 'report.html'), 'utf8');
    expect(html).toContain(
      '<h2>提交的探索计划</h2><ul>' + review.map((line) => '<li>' + line + '</li>').join(''),
    );
  });
  it('shows the steps and duration of a Scene focus whose end verification failed', async () => {
    let taps = 0;
    focusExecute = async (tool) => {
      if (tool === 'tap') {
        taps++;
        return { ok: true };
      }
      return taps ? { ok: false, code: 'WAIT_TIMEOUT' } : { ok: true };
    };
    const { runId } = await queue({
      maxSteps: 2,
      mode: 'planned',
      planning: {
        scanPercent: 0,
        focus: [
          { name: 'Detail', entry: { action: { ...verify, actionId: 'enter' }, start: verify, verify } },
        ],
      },
    });
    const state = await run(runId);
    const focus = state.explorationPlan!.modules.find(({ name }) => name === 'Detail')!;
    expect(focus).toMatchObject({ state: 'blocked', pages: 0, usedSteps: 2 });
    const html = await readFile(path(runId, 'report.html'), 'utf8');
    expect(html).toContain('<td>' + formatDuration(focus.usedMs) + ' / 2 步</td>');
    expect(html).toContain('<td>入口不可用或未通过验证</td>');
  });
  it('records a pre-navigation launcher redirect as environment evidence at step zero', async () => {
    vi.mocked(runner.runDebugSuite).mockImplementationOnce(async (options) => ({
      id: options.batchId!,
      status: 'error',
      startedAt: Date.now(),
      device: 'chromium',
      coldStarts: 0,
      configHash: options.monkey!.expectedHash,
      projectKey: 'fixture',
      cases: [],
      failureCode: 'WEB_REDIRECT_UNSUPPORTED',
    }));
    const { runId } = await queue({ mockSceneIds: ['ui', 'other'] });
    const state = await run(runId);
    expect(state).toMatchObject({
      status: 'failed',
      reason: 'WEB_REDIRECT_UNSUPPORTED',
      cleanup: 'confirmed',
      steps: 0,
      issues: 1,
    });
    expect(state.segments?.map((row) => row.status)).toEqual(['error', 'skipped']);
    expect((await monkeyEvidence(root, runId, 'issues')).issues).toMatchObject([
      { kind: 'WEB_REDIRECT_UNSUPPORTED', severity: 'environment', firstStep: 0, segment: 1 },
    ]);
    const html = await readFile(path(runId, 'report.html'), 'utf8');
    expect(html).toContain('WEB_REDIRECT_UNSUPPORTED');
    expect(html).toContain('运行失败');
    expect(html).toContain('首次第 0 步');
    expect(html).not.toContain('用例通过');
    expect(launches).toBe(0);
  });
  it('reports executed receipts, missing focus coverage and a clean run separately from case assertions', async () => {
    issueAt = Infinity;
    const { runId } = await queue({
      maxSteps: 1,
      mode: 'planned',
      planning: { focus: [{ name: '<Help>', entry: { testId: 'help' }, weight: 4 }] },
    });
    const state = await run(runId);
    expect(state.status).toBe('completed');
    const html = await readFile(path(runId, 'report.html'), 'utf8');
    expect(html).toContain('本轮未观察到异常');
    expect(html).toContain('没有验证到重点入口');
    expect(html).toContain('没观察到可唯一点击的入口');
    expect(html).toContain('&lt;Help&gt;');
    expect(html).toContain('权重 4');
    expect(html).toContain('步已执行');
    expect(html).not.toContain('用例通过');
  });
  it('stops multi-Mock on uncertainty but releases a confirmed browser lease', async () => {
    stopAt = 2;
    const { runId } = await queue({ mockSceneIds: ['ui', 'other', 'last'] });
    const state = await run(runId);
    expect(state).toMatchObject({ status: 'uncertain', cleanup: 'confirmed', steps: 2 });
    expect(state.segments?.map((s) => s.status)).toEqual(['passed', 'uncertain', 'skipped']);
    expect(launches).toBe(2);
    expect(await readFile(path(runId, 'report.html'), 'utf8')).toContain('skipped');
    expect((await run((await queue()).runId)).status).toBe('completed');
  });
  it('honors a pause between segments before the next mutating setup can run', async () => {
    const { runId } = await queue({ mockSceneIds: ['ui', 'other'] });
    const batch = vi.mocked(runner.runDebugSuite);
    const normal = batch.getMockImplementation()!;
    batch.mockImplementationOnce(async (options) => {
      const result = await normal(options);
      await controlMonkey(root, runId, 'pause');
      return result;
    });
    const done = run(runId);
    try {
      await vi.waitFor(async () => expect((await getMonkeyRun(root, runId)).status).toBe('paused'), {
        timeout: 3000,
      });
      expect(launches).toBe(1);
    } finally {
      await controlMonkey(root, runId, 'resume');
      await done;
    }
    expect((await getMonkeyRun(root, runId)).status).toBe('completed');
    expect(launches).toBe(2);
  });
  it('fails closed when the saved control state is not readable as a command', async () => {
    const { runId } = await queue();
    await writeFile(path(runId, 'control'), 'partial');
    expect(await run(runId)).toMatchObject({
      status: 'failed',
      reason: 'MONKEY_CONTROL_UNAVAILABLE',
      cleanup: 'confirmed',
    });
    expect(launches).toBe(0);
  });
  it('reports a runner timeout rather than cancellation and skips remaining Mock segments', async () => {
    let entered!: () => void;
    const starting = new Promise<void>((resolve) => (entered = resolve));
    vi.mocked(runner.runDebugSuite).mockImplementationOnce(async (options) => {
      entered();
      if (!options.signal.aborted)
        await new Promise<void>((resolve) =>
          options.signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      return {
        id: options.batchId!,
        status: 'cancelled',
        startedAt: Date.now(),
        device: 'chromium',
        coldStarts: 1,
        configHash: options.monkey!.expectedHash,
        projectKey: 'fixture',
        cases: [],
        cleanup: 'browser_confirmed',
      };
    });
    const { runId } = await queue({ mockSceneIds: ['ui', 'other'], runnerTimeoutSeconds: 1 });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const done = run(runId);
      await Promise.race([
        starting,
        done.then(() => {
          throw new Error('The first segment did not enter the batch.');
        }),
      ]);
      await vi.advanceTimersByTimeAsync(1000);
      const state = await done;
      expect(state).toMatchObject({
        status: 'failed',
        reason: 'MONKEY_RUNNER_TIMEOUT',
        cleanup: 'confirmed',
      });
      expect(state.segments?.map((s) => s.status)).toEqual(['cancelled', 'skipped']);
    } finally {
      vi.useRealTimers();
    }
    expect(await readFile(path(runId, 'report.html'), 'utf8')).toContain('MONKEY_RUNNER_TIMEOUT');
  });
  it('binds draft export to a completed replay and its actual trace', async () => {
    const { runId } = await queue();
    await run(runId);
    const issue = (await monkeyEvidence(root, runId, 'issues')).issues![0];
    const verified = await run((await replay(runId, issue.id)).runId);
    const saved = path(runId, 'verified-' + issue.id + '.json');
    const copy = JSON.parse(await readFile(saved, 'utf8'));
    copy.steps[0].action.stable.testId = 'other';
    await writeFile(saved, JSON.stringify(copy));
    await expect(exportMonkeyCase(root, runId, issue.id)).rejects.toMatchObject({
      code: 'MONKEY_REPLAY_REQUIRED',
    });
    await expect(replay(runId, issue.id, true)).rejects.toMatchObject({ code: 'MONKEY_REPLAY_REQUIRED' });
    expect(verified.status).toBe('completed');
  });
  it('does not launch a second run when a replay journal is missing a confirmed step', async () => {
    const { runId } = await queue();
    await run(runId);
    const issue = (await monkeyEvidence(root, runId, 'issues')).issues![0];
    const trace = path(runId, 'trace.jsonl');
    await writeFile(trace, (await readFile(trace, 'utf8')).split('\n').slice(2).join('\n'));
    const next = await replay(runId, issue.id);
    expect(await run(next.runId)).toMatchObject({ status: 'failed', reason: 'MONKEY_TRACE_UNCONFIRMED' });
    expect(launches).toBe(1);
  });
  it.each(['uncertain', 'error'] as const)(
    'never hides a %s minimization candidate behind an earlier successful replay',
    async (status) => {
      const { runId } = await queue();
      await run(runId);
      const issue = (await monkeyEvidence(root, runId, 'issues')).issues![0];
      const verified = await run((await replay(runId, issue.id)).runId);
      expect(verified).toMatchObject({ status: 'completed', replay: 'reproduced', shortestVerifiedSteps: 2 });
      expect((await monkeyReportResource(root, verified.runId, 'replay-1.jsonl')).data.toString()).toContain(
        'executed',
      );
      stopAt = 4;
      outcome = status;
      const reduced = await run((await replay(runId, issue.id, true)).runId);
      expect(reduced.status).toBe(status === 'error' ? 'failed' : 'uncertain');
      expect(reduced.shortestVerifiedSteps).toBeUndefined();
      expect(launches).toBe(4);
      expect(JSON.parse(await readFile(path(runId, 'verified-' + issue.id + '.json'), 'utf8')).runId).toBe(
        verified.runId,
      );
      expect((await exportMonkeyCase(root, runId, issue.id)).ready).toBe(true);
      expect((await getMonkeyRun(root, reduced.runId)).report).toBeTruthy();
    },
  );
});
