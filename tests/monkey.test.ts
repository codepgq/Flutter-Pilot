import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import type { NativeSession } from '../src/automation/native';
import { AutomationError } from '../src/automation/model';
import {
  candidates,
  explore,
  inputValue,
  outcome,
  pageIdentity,
  pageState,
  seeded,
  type Adapter,
  type Recorder,
} from '../src/testing/monkey/engine';
import {
  monkeyProfile,
  monkeyProfiles,
  monkeyRequest,
  resolveMonkeyProfile,
  type Observation,
  type Trace,
} from '../src/testing/monkey/model';
import { getMcpPrompt } from '../src/mcp/prompts';
import { getUsageGuide } from '../src/mcp/guide';
import { monkeyTools } from '../src/testing/monkey/tools';
import { parseTool } from '../src/mcp/tools';
import { validateTestDocument } from '../src/testing/model';
import { actionsFor, httpReceipt, networkBuffer, networkMonitor } from '../src/testing/monkey/runtime';
import { deviceLifecycle } from '../src/testing/monkey/native';

const button = (key: string, ref: string, label: string) => ({
  type: 'button' as const,
  key,
  label,
  selector: { source: 'flutter' as const, ref },
  actions: ['tap', 'double_tap'],
  enabled: true,
  actionable: true,
});
const screen: Observation = {
  route: '/trade',
  elements: [
    button('submit', 'temp-1', 'Submit order'),
    button('logout', 'temp-2', 'Logout'),
    button('delete', 'temp-3', 'Delete'),
  ],
};
const profile = monkeyProfile.parse({
  id: 'fixture',
  name: 'fixture',
  runtime: 'flutter',
  verify: { sceneId: 'start', actionId: 'verify' },
});

describe('Monkey opt-in native lifecycle', () => {
  const signal = () => AbortSignal.timeout(5000);
  const config = { ...profile, flutterDeviceLifecycle: true };
  function nativeFixture() {
    let active = true;
    let orientation: 'PORTRAIT' | 'LANDSCAPE' = 'PORTRAIT';
    let route = '/details';
    const owns = vi.fn(async () => true);
    const overlay = vi.fn(async () => {});
    const call = vi.fn(async (method: string, path: string, payload?: unknown) => {
      if (method === 'POST' && path === '/orientation')
        orientation = (payload as { orientation: typeof orientation }).orientation;
      if (path === '/appium/device/press_keycode') active = false;
      if (path === '/back') route = '/';
      return path === '/orientation' ? orientation : undefined;
    });
    const execute = vi.fn(async (command: string) => {
      if (command === 'mobile: activateApp') active = true;
    });
    const lifecycle = deviceLifecycle(
      {
        binding: { platform: 'android', appId: 'test.synthetic' },
        orientationToRestore: 'PORTRAIT',
        foreground: vi.fn(async () => active),
        assertNoOverlay: overlay,
        execute,
        call,
      } as unknown as NativeSession,
      123,
      owns,
      async () => ({ route, canPop: route !== '/' }),
      async () => orientation,
    );
    return { lifecycle, owns, overlay, call, execute };
  }
  it('limits device operations to opt-in and confirms route change without leaving the root', async () => {
    expect(actionsFor(profile, 'emulator-5580')).not.toContain('cycle_background');
    expect(actionsFor(config, 'emulator-5580')).toContain('back');
    expect(actionsFor(config, 'ios-id')).not.toContain('back');
    const { lifecycle, call } = nativeFixture();
    expect(await lifecycle.perform('back', undefined, signal())).toMatchObject({ verified: true });
    expect(await lifecycle.perform('back', undefined, signal())).toMatchObject({
      code: 'HISTORY_BOUNDARY',
      dispatched: false,
    });
    expect(call.mock.calls.filter(([, path]) => path === '/back')).toHaveLength(1);
  });
  it('preserves overlays and restores the verified original orientation', async () => {
    const { lifecycle, call, overlay } = nativeFixture();
    overlay.mockRejectedValueOnce(new AutomationError('NATIVE_OVERLAY_PRESENT', 'test overlay'));
    expect(await lifecycle.perform('rotate_device', 'LANDSCAPE', signal())).toMatchObject({
      code: 'NOT_ACTIONABLE',
      dispatched: false,
    });
    expect(call).not.toHaveBeenCalled();
    expect(await lifecycle.perform('rotate_device', 'LANDSCAPE', signal())).toMatchObject({
      ok: true,
      verified: true,
    });
    expect(lifecycle.orientation).toBe('LANDSCAPE');
    await lifecycle.restoreOrientation(signal());
    expect(call).toHaveBeenCalledWith('POST', '/orientation', { orientation: 'PORTRAIT' }, expect.anything());
  });
  it('does not activate a different process after the owned app goes into the background', async () => {
    const { lifecycle, owns, execute } = nativeFixture();
    owns.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await lifecycle.perform('cycle_background', undefined, signal())).toMatchObject({
      code: 'NATIVE_RESULT_UNCONFIRMED',
      uncertain: true,
      dispatched: true,
    });
    expect(execute).not.toHaveBeenCalled();
  });
});
function fixture(overrides: Partial<Adapter> = {}, commands: Recorder['control'] = async () => 'run') {
  const journal: Trace[] = [],
    receipts: unknown[] = [],
    checkpoints: boolean[] = [];
  const adapter: Adapter = {
    observe: async () => screen,
    perform: async () => ({ ok: true }),
    capabilities: new Set(['tap']),
    diagnostics: () => [],
    ...overrides,
  };
  const recorder: Recorder = {
    trace: async (entry) => {
      journal.push(structuredClone(entry));
    },
    checkpoint: async (_graph, _issues, _steps, _recoveries, paused) => {
      checkpoints.push(paused);
    },
    network: async (step, rows) => {
      receipts.push({ step, rows });
    },
    control: commands,
  };
  return { adapter, recorder, journal, receipts, checkpoints };
}
describe('Monkey engine', () => {
  it('bounds burst receipt storage and counts the exact omissions between checkpoints', () => {
    const buffer = networkBuffer(true);
    for (let i = 0; i < 1007; i++) {
      buffer.offer({ domain: 'http', id: String(i), at: i, method: 'GET', request: 'fixture', mocked: true });
    }
    expect(buffer.rows()).toHaveLength(1000);
    expect(buffer.omitted()).toBe(7);
    expect(buffer.rows()).toEqual([]);
    expect(buffer.omitted()).toBe(0);
  });
  it('uses seeded decisions, and keeps simulated sensitive business controls eligible', async () => {
    const a = seeded(123),
      b = seeded(123);
    expect(Array.from({ length: 40 }, () => a(100))).toEqual(Array.from({ length: 40 }, () => b(100)));
    const run = async (seed: number) => {
      const { adapter, recorder, journal } = fixture();
      await explore(
        adapter,
        { ...profile, mode: 'planned', limits: { maxSteps: 48 } },
        seed,
        recorder,
        new AbortController().signal,
      );
      expect(journal.length).toBeLessThan(96);
      return journal.filter(({ status }) => status === 'executed').map(({ action }) => action.stable?.key);
    };
    const first = await run(77);
    expect(new Set(first)).toEqual(new Set(['submit', 'logout', 'delete']));
    expect(await run(77)).toEqual(first);
    expect(await run(78)).not.toEqual(first);
  });
  it('filters unsupported/disabled controls and does not persist ambiguous keys or temporary refs', () => {
    const rows = candidates(
      {
        elements: [screen.elements[0], { ...screen.elements[0] }, { ...screen.elements[1], enabled: false }],
      },
      new Set(['tap']),
    );
    expect(rows).toHaveLength(2);
    expect(
      rows.every(
        ({ action }) => action.tool === 'tap' && !action.stable && !JSON.stringify(action).includes('temp-'),
      ),
    ).toBe(true);
  });
  it('ignores volatile field text, ref and ticker values while tracking selected and modal state', () => {
    const first = pageState(screen);
    expect(
      pageState({
        ...screen,
        elements: [...screen.elements]
          .reverse()
          .map((item) => ({ ...item, label: 'price 30', selector: { ...item.selector, ref: 'new' } })),
      }),
    ).toBe(first);
    for (const flag of [{ checked: true }, { selected: true }, { context: 'dialog' }])
      expect(
        pageState({ ...screen, elements: [{ ...screen.elements[0], ...flag }, ...screen.elements.slice(1)] }),
      ).not.toBe(first);
  });
  it('groups interaction states under a route without using the group as a state fingerprint', () => {
    const base = { ...screen, route: '/details/903953?token=not-persisted' };
    const modal = {
      ...screen,
      route: '/details/903958',
      orientation: 'LANDSCAPE' as const,
      elements: [{ ...screen.elements[0], selected: true, context: 'dialog' }],
    };
    expect(pageIdentity(base)).toBe(pageIdentity(modal));
    expect(pageState(base)).not.toBe(pageState(modal));
    expect(pageIdentity({ ...base, route: '/account' })).not.toBe(pageIdentity(base));
    const unmounted = { ...screen, route: undefined };
    expect(pageIdentity(unmounted)).toBe(
      pageIdentity({
        ...unmounted,
        elements: [...unmounted.elements, { ...screen.elements[0], context: 'dialog' }],
      }),
    );
  });
  it('retains tab identity when selection moves across numbered controls', () => {
    const route = '/orders/123456?session=ignored';
    const first = { ...button('tab-1', 't1', 'Open'), selected: true };
    const second = { ...button('tab-2', 't2', 'Closed'), selected: false };
    const a = pageState({ route, elements: [first, second] });
    expect(pageState({ route: '/orders/999999?session=ignored2', elements: [first, second] })).toBe(a);
    expect(
      pageState({
        route,
        elements: [
          { ...first, selected: false },
          { ...second, selected: true },
        ],
      }),
    ).not.toBe(a);
  });
  it('does not treat per-record UUIDs as archived keys or different states', () => {
    const first = '149d12f5-fbfd-409c-9eb1-e9f31bf385ca';
    const second = 'c620f684-1e0e-492f-860c-759172417ebc';
    const page = (id: string) => ({
      route: '/detail/' + id,
      elements: [button('record:' + id, 'temporary', 'Delete record ' + id)],
    });
    expect(pageState(page(first))).toBe(pageState(page(second)));
    expect(candidates(page(first), new Set(['tap']))[0].action.stable).toBeUndefined();
  });
  it('exercises more new controls with smart mode at a fixed budget for a known fixture', async () => {
    const elements = Array.from({ length: 18 }, (_, ix) =>
      button('control-' + ix, 'temp-' + ix, 'Option ' + ix),
    );
    const coverage = async (mode: 'smart' | 'random') => {
      const { adapter, recorder, journal } = fixture({ observe: async () => ({ elements }) });
      await explore(
        adapter,
        { ...profile, mode, limits: { maxSteps: 18 } },
        77,
        recorder,
        new AbortController().signal,
      );
      return new Set(journal.map(({ action }) => action.identity)).size;
    };
    expect(await coverage('smart')).toBeGreaterThan(await coverage('random'));
  });
  it('keeps the last observed destination in the graph when the step budget ends', async () => {
    const after = { ...screen, route: '/receipt' };
    let changed = false;
    const { adapter, recorder } = fixture({
      observe: async () => (changed ? after : screen),
      perform: async () => {
        changed = true;
        return { ok: true };
      },
    });
    let graph: Parameters<Recorder['checkpoint']>[0] | undefined;
    recorder.checkpoint = async (value) => {
      graph = value;
    };
    await explore(adapter, { ...profile, limits: { maxSteps: 1 } }, 7, recorder, AbortSignal.timeout(5000));
    expect(graph?.nodes.has(pageState(after))).toBe(true);
    expect([...graph!.edges.values()]).toMatchObject([
      { from: pageState(screen), to: pageState(after), count: 1 },
    ]);
  });
  it('pauses, resumes and journals both sides of the first dispatched action', async () => {
    const commands = ['pause', 'run', 'run'] as const;
    let next = 0;
    const { adapter, recorder, journal, checkpoints } = fixture({}, async () => commands[next++] ?? 'run');
    await explore(
      adapter,
      { ...profile, limits: { maxSteps: 1 } },
      13,
      recorder,
      new AbortController().signal,
    );
    expect(checkpoints).toContain(true);
    expect(journal.map(({ status }) => status)).toEqual(['dispatched', 'executed']);
  });
  it('does not dispatch on cancellation or retry an unconfirmed action', async () => {
    const cancelled = fixture({}, async () => 'cancel');
    await expect(
      explore(cancelled.adapter, profile, 7, cancelled.recorder, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(cancelled.journal).toEqual([]);
    const uncertain = fixture({ perform: async () => ({ ok: false, uncertain: true }) });
    await expect(
      explore(uncertain.adapter, profile, 8, uncertain.recorder, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'ACTION_UNCONFIRMED', uncertain: true });
    expect(uncertain.journal.map(({ status }) => status)).toEqual(['dispatched', 'uncertain']);
  });
  it('waits for an asynchronous replay outcome without repeating the confirmed click', async () => {
    const active = { elements: [screen.elements[0]] };
    const finding = { kind: 'WEB_PAGE_ERROR', severity: 'error' as const, fingerprint: 'async' };
    const issue = createHash('sha256')
      .update(JSON.stringify([finding.kind, finding.fingerprint]))
      .digest('hex')
      .slice(0, 24);
    const expected = {
      at: 0,
      before: pageState(active),
      action: candidates(active, new Set(['tap']))[0].action,
      status: 'executed' as const,
    };
    let clicks = 0;
    let observations = 0;
    const { adapter, recorder, journal } = fixture({
      observe: async () => {
        if (!clicks) return active;
        observations++;
        return { elements: [{ ...active.elements[0], actionable: false, enabled: false }] };
      },
      perform: async () => {
        clicks++;
        return { ok: true };
      },
      diagnostics: () => (observations >= 2 ? [finding] : []),
    });
    await expect(
      explore(adapter, profile, 7, recorder, AbortSignal.timeout(5000), {
        issue,
        strict: true,
        steps: [
          { ...expected, step: 1 },
          { ...expected, step: 2 },
        ],
      }),
    ).resolves.toBe('reproduced');
    expect(clicks).toBe(1);
    expect(journal.map(({ status }) => status)).toEqual(['dispatched', 'executed']);
  });
  it('keeps bounded first, last and distinct path evidence for a recurring issue', async () => {
    const issue = { kind: 'WEB_PAGE_ERROR', severity: 'error' as const, fingerprint: 'same' };
    const { adapter, recorder } = fixture({ diagnostics: () => [issue] });
    let latest: Parameters<Recorder['checkpoint']>[1] = [];
    recorder.checkpoint = async (_graph, issues) => {
      latest = issues;
    };
    await explore(
      adapter,
      { ...profile, mode: 'stress', limits: { maxSteps: 128 } },
      7,
      recorder,
      AbortSignal.timeout(5000),
    );
    expect(latest).toHaveLength(1);
    expect(latest[0]).toMatchObject({ firstStep: 0, lastStep: 128, lastOccurrence: { step: 128 } });
    expect(latest[0].count).toBeGreaterThan(128);
    expect(latest[0].pathSamples).toHaveLength(6);
    expect(latest[0].pathSamples?.[0].step).toBe(0);
  });
  it('stops on repeated failed UI probes and does not dispatch an action', async () => {
    let probes = 0;
    const { adapter, recorder, journal } = fixture({
      observe: async () => {
        probes++;
        throw Error('fixture unresponsive');
      },
    });
    let kinds: string[] = [];
    recorder.checkpoint = async (_graph, issues) => {
      kinds = issues.map(({ kind }) => kind);
    };
    await expect(
      explore(
        adapter,
        { ...profile, detectors: { ...profile.detectors, healthFailures: 2 } },
        7,
        recorder,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'UI_UNRESPONSIVE' });
    expect(probes).toBe(2);
    expect(journal).toHaveLength(0);
    expect(kinds).toContain('UI_UNRESPONSIVE');
  });
  it('detects an unresponsive isolate even if a pending input later confirms successfully', async () => {
    let release!: () => void;
    let calls = 0;
    const { adapter, recorder, journal } = fixture({
      perform: async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { ok: true };
      },
      healthCheck: async () => {
        if (++calls === 3) setImmediate(release);
        throw Error('fixture isolate blocked');
      },
    });
    let kinds: string[] = [];
    recorder.checkpoint = async (_graph, issues) => {
      kinds = issues.map(({ kind }) => kind);
    };
    await explore(
      adapter,
      {
        ...profile,
        limits: { maxSteps: 1 },
        detectors: { ...profile.detectors, healthMs: 250, healthFailures: 3 },
      },
      7,
      recorder,
      AbortSignal.timeout(3000),
    );
    expect(kinds).toEqual(['UI_UNRESPONSIVE']);
    expect(journal.map(({ status }) => status)).toEqual(['dispatched', 'executed']);
  });
  it('only writes allowlisted network receipt fields and preserves fixture failure codes', async () => {
    const receipt = httpReceipt({
      id: 'uuid',
      startedAt: 1,
      method: 'POST',
      path: '/account-secret',
      mocked: true,
      requestRuleId: 'private-rule',
      request: { headers: [['Authorization', 'private']] },
      response: { status: 401, body: 'private' },
    } as Parameters<typeof httpReceipt>[0]);
    expect(receipt).toMatchObject({ status: 401, mocked: true });
    expect(JSON.stringify(receipt)).not.toMatch(/private|authorization|account-secret/i);
    expect(outcome({ code: 'missing_mock' }, 'UNKNOWN')).toEqual({ code: 'missing_mock', uncertain: false });
    let pending = [receipt];
    const { adapter, recorder, receipts } = fixture({ network: () => pending.splice(0) });
    await explore(
      adapter,
      { ...profile, limits: { maxSteps: 1 } },
      8,
      recorder,
      new AbortController().signal,
    );
    expect(receipts).toHaveLength(1);
    pending = [receipt];
    await explore(
      adapter,
      { ...profile, evidence: { screenshots: 'off', network: false }, limits: { maxSteps: 1 } },
      8,
      recorder,
      new AbortController().signal,
    );
    expect(pending).toHaveLength(1);
  });
  it('keeps safety/anomaly detection active when persistence is disabled', () => {
    const config = monkeyProfile.parse({
      ...profile,
      evidence: { network: false },
      detectors: { requestLimit: 3 },
      expectedPolling: ['/expected'],
    });
    const observe = networkMonitor(config);
    for (const path of ['/expected', '/unexpected']) {
      for (let i = 0; i < 2; i++) expect(observe({ method: 'GET', path, startedAt: i })).toEqual([]);
      const issues = observe({ method: 'GET', path, startedAt: 3 });
      expect(issues.map(({ kind }) => kind)).toEqual(path === '/expected' ? [] : ['SUSPECTED_REQUEST_LOOP']);
    }
  });
  it('retains concurrent critical and environment evidence without replaying an uncertain dispatch', async () => {
    let calls = 0;
    let diagnostics: ReturnType<Adapter['diagnostics']> = [];
    const { adapter, recorder, journal } = fixture({
      perform: async () => {
        calls++;
        return { ok: false, uncertain: true };
      },
      diagnostics: () => diagnostics.splice(0),
      flushDiagnostics: async () => {
        diagnostics.push(
          { kind: 'WEB_PAGE_CRASH', severity: 'critical' },
          { kind: 'ISOLATION_UNCONFIRMED', severity: 'environment' },
        );
      },
    });
    let kinds: string[] = [];
    recorder.checkpoint = async (_graph, issues) => {
      kinds = issues.map(({ kind }) => kind);
    };
    await expect(explore(adapter, profile, 7, recorder, new AbortController().signal)).rejects.toMatchObject({
      code: 'ACTION_UNCONFIRMED',
      uncertain: true,
    });
    expect(calls).toBe(1);
    expect(journal.at(-1)?.status).toBe('uncertain');
    expect(kinds).toEqual(['WEB_PAGE_CRASH', 'ISOLATION_UNCONFIRMED', 'ACTION_UNCONFIRMED']);
  });
  it('supports type-aware synthetic corpus overrides without unbounded values', () => {
    expect(inputValue(15, { ...profile, syntheticInputs: ['example data'], maxInputLength: 7 })).toBe(
      'example',
    );
    expect(inputValue(999, profile)).toBeUndefined();
  });
});
describe('Monkey configuration and prompts', () => {
  it('preserves profile preferences but lets an explicit step budget replace a default duration', () => {
    const existing = monkeyProfile.parse({
      ...profile,
      limits: { durationSeconds: 1800 },
      detectors: { blankMs: 3100 },
      evidence: { screenshots: 'failure' },
    });
    const request = monkeyRequest.parse({
      maxSteps: 10000,
      detectors: { loadingMs: 12345 },
      evidence: { network: false },
    });
    const actual = resolveMonkeyProfile('flutter', request, existing);
    expect(actual.limits).toEqual({ durationSeconds: undefined, maxSteps: 10000 });
    expect(actual.detectors).toMatchObject({ blankMs: 3100, loadingMs: 12345 });
    expect(actual.evidence).toEqual({ screenshots: 'failure', network: false });
  });
  it('validates an absolute runner deadline independently of exploration limits', () => {
    const parsed = parseTool('run_monkey', {
      sessionId: 'test',
      runnerTimeoutSeconds: 600,
      maxSteps: 10000,
    });
    const existing = monkeyProfile.parse({ ...profile, limits: { durationSeconds: 1800 } });
    const { sessionId: _session, ...patch } = parsed;
    const effective = resolveMonkeyProfile('flutter', monkeyRequest.parse(patch), existing);
    expect(effective.runnerTimeoutSeconds).toBe(600);
    expect(effective.limits).toEqual({ durationSeconds: undefined, maxSteps: 10000 });
    const inherited = resolveMonkeyProfile('flutter', { maxSteps: 20 }, effective);
    expect(inherited.runnerTimeoutSeconds).toBe(600);
    expect(monkeyRequest.safeParse({ runnerTimeoutSeconds: 0 }).success).toBe(false);
    expect(monkeyRequest.safeParse({ runnerTimeoutSeconds: 14401 }).success).toBe(false);
  });
  it('validates headed page visibility options through MCP without enabling them by default', () => {
    const options = { sessionId: 'test', headless: false, webCycleVisibility: true };
    expect(parseTool('run_monkey', options)).toEqual(options);
    const web = monkeyProfile.parse({ ...profile, runtime: 'web' });
    expect(actionsFor(web)).not.toContain('cycle_page_visibility');
    expect(actionsFor({ ...web, webCycleVisibility: true })).not.toContain('cycle_page_visibility');
    expect(actionsFor({ ...web, webCycleVisibility: true, headless: false })).toContain(
      'cycle_page_visibility',
    );
  });
  it('validates multi-Mock and isolated Flutter channel declarations through MCP', () => {
    const scenes = { sessionId: 'test', mockSceneIds: ['normal', 'empty', 'fault'] };
    expect(parseTool('run_monkey', scenes)).toEqual(scenes);
    expect(monkeyRequest.safeParse({ mockSceneIds: ['same', 'same'] }).success).toBe(false);
    expect(monkeyRequest.safeParse({ flutterChannels: { nativeSdk: 'disabled' } }).success).toBe(false);
  });
  it('accepts explicit tracing without changing the frozen exploration contract', () => {
    const request = parseTool('run_monkey', { sessionId: 'test', evidence: { trace: true } });
    expect(request).toMatchObject({ evidence: { trace: true } });
    const { sessionId: _session, ...options } = request;
    expect(resolveMonkeyProfile('flutter', monkeyRequest.parse(options), profile)).toEqual(profile);
    expect(monkeyRequest.safeParse({ evidence: { trace: false } }).success).toBe(false);
  });
  it('validates bounded visual regression assertions without accepting an unknown view state', () => {
    const test = {
      id: 'visual',
      name: 'Visual check',
      action: { sceneId: 'demo', actionId: 'tap' },
      expect: { noVisualStall: { kind: 'blank', durationMs: 250 } },
    };
    expect(validateTestDocument({ version: 2, tests: [test] }).tests[0].expect).toEqual(test.expect);
    expect(() =>
      validateTestDocument({
        version: 2,
        tests: [
          {
            ...test,
            expect: { noVisualStall: { kind: 'missing', durationMs: 250 } },
          },
        ],
      }),
    ).toThrow();
  });
  it('validates shipped examples and exposes offline tools without starting a session', async () => {
    const input = JSON.parse(await readFile('resources/testing/docs/example/monkey-profiles.json', 'utf8'));
    expect(monkeyProfiles.parse(input.monkeyProfiles).map(({ runtime }) => runtime)).toEqual([
      'flutter',
      'web',
    ]);
    expect(() => monkeyProfiles.parse([input.monkeyProfiles[0], input.monkeyProfiles[0]])).toThrow();
    const request = {
      sessionId: 'example',
      profileId: 'web-monkey',
      maxSteps: 10000,
      ignoreTargets: { widgetKeys: ['42', 42], testIds: ['Save', 'save'] },
    };
    expect(parseTool('run_monkey', request)).toEqual(request);
    for (const name of ['plan_quick_monkey', 'quick_run_monkey'] as const)
      expect(parseTool(name, request)).toEqual(request);
    for (const name of [
      'run_monkey',
      'preflight_monkey',
      'quick_run_monkey',
      'plan_quick_monkey',
      'capabilities',
    ])
      expect(getMcpPrompt(name).messages[0].content.text).toContain('ignoreTargets');
    for (const name of [
      ...Object.keys(monkeyTools),
      'monkey_testing',
      'monkey_replay',
      'monkey_issue_analysis',
      'capabilities',
    ])
      expect(getMcpPrompt(name).messages[0].content.text).toContain('get_usage_guide');
    expect(getMcpPrompt('monkey_testing').messages[0].content.text).toContain('preflight_monkey');
    expect(getMcpPrompt('plan_quick_monkey').messages[0].content.text).toContain('只调用只读计划');
    expect(getMcpPrompt('quick_run_monkey').messages[0].content.text).toContain(
      'quick_run_monkey({sessionId})',
    );
    expect(JSON.stringify(getUsageGuide('overview'))).toContain('monkey_testing');
  });
});
