import { afterEach, describe, expect, it, vi } from 'vitest';
import { setTimeout as delay } from 'node:timers/promises';
import type { HistoryEntry, Rule } from '../src/model';
import { bodySnapshot, entry } from '../src/browser/http';
import { TestController, type TestHost } from '../src/testing/controller';
import { TestError, validateTestDocument } from '../src/testing/model';
import type { TestStore } from '../src/testing/store';
import { StrictHttp, runnerClock } from '../src/testing/strict-http';
import { validateSceneDocument } from '../src/scene-model';
import type { WsMessage } from '../src/ws/model';

const document = (timeoutMs = 900) => ({
  version: 3,
  tests: [
    {
      id: 'buy',
      name: 'buy',
      timeoutMs: 4500,
      steps: [
        { id: 'fill', action: { sceneId: 'desk', actionId: 'fill' } },
        { id: 'confirm', action: { sceneId: 'desk', actionId: 'confirm' } },
        { await: 'accepted', since: 'confirm.dispatch', timeoutMs },
        { await: 'ws', since: 'confirm.dispatch', timeoutMs },
        { await: 'row', since: 'accepted.passed', timeoutMs: 700 },
        { id: 'restart', runtime: 'hot_restart', timeoutMs: 1100 },
        { await: 'restored', since: 'restart.ready', timeoutMs: 500 },
      ],
      expect: {
        http: [
          {
            id: 'accepted',
            match: { method: 'POST', path: '/orders' },
            status: 200,
            mocked: true,
            responseJson: { '/code': 'OK' },
            extract: { orderId: '/response/body/id' },
            count: { exactly: 1, settleMs: 150 },
          },
        ],
        ws: [{ id: 'ws', json: { '/id': '${vars.orderId}' } }],
        uiGroups: ['row', 'restored'].map((id) => ({
          id,
          ancestor: { source: 'flutter', key: 'order-${vars.orderId}' },
          all: [
            { key: 0, decimalEquals: '25000' },
            { key: 'status', textEquals: 'filled' },
          ],
        })),
      },
    },
  ],
});
const defs = validateSceneDocument({
  version: 1,
  activeSceneId: null,
  scenes: [
    {
      id: 'desk',
      name: 'desk',
      httpRules: [],
      wsRules: [],
      targets: { btn: { key: 'btn' } },
      actions: ['fill', 'confirm'].map((id) => ({
        id,
        name: id,
        steps: [{ id, type: 'tap', target: 'btn' }],
      })),
    },
  ],
});
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((dispose) => dispose()));
});

async function run(
  options: {
    duplicate?: boolean;
    late?: boolean;
    malformed?: boolean;
    old?: boolean;
    split?: boolean;
    truncated?: boolean;
    rejected?: boolean;
    partial?: boolean;
    cleanupFailure?: boolean;
  } = {},
) {
  const data = validateTestDocument(document(options.late ? 300 : 900));
  const requests: HistoryEntry[] = [],
    messages: WsMessage[] = [];
  let taps = 0,
    generation = 1,
    uiReads = 0;
  const runtime = vi.fn(async () => {
    generation++;
  });
  const host: TestHost = {
    loadScenes: async () => defs,
    acquire: async () => {},
    release: async () => {},
    changed: () => {},
    prepare: async () => {},
    cleanup: async () => {
      if (options.cleanupFailure) throw new TestError('TEARDOWN_UNCONFIRMED', '宿主清理未确认。', true);
    },
    baseline: async () => ({ at: runnerClock(), httpIds: [], wsIds: [] }),
    clock: async () => runnerClock(),
    runtime,
    http: async () => requests,
    ws: async () => messages,
    injectWs: async () => ({ connectionId: 'c' }),
    execute: async (_run, tool) => {
      if (tool === 'tap' && ++taps === 1) {
        await delay(400); // Filling may take longer than the receipt deadline.
        requests.push(
          entry(
            { ...bodySnapshot([], Buffer.alloc(0)), url: 'https://api.test/orders', method: 'POST' },
            runnerClock(),
          ),
        );
      } else if (tool === 'tap') {
        const at = runnerClock();
        const record = entry(
          { ...bodySnapshot([], Buffer.alloc(0)), url: 'https://api.test/orders', method: 'POST' },
          at,
        );
        requests.push(record);
        const original = JSON.stringify({ id: 'current' });
        messages.push({
          id: 'early-ws',
          timestamp: at,
          connectionId: 'c',
          direction: 'inbound',
          kind: 'text',
          original,
          encoding: 'text',
          bytes: original.length,
          truncated: false,
          outcome: 'original',
        });
        await delay(500);
        record.duration = runnerClock() - at;
        record.mocked = true;
        record.response = {
          ...bodySnapshot(
            [],
            Buffer.from(JSON.stringify({ code: options.rejected ? 'REJECTED' : 'OK', id: 'current' })),
          ),
          status: 200,
        };
        if (options.duplicate) {
          // Count by endpoint, even if a duplicate's deliberately rejected body differs.
          requests.push({
            ...record,
            id: 'duplicate',
            startedAt: runnerClock(),
            response: { ...record.response, status: 409 },
          });
        }
      } else if (tool === 'get_ui_snapshot') {
        uiReads++;
        const key = options.old ? 'order-old' : 'order-current';
        const ancestorKeys = [{ value: key }];
        const firstFrame = uiReads % 2 === 1;
        return {
          ok: true,
          snapshotId: `frame-${generation}`,
          truncated: options.truncated,
          widgets: [
            { key: { value: key } },
            ...(!options.split || firstFrame
              ? [
                  {
                    key: { value: 0 },
                    ancestorKeys,
                    visible: true,
                    text: options.malformed ? '2,50,00' : '25,000.00',
                  },
                ]
              : []),
            ...(!options.split || !firstFrame
              ? [
                  {
                    key: { value: 'status' },
                    ancestorKeys,
                    visible: true,
                    text: options.partial ? 'partially_filled' : 'filled',
                  },
                ]
              : []),
          ],
        };
      }
      return { ok: true };
    },
    omitUiEvidence: true,
  };
  const controller = new TestController({ read: async () => data } as TestStore, host);
  cleanups.push(() => controller.dispose());
  const { runId } = await controller.start('buy');
  await controller.waitForIdle();
  return { result: controller.get(runId).run, runtime, taps };
}

describe('v3 ordered Debug test evidence', () => {
  it('starts the budget on confirm, accepts a delayed receipt and early WS, and retains the correlated ID through restart', async () => {
    const { result, runtime, taps } = await run();
    expect(result.status).toBe('passed');
    expect(taps).toBe(2);
    expect(result.vars.orderId).toBe('current');
    expect(
      result.assertions.map(({ evidence }) => [evidence?.count, evidence?.wsId, evidence?.snapshotId]),
    ).toEqual([
      [1, undefined, undefined],
      [undefined, 'early-ws', undefined],
      [undefined, undefined, 'frame-1'],
      [undefined, undefined, 'frame-2'],
    ]);
    expect(runtime).toHaveBeenCalledWith('hot_restart', expect.any(AbortSignal), 1100);
  });
  it('fails and reports a duplicate instead of accepting the matching first receipt', async () => {
    const { result } = await run({ duplicate: true });
    expect(result.status).toBe('failed');
    expect(result.assertions[0]).toMatchObject({ status: 'failed', evidence: { count: 2 } });
  });
  it.each([
    { late: true },
    { malformed: true },
    { old: true },
    { split: true },
    { truncated: true },
    { rejected: true },
    { partial: true },
  ])('does not pass on invalid or late evidence (%o)', async (options) => {
    const { result, taps, runtime } = await run(options);
    expect(result.status).not.toBe('passed');
    expect(runtime).not.toHaveBeenCalled();
    expect(taps).toBe(2);
  });
  it('never reports a business pass as success when teardown cannot be confirmed', async () => {
    const { result } = await run({ cleanupFailure: true });
    expect(result.assertions.every(({ status }) => status === 'passed')).toBe(true);
    expect(result).toMatchObject({
      status: 'uncertain',
      cleanup: { status: 'failed' },
      failure: { code: 'TEARDOWN_UNCONFIRMED', uncertain: true },
    });
  });
  it('rejects new fields in v2 and validates forward checkpoint references', () => {
    expect(() => validateTestDocument({ ...document(), version: 2 })).toThrow(/version: 2/);
    const wrong = document();
    wrong.tests[0].steps.reverse();
    expect(() => validateTestDocument(wrong)).toThrow(/检查点/);
  });
});

describe('strict fixture transport', () => {
  const rule = (id: string, path: string): Rule => ({
    id,
    name: id,
    enabled: true,
    priority: 1,
    match: { host: 'api.example.test', path },
    mock: { status: 200, headers: {}, body: '{"id":"${run.id}"}' },
  });
  const request = (port: number, token: string, path: string) =>
    fetch(`http://127.0.0.1:${port}/fixture`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ method: 'GET', url: `https://api.example.test${path}` }),
    });
  it('blocks misses before upstream, redacts dynamic path segments, and refuses prior-generation requests', async () => {
    const bridge = new StrictHttp();
    cleanups.push(() => bridge.close());
    const port = await bridge.start(),
      failed = vi.fn();
    bridge.plan('first', [rule('lookup', '/lookup')], 0, failed);
    const old = bridge.token!;
    expect((await request(port, old, '/account/private?session=secret')).status).toBe(502);
    expect(failed.mock.calls[0][0]).toMatchObject({ code: 'missing_mock' });
    expect(failed.mock.calls[0][0].message).not.toMatch(/private|secret/);
    bridge.plan('second', [rule('lookup', '/lookup')], 0, failed);
    expect((await request(port, old, '/lookup')).status).toBe(403);
    const result = await request(port, bridge.token!, '/lookup');
    expect(await result.json()).toMatchObject({ status: 200, body: '{"id":"second"}' });
    expect(bridge.records()).toHaveLength(1);
  });
  it('freezes the numeric fixture timestamp across hot restart', async () => {
    const bridge = new StrictHttp();
    cleanups.push(() => bridge.close());
    const port = await bridge.start();
    const failed = vi.fn();
    const item = rule('lookup', '/lookup');
    item.mock!.body = '{"ts":"${fixture.unixSeconds}","id":"${run.id}"}';
    const lower = Math.floor(Date.now() / 1000);
    bridge.plan('first', [item], 0, failed);
    const get = async () => JSON.parse((await (await request(port, bridge.token!, '/lookup')).json()).body);
    const first = await get();
    expect(first).toEqual({ ts: expect.any(Number), id: 'first' });
    expect(first.ts).toBeGreaterThanOrEqual(lower);
    expect(first.ts).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
    bridge.rotate();
    expect(await get()).toEqual(first);
    expect(failed).not.toHaveBeenCalled();
  });
  it('does not connect to an independent canary listener on a startup or lazy-client miss', async () => {
    const { createServer } = await import('node:http');
    let external = 0;
    const canary = createServer((_req, res) => {
      external++;
      res.end();
    });
    await new Promise<void>((resolve) => canary.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => new Promise<void>((resolve) => canary.close(() => resolve())));
    const bridge = new StrictHttp();
    cleanups.push(() => bridge.close());
    const port = await bridge.start();
    const failed = vi.fn();
    for (const phase of ['startup', 'restart', 'lazy']) {
      bridge.plan(phase, [], 0, failed);
      if (phase === 'lazy') bridge.ready();
      const response = await fetch(`http://127.0.0.1:${port}/fixture`, {
        method: 'POST',
        headers: { authorization: `Bearer ${bridge.token}` },
        body: JSON.stringify({
          method: 'GET',
          url: `http://127.0.0.1:${(canary.address() as { port: number }).port}/auth/refresh`,
        }),
      });
      expect(response.status).toBe(502);
      expect(failed.mock.lastCall?.[0].code).toBe('missing_mock');
    }
    expect(failed).toHaveBeenCalledTimes(3);
    expect(external).toBe(0);
  });
  it('does not deliver an in-flight reply to the next generation', async () => {
    const bridge = new StrictHttp();
    cleanups.push(() => bridge.close());
    const port = await bridge.start(),
      failure = vi.fn();
    bridge.plan('restart', [rule('lookup', '/lookup')], 200, failure);
    const old = request(port, bridge.token!, '/lookup');
    await vi.waitFor(() => expect(bridge.records()).toHaveLength(1));
    bridge.rotate();
    expect((await old).status).toBe(410);
    expect(failure).not.toHaveBeenCalled();
  });
  it('streams completed Monkey mock receipts past the byte cap without losing strict isolation', async () => {
    const bridge = new StrictHttp();
    cleanups.push(() => bridge.close());
    const port = await bridge.start();
    const failure = vi.fn();
    const response = rule('large', '/lookup');
    response.mock!.body = JSON.stringify({ fixture: 'x'.repeat(520000) });
    bridge.plan('rolling', [response], 0, failure);
    const codes: Array<number | undefined> = [];
    bridge.rollingEvidence((record) => codes.push(record.response?.status));
    for (let i = 0; i < 40; ++i) {
      const value = await (await request(port, bridge.token!, '/lookup')).json();
      expect(value.status).toBe(200);
      expect(value.body.length).toBe(response.mock!.body.length);
    }
    expect(codes).toEqual(new Array(40).fill(200));
    expect(bridge.records().length).toBeLessThan(40);
    expect(failure).not.toHaveBeenCalled();
    expect((await request(port, bridge.token!, '/undeclared')).status).toBe(502);
    expect(failure).toHaveBeenCalledWith(expect.objectContaining({ code: 'missing_mock' }));
  });
});

describe('host project definition edits', () => {
  it('discovers an offline launch, preserves explicit values and rejects ambiguous or incomplete profiles', async () => {
    const { mkdir, mkdtemp, rm, writeFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const { readDebugProject } = await import('../src/testing/debug-runner');
    const root = await mkdtemp(join(tmpdir(), 'pilot-offline-launch-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    for (const dir of ['.flutter-pilot', '.vscode', 'apps/demo/lib', 'lib'])
      await mkdir(join(root, dir), { recursive: true });
    await writeFile(join(root, '.flutter-pilot/tests.json'), JSON.stringify(document()));
    await writeFile(join(root, 'apps/demo/lib/dev.dart'), 'void main() {}');
    await writeFile(join(root, 'lib/main.dart'), 'void main() {}');
    const profile = {
      name: 'demo',
      type: 'dart',
      request: 'launch',
      cwd: '${workspaceFolder}/apps/demo',
      program: 'lib/dev.dart',
      deviceId: 'emulator-5554',
      toolArgs: ['--flavor', 'dev', '--dart-define=API=dev', '--dart-define', 'BRAND=demo'],
    };
    const setProfiles = (configurations: unknown[]) =>
      writeFile(
        join(root, '.vscode/launch.json'),
        `// local profiles\n${JSON.stringify({ configurations })}`,
      );
    const config = { version: 1, runtime: 'offline_ui', suites: [{ id: 'suite', cases: ['buy'] }] };
    const read = (overrides: object = {}) =>
      readDebugProject(root, { file: 'suites.json', raw: JSON.stringify({ ...config, ...overrides }) });

    const isolation = {
      entryAction: { sceneId: 'login', actionId: 'enter' },
      resetAction: { sceneId: 'ops', actionId: 'restore' },
      verifyAction: { sceneId: 'ops', actionId: 'check' },
    };
    const suite = { id: 'assets', betweenCases: 'reuse', cases: ['buy', 'buy'] };
    const strict = { entry: 'lib/main.dart', runtime: 'strict_mock', suites: [{ ...suite, isolation }] };
    await expect(read({ ...strict, suites: [suite] })).rejects.toMatchObject({
      code: 'ISOLATION_UNSUPPORTED',
    });
    await expect(read({ ...strict, runtime: 'offline_ui' })).rejects.toMatchObject({
      code: 'ISOLATION_UNSUPPORTED',
    });
    const { debugSelection, debugSceneDependencies } = await import('../src/testing/debug-runner');
    const definition = await read(strict);
    const one = debugSelection(definition.config, definition.tests, { suite: 'assets', testId: 'buy' }).cases;
    expect(one).toMatchObject([{ betweenCases: 'reuse', isolation }]);
    expect(debugSceneDependencies(definition, one).ids).toEqual(expect.arrayContaining(['login', 'ops']));
    await setProfiles([profile]);
    expect((await read({ dartDefines: { API: 'test' } })).config).toMatchObject({
      launchConfiguration: 'demo',
      flutterRoot: 'apps/demo',
      entry: 'lib/dev.dart',
      device: 'emulator-5554',
      flavor: 'dev',
      dartDefines: { API: 'test', BRAND: 'demo' },
    });
    await setProfiles([profile, { ...profile, name: 'env', env: { REQUIRED: 'value' } }]);
    await expect(read()).rejects.toMatchObject({ code: 'LAUNCH_AMBIGUOUS' });
    expect((await read({ launchConfiguration: 'demo' })).entry).toBe('lib/dev.dart');
    await expect(read({ launchConfiguration: 'env' })).rejects.toMatchObject({ code: 'INVALID_LAUNCH' });
    expect((await read({ entry: 'lib/main.dart' })).entry).toBe('lib/main.dart');
  });

  it('resolves a nested Flutter launch without moving the Scene or tests catalog', async () => {
    const { cp, mkdtemp, readFile, rm, symlink, writeFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const { readDebugProject } = await import('../src/testing/debug-runner');
    const root = await mkdtemp(join(tmpdir(), 'pilot-monorepo-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const catalog = join(root, '.flutter-pilot');
    const flutterRoot = join(root, 'apps', 'app');
    await cp('examples/flutter/.flutter-pilot', catalog, { recursive: true });
    await cp(
      'examples/flutter/lib/pilot_debug_example.dart',
      join(flutterRoot, 'lib', 'pilot_debug_example.dart'),
    );
    const config = {
      ...JSON.parse(await readFile(join(catalog, 'suites.json'), 'utf8')),
      flutterRoot: 'apps/app',
      flavor: 'dev',
      dartDefines: { EXIO_ENV: 'dev' },
      startupTimeoutMs: 600000,
    };
    const candidate = (value: unknown) => ({ file: 'suites.json' as const, raw: JSON.stringify(value) });
    const project = await readDebugProject(root, candidate(config));
    // realpath resolves the /var -> /private/var symlink on macOS.
    expect(project.flutterRoot).toBe(join(project.root, 'apps', 'app'));
    expect(project.project).toBe(join(project.root, '.flutter-pilot'));
    expect(project.entry).toBe('lib/pilot_debug_example.dart');
    expect(project.config).toMatchObject({
      flavor: 'dev',
      dartDefines: { EXIO_ENV: 'dev' },
      startupTimeoutMs: 600000,
    });
    await writeFile(join(root, 'outside.dart'), 'void main() {}');
    await symlink(join(root, 'outside.dart'), join(flutterRoot, 'escaped.dart'));
    await expect(
      readDebugProject(root, candidate({ ...config, entry: 'escaped.dart' })),
    ).rejects.toMatchObject({
      code: 'INVALID_SUITE',
    });
    await expect(readDebugProject(root, candidate({ ...config, flutterRoot: '../' }))).rejects.toMatchObject({
      code: 'INVALID_SUITE',
    });
  });

  it('uses the production schema, preserves launch config and rejects stale edits or dangling suite references', async () => {
    const { cp, mkdtemp, readFile, rm } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const { readDebugDefinitions, updateDebugDefinitions, readDebugProject } =
      await import('../src/testing/debug-runner');
    const project = await mkdtemp(join(tmpdir(), 'pilot-center-edit-'));
    cleanups.push(() => rm(project, { recursive: true, force: true }));
    await Promise.all([
      cp('examples/flutter/.flutter-pilot', join(project, '.flutter-pilot'), {
        recursive: true,
        filter: (from) => !from.includes('local.json') && !from.includes('reports'),
      }),
      cp('examples/flutter/lib/pilot_debug_example.dart', join(project, 'lib', 'pilot_debug_example.dart')),
    ]);
    const initial = await readDebugDefinitions(project);
    const current = JSON.parse(initial.tests.raw);
    current.tests[0].name = '成交示例副本';
    const update = { file: 'tests.json', revision: initial.tests.revision, raw: JSON.stringify(current) };
    await expect(updateDebugDefinitions(project, update)).resolves.toHaveProperty('revision');
    await expect(updateDebugDefinitions(project, update)).rejects.toMatchObject({ code: 'EDIT_CONFLICT' });
    const edited = await readDebugDefinitions(project);
    await expect(
      updateDebugDefinitions(project, {
        file: 'tests.json',
        revision: edited.tests.revision,
        raw: '{"version":3,"tests":[]}',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_SUITE' });
    const suites = structuredClone(edited.suites.value).reverse();
    await updateDebugDefinitions(project, { file: 'suites.json', revision: edited.suites.revision, suites });
    expect((await readDebugProject(project)).config.entry).toBe('lib/pilot_debug_example.dart');
    expect(JSON.parse(await readFile(join(project, '.flutter-pilot/tests.json'), 'utf8')).tests[0].name).toBe(
      '成交示例副本',
    );
  });
});

describe('v3 outcome branches', () => {
  async function branchRun(mode: 'pending' | 'filled' | 'both' | 'wrong-ui') {
    const data = validateTestDocument({
      version: 3,
      tests: [
        {
          id: 'branch',
          name: 'branch',
          timeoutMs: 2000,
          steps: [
            { id: 'submit', action: { sceneId: 'desk', actionId: 'confirm' } },
            { id: 'select', since: 'submit.dispatch', selectOutcome: true, timeoutMs: 500 },
          ],
          expect: {},
          outcomes: ['pending', 'filled'].map((status) => ({
            id: status,
            when: {
              id: `${status}_state`,
              direction: 'inbound',
              json: { '/orderId': '${run.id}', '/status': status },
            },
            ui: [
              {
                id: `${status}_ui`,
                selector: { source: 'flutter', key: `${status}-row` },
                state: 'visible',
                timeoutMs: 150,
              },
            ],
          })),
        },
      ],
    });
    const messages: WsMessage[] = [];
    const examined: string[] = [];
    const host: TestHost = {
      loadScenes: async () => defs,
      acquire: async () => {},
      release: async () => {},
      changed: () => {},
      prepare: async () => {},
      cleanup: async () => {},
      baseline: async () => ({ at: runnerClock(), httpIds: [], wsIds: [] }),
      clock: async () => runnerClock(),
      http: async () => [],
      ws: async () => messages,
      injectWs: async () => {
        throw new Error('No injection');
      },
      execute: async (runId, tool, args) => {
        if (tool === 'tap') {
          for (const status of ['pending', 'filled'].filter(
            (status) => status === mode || mode === 'both' || (mode === 'wrong-ui' && status === 'pending'),
          )) {
            const original = JSON.stringify({ orderId: runId, status });
            messages.push({
              id: `msg-${status}`,
              connectionId: 'c',
              timestamp: runnerClock(),
              direction: 'inbound',
              original,
              encoding: 'text',
              kind: 'text',
              bytes: original.length,
              truncated: false,
              outcome: 'synthetic',
            });
          }
          return { ok: true };
        }
        if (tool === 'wait_for_widget') examined.push((args.selector as { key: string }).key);
        return mode === 'wrong-ui' ? { ok: false, code: 'TIMEOUT' } : { ok: true };
      },
      omitUiEvidence: true,
    };
    const controller = new TestController({ read: async () => data } as TestStore, host);
    cleanups.push(() => controller.dispose());
    const { runId } = await controller.start('branch');
    await controller.waitForIdle();
    return { result: controller.get(runId).run, examined };
  }
  it.each(['pending', 'filled'] as const)(
    'selects %s from current order evidence, then checks only that outcome',
    async (mode) => {
      const { result, examined } = await branchRun(mode);
      expect(result).toMatchObject({
        status: 'passed',
        outcome: { id: mode, evidence: { wsId: `msg-${mode}` } },
      });
      expect(examined).toEqual([`${mode}-row`]);
    },
  );
  it('rejects simultaneous contradictory branches, and does not fall back when a selected UI fails', async () => {
    const ambiguous = await branchRun('both');
    expect(ambiguous.result.failure?.code).toBe('AMBIGUOUS_OUTCOME');
    expect(ambiguous.examined).toEqual([]);
    const wrong = await branchRun('wrong-ui');
    expect(wrong.result).toMatchObject({ status: 'failed', outcome: { id: 'pending' } });
    expect(wrong.examined.every((key) => key === 'pending-row')).toBe(true);
  });
});
