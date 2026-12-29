import { execFile, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getUsageGuide } from '../src/mcp/guide';
import { getMcpPrompt } from '../src/mcp/prompts';
import { discoverSessions, McpSessionServer, requestSession } from '../src/mcp/server';
import { parseTool } from '../src/mcp/tools';
import { SceneStore } from '../src/scenes';
import { monkeyDefaults, monkeyIgnoreTargets } from '../src/testing/monkey/model';
import { readMonkeySettingsEditor, saveMonkeySettings } from '../src/testing/monkey/settings-file';
import { listMonkeyProfiles, readMonkeyProject } from '../src/testing/monkey/service';
import {
  activeMonkeySessions,
  controlMonkey,
  planQuickMonkey,
  preflightMonkey,
} from '../src/testing/debug-cli';

const cli = (...args: string[]) =>
  spawnSync(process.execPath, [resolve('scripts/pilot-debug.mjs'), 'monkey', ...args], {
    encoding: 'utf8',
    timeout: 10000,
  });
const prompt = (name: string) => getMcpPrompt(name).messages[0].content.text;

describe('Monkey entry points', () => {
  it('shows help without starting a project and rejects ignored or conflicting options', () => {
    const help = cli('--help');
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('--runner-timeout');
    for (const [args, message] of [
      [['preflight', '--headed', '--headless'], '--headless'],
      [['preflight', '--steps', '1.3'], '--steps'],
      [['preflight', '--runner-timeout', '14401'], '--runner-timeout'],
      [['preflight', '--seed='], '--seed'],
      [['preflight', '--suite', 'ignored'], '--suite'],
      [['status'], '--run-id'],
      [['replay', '--run-id', randomUUID()], '--issue-id'],
      [
        ['minimize', '--run-id', randomUUID(), '--issue-id', 'a'.repeat(24), '--profile', 'ignored'],
        '--profile',
      ],
    ] as const) {
      const result = cli(...args);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(message);
    }
  });

  it('rejects invalid evidence pages in both CLI and MCP instead of returning misleading slices', () => {
    const runId = randomUUID();
    for (const [command, flag, value] of [
      ['issues', 'limit', 201],
      ['graph', 'limit', 0],
      ['graph', 'offset', 100001],
      ['issues', 'offset', 1.2],
    ] as const) {
      const result = cli(command, '--run-id', runId, `--${flag}=${value}`);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('--' + flag);
      expect(() =>
        parseTool(`get_monkey_${command}`, { sessionId: 'local', runId, [flag]: value }),
      ).toThrow();
    }
  });

  it('distinguishes offline inspection, verified replay and dispatch', () => {
    const workflow = getUsageGuide('workflow').monkeyTesting as Record<string, string[]>;
    for (const [key, name] of [
      ['analysis', 'monkey_issue_analysis'],
      ['replay', 'monkey_replay'],
      ['run', 'monkey_testing'],
    ]) {
      for (const step of workflow[key]) expect(prompt(name)).toContain(step);
    }
    expect(prompt('get_monkey_issues')).toContain('仅分析已有证据');
    expect(prompt('preflight_monkey')).not.toContain('再 run_monkey');
    expect(prompt('export_monkey_case')).toContain('ready:false');
    expect(prompt('minimize_monkey_issue')).toContain('原探索 runId');
  });

  it('binds each human handoff to the live device, phase and original run', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'monkey-session-'));
    const runId = randomUUID(),
      deviceId = 'emulator-5580';
    const directory = join(workspace, '.flutter-pilot', 'reports', runId);
    const handoff = { phase: 'login', platform: 'android', deviceId, since: Date.now() };
    const state = {
      runId,
      status: 'waiting_login',
      heartbeat: Date.now(),
      plan: { device: deviceId },
      handoff,
    };
    try {
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, 'monkey.json'), JSON.stringify(state));
      await writeFile(join(directory, '..', 'handoff-' + runId), '');
      expect(await activeMonkeySessions(workspace)).toEqual([{ ...handoff, runId, status: 'waiting_login' }]);
      expect(await planQuickMonkey(workspace, { existingOnly: true, deviceId })).toMatchObject({
        runId,
        deviceId,
        status: 'waiting_login',
      });
      await expect(
        planQuickMonkey(workspace, { existingOnly: true, deviceId: 'wrong' }),
      ).rejects.toMatchObject({ code: 'MONKEY_SESSION_REQUIRED' });
      expect(prompt('quick_run_monkey')).toContain('manualLogin');
      expect(prompt('resume_monkey_run')).toContain('waiting_release');
      const args = { sessionId: 'current', runId, deviceId, phase: 'login' };
      expect(parseTool('resume_monkey_run', args)).toEqual(args);
      await expect(controlMonkey(workspace, runId, 'resume')).rejects.toMatchObject({
        code: 'HANDOFF_MISMATCH',
      });
      await expect(
        controlMonkey(workspace, runId, 'resume', { ...args, phase: 'release' }),
      ).rejects.toMatchObject({ code: 'HANDOFF_MISMATCH' });
      await expect(
        controlMonkey(workspace, runId, 'resume', { ...args, deviceId: 'wrong' }),
      ).rejects.toMatchObject({ code: 'HANDOFF_MISMATCH' });
      expect(await readdir(directory)).toEqual(['monkey.json']);
      await controlMonkey(workspace, runId, 'resume', args);
      expect(JSON.parse(await readFile(join(directory, 'login-confirmed'), 'utf8'))).toEqual(handoff);
      await writeFile(join(directory, 'monkey.json'), JSON.stringify({ ...state, heartbeat: 0 }));
      expect(await activeMonkeySessions(workspace)).toEqual([]);
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it('exposes a minimal MCP request and keeps automatic discovery read-only', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'pilot-quick-monkey-'));
    const project = join(workspace, '.flutter-pilot');
    try {
      expect(parseTool('quick_run_monkey', { sessionId: 'local' })).toEqual({ sessionId: 'local' });
      expect(() =>
        parseTool('quick_run_monkey', { sessionId: 'local', flutterIsolation: 'verified_test_host' }),
      ).toThrow();
      expect(prompt('monkey_testing')).toContain('quick_run_monkey({sessionId})');
      expect(prompt('plan_quick_monkey')).toContain('只调用只读计划');
      expect(JSON.stringify(getUsageGuide('overview'))).toContain('quick_run_monkey');
      const markdown = await readFile('resources/testing/docs/monkey.md', 'utf8');
      for (const [, example] of markdown.matchAll(/\x60\x60\x60json\n([\s\S]*?)\n\x60\x60\x60/g)) {
        const value = JSON.parse(example);
        if (Object.hasOwn(value, 'widgetKeys') || Object.hasOwn(value, 'testIds'))
          expect(monkeyIgnoreTargets.parse(value)).toEqual(value);
        else expect(monkeyDefaults.safeParse(value).success).toBe(true);
      }
      await mkdir(project);
      await writeFile(
        join(project, 'suites.json'),
        JSON.stringify({
          version: 1,
          runtime: 'web',
          webUrl: 'http://127.0.0.1:1/',
        }),
      );
      await expect(planQuickMonkey(workspace, {})).rejects.toMatchObject({
        code: 'WEB_STATIC_ASSETS_REQUIRED',
      });
      await expect(planQuickMonkey(workspace, { webAssets: ['/'], manualLogin: true })).rejects.toMatchObject(
        { code: 'WRONG_MONKEY_RUNTIME' },
      );
      const plan = await planQuickMonkey(workspace, { maxSteps: 2, webAssets: ['/'] });
      expect(plan).toMatchObject({ runtime: 'web', start: 'observe', limits: { maxSteps: 2 } });
      expect(await readdir(project)).toEqual(['suites.json']);
      const ignores = join(project, 'monkey-ignore.json');
      const options = {
        maxSteps: 2,
        webAssets: ['/'],
        ignoreTargets: { testIds: ['protected', 'session-only'] },
      };
      const beforeIgnoreFile = await planQuickMonkey(workspace, options);
      await writeFile(ignores, JSON.stringify({ widgetKeys: ['42', 42], testIds: ['protected'] }));
      const protectedPlan = await planQuickMonkey(workspace, options);
      expect(protectedPlan).toMatchObject({
        ignoreTargets: { widgetKeys: ['42', 42], testIds: ['protected', 'session-only'] },
      });
      if (!('definitionHash' in beforeIgnoreFile) || !('definitionHash' in protectedPlan))
        throw new Error('预检应返回运行配置指纹');
      expect(protectedPlan.definitionHash).not.toBe(beforeIgnoreFile.definitionHash);
      await writeFile(ignores, '{"widgetKeys":[false]}');
      await expect(planQuickMonkey(workspace, { webAssets: ['/'] })).rejects.toMatchObject({
        code: 'INVALID_MONKEY_IGNORE_TARGETS',
        message: expect.stringContaining('.flutter-pilot/monkey-ignore.json'),
      });
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it('writes independent Monkey settings and uses them for profile discovery and preflight', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'pilot-monkey-settings-'));
    const project = join(workspace, '.flutter-pilot');
    const launch = join(project, 'suites.json');
    const legacy = JSON.stringify({
      version: 1,
      runtime: 'web',
      webUrl: 'http://127.0.0.1:1/',
      monkeyDefaults: { webAssets: ['/'] },
      monkeyProfiles: [{ id: 'old', name: 'Old', runtime: 'web', start: 'observe' }],
    });
    try {
      await mkdir(project);
      await writeFile(launch, legacy);
      const before = await readMonkeySettingsEditor(project);
      expect(before).toMatchObject({
        hasFile: false,
        settings: { monkeyDefaults: { webAssets: ['/'] }, monkeyProfiles: [{ id: 'old' }] },
      });
      expect((await listMonkeyProfiles(workspace)).profiles[0].id).toBe('old');
      const config = {
        monkeyDefaults: { webAssets: ['/', '/bundle.js'] },
        monkeyProfiles: [
          {
            id: 'new',
            name: 'New',
            runtime: 'web',
            start: 'observe',
            webAssets: ['/'],
            mode: 'stress',
            limits: { maxSteps: 24 },
            strategy: { smart: 0, random: 10, stress: 90 },
          },
        ],
        monkeyLive: { allowedHosts: ['API.EXAMPLE.TEST'], denyActions: ['remove'] },
      };
      const saved = await saveMonkeySettings(project, config, before.revision!);
      expect(saved).toMatchObject({ hasFile: true, settings: config });
      expect(await readFile(launch, 'utf8')).toBe(legacy);
      expect((await listMonkeyProfiles(workspace)).profiles.map(({ id }) => id)).toEqual(['new']);
      expect((await readMonkeyProject(workspace)).config.monkeyLive?.allowedHosts).toEqual([
        'api.example.test',
      ]);
      await expect(preflightMonkey(workspace, { profileId: 'new' })).resolves.toMatchObject({
        profile: { mode: 'stress', limits: { maxSteps: 24 }, strategy: { stress: 90 } },
      });
      await expect(planQuickMonkey(workspace, { profileId: 'new' })).resolves.toMatchObject({
        profileId: 'new',
        mode: 'stress',
        limits: { maxSteps: 24 },
      });
      await expect(saveMonkeySettings(project, {}, before.revision!)).rejects.toMatchObject({
        code: 'EDIT_CONFLICT',
      });
      await expect(
        saveMonkeySettings(project, { monkeyLive: { allowedWrites: [] } }, saved.revision),
      ).rejects.toMatchObject({ code: 'INVALID_MONKEY_SETTINGS' });
      await saveMonkeySettings(project, {}, saved.revision);
      expect((await listMonkeyProfiles(workspace)).profiles).toEqual([]);
      expect((await readMonkeyProject(workspace)).config.monkeyDefaults).toBeUndefined();
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it('reuses the Mock and entry already referenced by a host test and reports real ambiguity', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'pilot-quick-monkey-source-'));
    const project = join(workspace, '.flutter-pilot');
    try {
      await mkdir(project);
      const scenes = new SceneStore(project);
      await scenes.load();
      await scenes.importPackage(
        {
          version: 2,
          scenes: ['home', 'secondary'].map((id) => ({
            id,
            name: id,
            wsRules: [],
            httpRules: [
              {
                id: id + '-data',
                name: 'Synthetic data',
                enabled: true,
                priority: 0,
                match: { method: 'GET', path: '/fixture' },
                mock: { status: 200, headers: {}, body: '{}' },
              },
            ],
            targets: { go: { source: 'web', testId: 'go' } },
            actions: [{ id: 'login', name: 'Login', steps: [{ id: 'login', type: 'tap', target: 'go' }] }],
          })),
        },
        false,
      );
      await writeFile(
        join(project, 'suites.json'),
        JSON.stringify({
          version: 1,
          runtime: 'web',
          webUrl: 'http://127.0.0.1:1/',
          monkeyDefaults: { webAssets: ['/'] },
        }),
      );
      const test = (sceneId: string) => ({
        id: 'test-' + sceneId,
        name: 'Existing host test',
        sceneId,
        action: { sceneId, actionId: 'login' },
        setup: [{ action: { sceneId, actionId: 'login' } }],
        expect: { ui: [{ id: 'ready', selector: { source: 'web', testId: 'go' }, state: 'visible' }] },
      });
      await writeFile(join(project, 'tests.json'), JSON.stringify({ version: 2, tests: [test('home')] }));
      expect(await planQuickMonkey(workspace, {})).toMatchObject({
        mockSceneId: 'home',
        setup: { sceneId: 'home', actionId: 'login' },
        start: 'observe',
        limits: { durationSeconds: 1800 },
      });
      await writeFile(
        join(project, 'tests.json'),
        JSON.stringify({ version: 2, tests: [test('home'), test('secondary')] }),
      );
      await expect(planQuickMonkey(workspace, {})).rejects.toMatchObject({ code: 'MONKEY_MOCK_AMBIGUOUS' });
      expect(await planQuickMonkey(workspace, { mockSceneId: 'secondary' })).toMatchObject({
        mockSceneId: 'secondary',
        setup: { sceneId: 'secondary', actionId: 'login' },
      });
      await writeFile(
        join(project, 'suites.json'),
        JSON.stringify({
          version: 1,
          runtime: 'web',
          webUrl: 'http://127.0.0.1:1/',
          monkeyDefaults: {
            webAssets: ['/'],
            mockSceneId: 'home',
            setup: { sceneId: 'home', actionId: 'login' },
            reset: { sceneId: 'home', actionId: 'login' },
          },
        }),
      );
      const switched = await planQuickMonkey(workspace, { mockSceneId: 'secondary' });
      expect(switched).toMatchObject({
        mockSceneId: 'secondary',
        setup: { sceneId: 'secondary', actionId: 'login' },
        start: 'observe',
      });
      expect('reset' in switched && switched.reset).toBeUndefined();
      expect(await readdir(project)).not.toContain('reports');
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== 'darwin')(
    'queues a stopped dedicated iOS simulator before attempting boot',
    async () => {
      const workspace = await mkdtemp(join(tmpdir(), 'pilot-quick-ios-plan-'));
      const project = join(workspace, '.flutter-pilot');
      const boot = join(workspace, 'boot-receipt');
      try {
        const device = randomUUID();
        const inventory = JSON.stringify({
          devices: {
            'com.apple.CoreSimulator.SimRuntime.iOS-fixture': [
              { name: 'Flutter Pilot Test', udid: device, isAvailable: true, state: 'Shutdown' },
            ],
          },
        });
        await mkdir(project);
        await writeFile(join(workspace, 'main.dart'), 'void main() {}');
        const scenes = new SceneStore(project);
        await scenes.load();
        await scenes.importPackage(
          { version: 2, scenes: [{ id: 'mock', name: 'Synthetic', httpRules: [], wsRules: [] }] },
          false,
        );
        await writeFile(
          join(project, 'suites.json'),
          JSON.stringify({
            version: 1,
            entry: 'main.dart',
            monkeyDefaults: {
              mockSceneId: 'mock',
            },
          }),
        );
        await writeFile(
          join(workspace, 'xcrun'),
          [
            '#!/bin/sh',
            'if [ "$2" = list ]; then printf "%s" "$PILOT_TEST_SIMULATOR_INVENTORY"; exit 0; fi',
            'if [ "$2" = bootstatus ]; then printf "%s" "$3" > "$PILOT_TEST_BOOT_RECEIPT"; exit 1; fi',
            'exit 2',
          ].join('\n'),
          { mode: 0o700 },
        );
        const invoke = async (subcommand: string, ...flags: string[]) => {
          const { stdout } = await promisify(execFile)(
            process.execPath,
            [resolve('dist/pilot-debug.mjs'), 'monkey', subcommand, '--project', workspace, ...flags],
            {
              timeout: 45000,
              env: {
                ...process.env,
                PATH: workspace + ':' + process.env.PATH,
                PILOT_TEST_BOOT_RECEIPT: boot,
                PILOT_TEST_SIMULATOR_INVENTORY: inventory,
              },
            },
          );
          return JSON.parse(stdout);
        };
        expect(await invoke('plan')).toMatchObject({ device, environment: { simulatorNeedsBoot: true } });
        await expect(readFile(boot)).rejects.toMatchObject({ code: 'ENOENT' });
        await writeFile(join(workspace, 'quiet.json'), JSON.stringify({ openReport: false }));
        const { runId, status } = await invoke('quick', '--file', join(workspace, 'quiet.json'));
        expect(status).toBe('queued');
        for (let n = 0; n < 20; n++) {
          const run = await invoke('status', '--run-id', runId);
          if (run.finishedAt) {
            expect(run).toMatchObject({
              status: 'failed',
              reason: 'TEST_SIMULATOR_REQUIRED',
              cleanup: 'confirmed',
              steps: 0,
            });
            expect(await readFile(boot, 'utf8')).toBe(device);
            expect(await readFile(run.report, 'utf8')).toContain('TEST_SIMULATOR_REQUIRED');
            return;
          }
          await delay(200);
        }
        throw new Error('Boot failure did not reach terminal status');
      } finally {
        await rm(workspace, { recursive: true, force: true });
      }
    },
    15000,
  );

  it('explains a patch-generated Flutter entry instead of printing only an error code', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'monkey-missing-entry-'));
    const project = join(workspace, '.flutter-pilot');
    const launch = { version: 1, runtime: 'strict_mock', entry: 'lib/main_flutter_pilot.dart' };
    const plan = () => cli('plan', '--project', workspace);
    try {
      await mkdir(project);
      await writeFile(join(project, 'suites.json'), JSON.stringify(launch));
      const missing = plan();
      expect(missing.status).toBe(2);
      expect(missing.stderr).toContain('INVALID_SUITE');
      expect(missing.stderr).toContain('lib/main_flutter_pilot.dart');
      expect(missing.stderr).toContain('isolatedHost');
      // A generated entry passes discovery, then asks only for the missing Mock Scene.
      const isolatedHost = { include: ['lib'], patches: [{ file: 'host.patch' }] };
      await writeFile(join(project, 'suites.json'), JSON.stringify({ ...launch, isolatedHost }));
      expect(plan().stderr).toContain('MONKEY_MOCK_REQUIRED');
      expect(await readdir(project)).toEqual(['suites.json']);
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it('passes the actual preflight error code over local MCP IPC without creating a run', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'monkey-entry-review-'));
    const project = join(workspace, '.flutter-pilot');
    const registryRoot = join(workspace, 'sessions');
    const sessionId = 'local';
    const server = new McpSessionServer({
      registryRoot,
      workspace,
      sessionId,
      name: 'entry-review',
      describe: () => ({}),
      call: async (tool, { sessionId: _, ...input }, { signal }) => {
        expect(tool).toBe('preflight_monkey');
        return preflightMonkey(workspace, input, signal);
      },
    });
    try {
      await mkdir(project);
      await writeFile(join(project, 'tests.json'), JSON.stringify({ version: 2, tests: [] }));
      await writeFile(
        join(project, 'suites.json'),
        JSON.stringify({ version: 1, runtime: 'web', webUrl: 'http://127.0.0.1:1/', suites: [] }),
      );
      await server.start();
      const [descriptor] = await discoverSessions(registryRoot);
      await expect(
        requestSession(descriptor, {
          kind: 'call',
          tool: 'preflight_monkey',
          args: { sessionId, profileId: 'missing' },
        }),
      ).rejects.toMatchObject({ code: 'MONKEY_PROFILE_NOT_FOUND' });
      expect(await readdir(project)).not.toContain('reports');
    } finally {
      await server.stop();
      await rm(workspace, { recursive: true, force: true });
    }
  });
});
