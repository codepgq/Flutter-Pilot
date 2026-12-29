import type { MonkeyRuntime } from './monkey/runtime';
import { ProjectLaunchController, WebReadinessRedirectError, type WebLaunchProfile } from '../project-launch';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { BrowserController } from '../browser/controller';
import { batchBrowserStorage } from '../browser/dependencies';
import { SceneStore } from '../scenes';
import type { DebugBatchReport, freezeDebugDefinition } from './debug-runner';
import { TestController, type TestRun } from './controller';
import { TestStore } from './store';
import { validateWebAction } from '../browser/ui-schema';
import { runBoundedBatch } from './isolated-batch';
function reportRun(run: TestRun): TestRun {
  return {
    ...run,
    vars: {},
    inputs: {},
    evidence: { ui: (run.evidence?.ui ?? []).map(({ visible, enabled }) => ({ visible, enabled })) },
  };
}
type Frozen = Awaited<ReturnType<typeof freezeDebugDefinition>>;
export async function executeWebBatch(
  batch: DebugBatchReport,
  url: string,
  resources: string,
  root: string,
  signal: AbortSignal,
  snapshot: Frozen['snapshot'],
  tests: Frozen['selected'],
  version: number,
  persist: () => Promise<void>,
  keepGoing = false,
  profile?: WebLaunchProfile,
  viewport?: { width: number; height: number },
  reportDirectory?: string,
  screens: boolean | 'case_end' | 'failure' = false,
  concurrency = 1,
  continuous = new Set<string>(),
  failureTrace = false,
  maskedDemo = false,
  monkey?: MonkeyRuntime,
) {
  const directory = await mkdtemp(join(tmpdir(), 'pilot-web-'));
  const launcher = profile
    ? new ProjectLaunchController({
        workspace: root,
        file: join(directory, 'launch.json'),
        assertMutable: () => signal.throwIfAborted(),
        requireDirectWebReadiness: !!monkey,
        flutterConfigurations: () => [],
        flutterSessions: () => [],
        startFlutter: async () => {
          throw new Error('Web only');
        },
        stopFlutter: async () => {},
      })
    : undefined;
  const sensitive = JSON.stringify(snapshot).includes('"secret":true');
  const runtimeEntry = monkey?.config.start ? tests[0] : undefined;
  const controller = new BrowserController({
    batchScreenshot:
      screens && reportDirectory
        ? async (target, run, assertionId, capture) => {
            if (assertionId && screens !== true) return;
            if (screens === 'failure' && run.status === 'passed') return;
            const index = batch.cases.findIndex((item) => item.browserTarget?.runtimeId === target.runtimeId);
            if (index < 0) return;
            const item = batch.cases[index];
            const list = (item.screenshots ??= []);
            if (list.length >= 50) {
              item.skippedScreenshots = (item.skippedScreenshots ?? 0) + 1;
              return;
            }
            const checkpoint = assertionId ? 'assertion' : run.status === 'passed' ? 'case_end' : 'failure';
            const common = { runId: run.runId, at: Date.now(), generation: target.generation, assertionId };
            if (sensitive && !maskedDemo) {
              list.push({ ...common, checkpoint, status: 'unavailable', reason: 'SECRET_INPUT' });
              return;
            }
            try {
              const { width, height, image } = await capture(maskedDemo);
              const file = index + 1 + '.screen-' + (list.length + 1) + '.png';
              await writeFile(join(reportDirectory, file), Buffer.from(image.data, 'base64'), {
                flag: 'wx',
                mode: 0o600,
              });
              list.push({ ...common, checkpoint, status: 'saved', file, width, height });
            } catch {
              list.push({ ...common, checkpoint, status: 'unavailable', reason: 'CAPTURE_FAILED' });
            }
          }
        : undefined,
    project: { projectId: batch.projectKey, workspacePath: root },
    rulesDirectory: directory,
    storage: batchBrowserStorage(),
    // Scene activation and target caches belong to this run, not the reusable browser installation.
    batchTargetStorage: directory,
    resources: join(resources, 'browser'),
    workerPath: join(resources, '..', 'dist', 'browser-worker.cjs'),
    batchUrl: url,
    monkey: monkey
      ? {
          config: monkey.config,
          runtimeEntry,
          snapshot,
          run: (adapter, until) => monkey.run(adapter, snapshot, batch, until),
          screenshot: reportDirectory
            ? async (id, data) => {
                if (data.length > 2 * 1024 * 1024) throw new Error('REPORT_LIMIT');
                const file = id + '.png';
                await writeFile(join(reportDirectory, file), data, { mode: 0o600, flag: 'wx' });
                return file;
              }
            : undefined,
        }
      : undefined,
    batchViewport: viewport,
  });
  let failed = false;
  let stoppingServer: Promise<void> | undefined;
  const stopServer = () => (stoppingServer ??= launcher?.dispose());
  try {
    const store = new SceneStore(directory);
    await store.load();
    await store.importPackage({ version: 2, scenes: snapshot.scenes }, false);
    if (!runtimeEntry)
      await writeFile(
        join(directory, 'tests.json'),
        JSON.stringify({
          version,
          tests: tests.map((test) => (test.steps ? { ...test, action: undefined } : test)),
        }),
        { mode: 0o600 },
      );
    await persist();
    const offline = async (): Promise<never> => {
      throw new Error('预检不能访问运行时');
    };
    const validator = new TestController(new TestStore(directory), {
      runtimeEntry,
      uiSource: 'web',
      loadScenes: async () => snapshot,
      preflight: (compiled) => {
        for (const step of compiled.steps)
          if (!validateWebAction(step.tool, step.args)) throw new Error('Web 操作不受支持');
      },
      clock: offline,
      runtimeErrors: offline,
      visualState: offline,
      prepare: offline,
      cleanup: offline,
      baseline: offline,
      http: offline,
      ws: offline,
      injectWs: offline,
      acquire: offline,
      release: offline,
      execute: offline,
      changed: () => {},
      mockSceneId: () => null,
    });
    try {
      for (const test of tests) {
        signal.throwIfAborted();
        try {
          await validator.validate(test.id);
        } catch (error) {
          const item = batch.cases.find((c) => c.testId === test.id);
          batch.failure = 'Web 预检失败，套件 ' + (item?.suiteId ?? '-') + '，用例 ' + test.id;
          throw error;
        }
      }
    } finally {
      await validator.dispose();
    }
    await controller.execute('prepare_browser', {}, signal);
    if (profile && launcher) {
      await writeFile(join(directory, 'launch.json'), JSON.stringify({ version: 1, profiles: [profile] }), {
        mode: 0o600,
      });
      await launcher.reload();
      signal.throwIfAborted();
      const cancelStart = () => {
        void stopServer()?.catch(() => {});
      };
      signal.addEventListener('abort', cancelStart, { once: true });
      try {
        await launcher.start(profile.id);
        signal.throwIfAborted();
      } catch (error) {
        if (error instanceof WebReadinessRedirectError) {
          batch.failureCode = 'WEB_REDIRECT_UNSUPPORTED';
          batch.failure = error.message;
        }
        throw error;
      } finally {
        signal.removeEventListener('abort', cancelStart);
      }
    }
    let opening = Promise.resolve();
    const running = new Set<number>();
    const updateIndex = () => {
      batch.activeIndex = running.size ? Math.min(...running) : undefined;
    };
    await runBoundedBatch(
      batch.cases,
      {
        open: async (item, signal) => {
          running.add(batch.cases.indexOf(item));
          updateIndex();
          await persist();
          const create = opening.then(() => {
            signal.throwIfAborted();
            return controller.execute(
              'create_browser_context',
              {
                headless: monkey?.config.headless ?? true,
                storageScope: item.suiteId && continuous.has(item.suiteId) ? item.suiteId : undefined,
              },
              signal,
            );
          });
          opening = create.then(
            () => {},
            () => {},
          );
          const { runtimeId, generation } = await create;
          batch.coldStarts = 1;
          item.generation = generation;
          return { runtimeId, generation };
        },
        execute: async (context, item, signal) => {
          const { pageId } = await controller.execute('open_browser_page', { target: context }, signal);
          const target = { ...context, pageId };
          item.browserTarget = target;
          signal.throwIfAborted();
          const { runId } = await controller.execute('run_test', { target, testId: item.testId }, signal);
          let cancelled = false;
          while (true) {
            if (signal.aborted && !cancelled) {
              cancelled = true;
              await controller.execute('cancel_test_run', { target, runId });
            }
            const { run }: { run: TestRun } = await controller.execute('get_test_run', { target, runId });
            if (run.status !== 'running') {
              item.run = reportRun(run);
              item.consoleSummary = await controller.batchConsoleSummary(target, AbortSignal.timeout(3000));
              if (failureTrace && reportDirectory && !sensitive && run.status !== 'passed') {
                const file = batch.cases.indexOf(item) + 1 + '.jsonl';
                // Only structural events are exportable. Raw Playwright traces may contain DOM, URLs and bodies.
                const entries = [
                  { event: 'start', at: run.startedAt, generation: target.generation },
                  ...run.steps.map((step, index) => ({
                    event: 'step',
                    index,
                    status: step.status,
                    at: step.startedAt,
                    durationMs: step.durationMs,
                    code: step.failure?.code,
                  })),
                  ...run.assertions.map((check, index) => ({
                    event: 'assertion',
                    at: check.finishedAt,
                    index,
                    kind: check.kind,
                    status: check.status,
                    durationMs: check.evidence?.durationMs,
                    mocked: check.evidence?.mocked,
                  })),
                  {
                    event: 'terminal',
                    code: run.failure?.code,
                    at: run.finishedAt,
                    status: run.status,
                    cleanup: run.cleanup.status,
                    console: item.consoleSummary,
                  },
                ];
                await writeFile(
                  join(reportDirectory, file),
                  entries.map((e) => JSON.stringify(e)).join('\n') + '\n',
                  { mode: 0o600, flag: 'wx' },
                );
                item.failureTrace = file;
              }
              if (signal.aborted) item.status = run.status === 'uncertain' ? 'uncertain' : 'cancelled';
              if (run.cleanup.status === 'failed') batch.cleanup = 'unconfirmed';
              return run;
            }
            await pause(30);
          }
        },
        close: async (target) => {
          try {
            await controller.execute('close_browser_context', { target }, AbortSignal.timeout(10000));
          } catch (error) {
            batch.cleanup = 'unconfirmed';
            const item = batch.cases.find((c) => c.browserTarget?.runtimeId === target.runtimeId);
            if (item) item.status = 'uncertain';
            throw error;
          }
        },
      },
      signal,
      async (run, index) => {
        running.delete(index);
        updateIndex();
        const item = batch.cases[index];
        item.status = run.cleanup.status === 'completed' ? run.status : 'error';
        await persist();
        if (item.status === 'failed') failed = true;
        if (
          item.status !== 'passed' &&
          (!keepGoing || item.status !== 'failed' || continuous.has(item.suiteId ?? ''))
        )
          throw new Error('stop');
      },
      concurrency,
    );
    batch.status = batch.cases.every((item) => item.status === 'passed') ? 'passed' : 'failed';
  } catch (error) {
    const active = batch.activeIndex === undefined ? undefined : batch.cases[batch.activeIndex];
    if (active && active.status === 'skipped') active.status = signal.aborted ? 'cancelled' : 'error';
    if (
      !signal.aborted &&
      batch.cleanup !== 'unconfirmed' &&
      failed &&
      !batch.cases.some((c) => c.status === 'uncertain' || c.status === 'error')
    )
      batch.status = 'failed';
    else throw error;
  } finally {
    try {
      const disposed = await Promise.allSettled([controller.dispose(), stopServer()]);
      if (disposed.some((result) => result.status === 'rejected')) throw new Error('资源释放失败');
      if (batch.cleanup !== 'unconfirmed' && batch.coldStarts) batch.cleanup = 'browser_confirmed';
    } catch (error) {
      batch.cleanup = 'unconfirmed';
      throw error;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}
