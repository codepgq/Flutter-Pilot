import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTool } from '../src/mcp/tools';
import { ensureProjectDocs, openProjectBinding } from '../src/project';
import { monkeySettingsSchema } from '../src/testing/monkey/settings';
import { TestStore } from '../src/testing/store';
import { quickGroups, quickTimeline } from '../src/testing/quick-test';
import { readDebugProject, readQuickProject, debugSelection } from '../src/testing/debug-runner';
import { SceneStore } from '../src/scenes';
import { compileSceneAction } from '../src/workflows/model';
import {
  readMonkeyIgnoreEditor,
  readMonkeyIgnoreTargets,
  saveMonkeyIgnoreFile,
} from '../src/testing/monkey/ignore-file';

let root: string;
let workspace: string;
let legacy: string;
const rule = {
  id: 'saved-rule',
  name: 'Saved example',
  enabled: true,
  priority: 0,
  match: { path: '/sample' },
  mock: { status: 200, headers: {}, body: '{"sample":true}' },
};
const json = async (file: string) => JSON.parse(await readFile(file, 'utf8'));
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'flutter-pilot-project-'));
  workspace = join(root, 'flutter-project');
  legacy = join(root, 'private-legacy');
  await mkdir(workspace);
  await mkdir(legacy);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('project-local identity and configuration', () => {
  it('preserves and validates the independent project VM auto-connect setting', async () => {
    const binding = await openProjectBinding(workspace, legacy);
    const config = { ...binding.config, settings: { autoStart: true, autoConnectVm: false } };
    await writeFile(binding.file, JSON.stringify(config));
    expect((await binding.reload()).settings).toEqual({ autoStart: true, autoConnectVm: false });
    await binding.saveConnection({ mode: 'proxy' });
    expect((await json(binding.file)).settings.autoConnectVm).toBe(false);
    await writeFile(binding.file, JSON.stringify({ ...config, settings: { autoConnectVm: 'yes' } }));
    await expect(binding.reload()).rejects.toThrow('settings.autoConnectVm 必须是布尔值');
  });
  it('creates a stable UUID with VM default and ordinary private-permission files', async () => {
    const binding = await openProjectBinding(workspace, legacy);
    expect(binding.config).toMatchObject({ version: 1, name: 'flutter-project', connection: { mode: 'vm' } });
    expect(binding.projectId).toMatch(/^[0-9a-f-]{36}$/);
    expect(binding.rulesDirectory).toBe(join(await realpath(workspace), '.flutter-pilot'));
    expect(await json(join(binding.directory, 'scenes/index.json'))).toMatchObject({
      version: 2,
      scenes: [],
    });
    expect(await json(binding.launchFile)).toEqual({ version: 1, profiles: [] });
    await writeFile(
      binding.launchFile,
      JSON.stringify({
        version: 1,
        profiles: [{ id: 'manual', name: 'Manual', type: 'flutter', configuration: 'App' }],
      }),
    );
    const reopened = await openProjectBinding(workspace, legacy);
    expect(reopened.projectId).toBe(binding.projectId);
    expect((await json(binding.launchFile)).profiles[0].id).toBe('manual');
    expect((await lstat(binding.file)).mode & 0o777).toBe(0o600);
    expect((await lstat(binding.directory)).mode & 0o777).toBe(0o700);
    const copy = binding.config;
    copy.name = 'not persisted';
    expect(binding.config.name).toBe('flutter-project');
  });

  it('preserves legacy rule files without loading them and imports only the connection', async () => {
    const connection = {
      lan: false,
      connectionHost: '127.0.0.1',
      port: 8080,
      configuredPort: 8080,
      androidDevices: ['private-serial'],
      wsUrl: 'ws://private-token/ws',
    };
    const document = { version: 1, rules: [rule] };
    await writeFile(join(legacy, 'connection.json'), JSON.stringify(connection));
    await writeFile(join(legacy, 'rules.json'), JSON.stringify(document));
    await mkdir(join(workspace, '.flutter-pilot'));
    await writeFile(join(workspace, '.flutter-pilot', 'rules.json'), JSON.stringify(document));
    const binding = await openProjectBinding(workspace, legacy);
    expect(binding.config.connection).toEqual({
      mode: 'proxy',
      lan: false,
      connectionHost: '127.0.0.1',
      port: 8080,
      configuredPort: 8080,
    });
    expect((await json(join(binding.directory, 'scenes/index.json'))).scenes).toEqual([]);
    expect(await json(join(legacy, 'rules.json'))).toEqual(document);
    expect(await json(join(legacy, 'connection.json'))).toEqual(connection);
    expect(await readFile(binding.file, 'utf8')).not.toContain('private-');
    await binding.saveConnection({ mode: 'vm' });
    await writeFile(join(legacy, 'rules.json'), JSON.stringify({ version: 1, rules: [] }));
    const reopened = await openProjectBinding(workspace, legacy);
    expect(reopened.config.connection.mode).toBe('vm');
    expect((await json(join(binding.directory, 'scenes/index.json'))).scenes).toEqual([]);
  });

  it('preserves manually edited settings and unknown fields when saving connection changes', async () => {
    const binding = await openProjectBinding(workspace, legacy);
    await writeFile(
      binding.file,
      JSON.stringify({
        ...binding.config,
        name: 'Team project',
        notes: { text: 'keep me' },
        settings: { retentionDays: 30 },
        connection: { mode: 'vm', futureField: 'keep this too' },
      }),
    );
    await binding.saveConnection({
      mode: 'proxy',
      port: 18080,
      androidDevices: ['never-save'],
      wsUrl: 'ws://never-save/ws',
    } as any);
    expect(await json(binding.file)).toMatchObject({
      name: 'Team project',
      notes: { text: 'keep me' },
      settings: { retentionDays: 30 },
      connection: { mode: 'proxy', port: 18080, futureField: 'keep this too' },
    });
    expect(await readFile(binding.file, 'utf8')).not.toContain('never-save');
    expect((await binding.reload()).name).toBe('Team project');
  });

  it('copied project files retain identity but settings and rules remain local to each directory', async () => {
    const first = await openProjectBinding(workspace, legacy);
    const secondWorkspace = join(root, 'second-copy');
    await cp(workspace, secondWorkspace, { recursive: true });
    const second = await openProjectBinding(secondWorkspace, join(root, 'empty-other-private-storage'));
    expect(first.projectId).toBe(second.projectId);
    expect(first.directory).not.toBe(second.directory);
    await second.saveConnection({ mode: 'proxy' });
    expect((await first.reload()).connection.mode).toBe('vm');
    expect((await second.reload()).connection.mode).toBe('proxy');
    const doc = await json(join(second.directory, 'scenes/index.json'));
    doc.scenes.push({ id: 'other', directory: 'other' });
    await writeFile(join(second.directory, 'scenes/index.json'), JSON.stringify(doc));
    expect((await json(join(first.directory, 'scenes/index.json'))).scenes).toEqual([]);
  });

  it('concurrent initializers see one winning UUID and leave no temporary files', async () => {
    const bindings = await Promise.all(
      Array.from({ length: 8 }, () => openProjectBinding(workspace, legacy)),
    );
    expect(new Set(bindings.map((binding) => binding.projectId)).size).toBe(1);
    expect((await readdir(bindings[0].directory)).sort()).toEqual([
      'docs',
      'launch.json',
      'project.json',
      'scenes',
    ]);
    expect((await readdir(join(bindings[0].directory, 'docs'))).sort()).toEqual([
      '.gitignore',
      'README.md',
      'example',
      'monkey.md',
      'viktor-guide.md',
    ]);
  });

  it('keeps the guide out of the live catalogue and validates both documented installation paths', async () => {
    const { directory } = await openProjectBinding(workspace, legacy, { deferScenes: true });
    const sample = join(directory, 'docs/example');
    const guide = await readFile(join(directory, 'docs/README.md'), 'utf8');
    for (const [, path] of guide.matchAll(/\]\((example\/[^)]+)\)/g))
      expect((await lstat(join(directory, 'docs', path))).isFile()).toBe(true);
    expect(guide).toContain('get_interactive_elements');
    for (const term of ['mock_scene', 'real_api', 'requiresLogin', 'resume_test_run', '已登录，继续测试'])
      expect(guide).toContain(term);
    const examples = await json(join(sample, 'interactive-elements.json'));
    expect(examples.map((item: { tool: string }) => item.tool)).toEqual([
      'get_interactive_elements',
      'tap',
      'get_interactive_elements',
      'scroll',
      'get_interactive_elements',
      'enter_text',
    ]);
    for (const item of examples) parseTool(item.tool, item.arguments);
    for (const item of await json(join(sample, 'network-inspection.json')))
      expect(parseTool(item.tool, item.arguments)).toEqual(item.arguments);
    const snippets = [...guide.matchAll(/```json\n([\s\S]*?)\n```/g)].map((match) => JSON.parse(match[1]));
    const mapping = snippets.find((item) => item.file);
    const minimal = snippets.find((item) => item.testVersion);
    const search = snippets.find((item) => item.id === 'search_help');
    const tests = new TestStore(directory);
    expect((await tests.read()).tests).toEqual([]);
    const scenes = new SceneStore(directory, legacy);
    await scenes.load();
    expect(scenes.listScenes().total).toBe(0);
    const bundle = await json(join(sample, 'scene-package.json'));
    const [sceneId, mockId] = await scenes.importPackage(bundle);
    await cp(join(sample, 'tests/cases'), join(directory, 'tests/cases'), { recursive: true });
    const caseFile = join(directory, 'tests/cases/help_visible.json');
    const value = await json(caseFile);
    value.action.sceneId = sceneId;
    await writeFile(caseFile, JSON.stringify(value));
    expect(minimal.cases).toEqual([mapping]);
    await writeFile(join(directory, 'tests/index.json'), JSON.stringify(minimal));
    const [test] = (await tests.read()).tests;
    expect(test.id).toBe(mapping.id);
    const snapshot = await scenes.prepareSnapshot([test.action], null);
    const compiled = compileSceneAction(snapshot, test.action.sceneId, test.action.actionId, {});
    expect(compiled.steps.map((step) => step.tool)).toEqual(['wait_for_widget', 'tap']);
    expect(compiled.steps[1].args.selector).toMatchObject({ source: 'flutter', key: 'home.helpButton' });
    const real = await json(join(sample, 'help-real.json'));
    expect(real.action.sceneId).toBe(bundle.scenes[0].id);
    real.action.sceneId = sceneId;
    const suite = snippets.find((item) => item.id === 'navigation_real');
    const realMapping = { id: real.id, file: 'help_real.json' };
    const suiteMapping = { id: suite.id, file: 'navigation_real.json' };
    await mkdir(join(directory, 'tests/suites'));
    await writeFile(join(directory, 'tests/cases', realMapping.file), JSON.stringify(real));
    await writeFile(join(directory, 'tests/suites', suiteMapping.file), JSON.stringify(suite));
    const index = join(directory, 'tests/index.json');
    await writeFile(
      index,
      JSON.stringify({
        ...minimal,
        cases: [...minimal.cases, realMapping],
        launch: { version: 1 },
        suites: [suiteMapping],
      }),
    );
    const connected = await readQuickProject(directory);
    const [, live] = connected.tests.tests;
    expect(live).toMatchObject({
      mode: 'real_api',
      requiresLogin: true,
      expect: { http: [{ mocked: false }] },
    });
    expect(compileSceneAction(snapshot, live.action.sceneId, live.action.actionId, {}).steps).toHaveLength(2);
    const mockedFile = join(directory, 'tests/cases/help_mocked.json');
    const mocked = await json(mockedFile);
    expect(mocked.mode).toBe('mock_scene');
    expect(mocked.action.sceneId).toBe(bundle.scenes[0].id);
    expect(mocked.sceneId).toBe(bundle.scenes[1].id);
    mocked.action.sceneId = sceneId;
    mocked.sceneId = mockId;
    await writeFile(mockedFile, JSON.stringify(mocked));
    await cp(join(sample, 'tests/index.json'), join(directory, 'tests/index.json'));
    await cp(join(sample, 'tests/suites'), join(directory, 'tests/suites'), { recursive: true });
    const [, registered] = (await tests.read()).tests;
    expect(registered.action).toEqual(live.action);
    const environment = await scenes.prepareSnapshot([registered.action], registered.sceneId);
    const rule = environment.scenes.find((scene) => scene.id === mockId)!.httpRules[0];
    expect(rule.enabled).toBe(true);
    const title = JSON.parse(rule.mock!.body).data.title;
    expect(registered.expect.http).toMatchObject([
      { match: rule.match, status: rule.mock!.status, mocked: true, responseJson: { '/data/title': title } },
    ]);
    expect(registered.expect.ui).toMatchObject([{ state: 'text_equals', text: title }]);
    await mkdir(join(workspace, 'lib'));
    await writeFile(join(workspace, 'lib/pilot_debug.dart'), 'void main() {}');
    const project = await readDebugProject(workspace);
    expect(debugSelection(project.config, project.tests, { suite: 'navigation_smoke' }).cases).toMatchObject([
      { testId: registered.id },
    ]);

    const isolated = await json(join(sample, 'isolated-launch.json'));
    await mkdir(join(workspace, isolated.flutterRoot), { recursive: true });
    const generated = await readDebugProject(workspace, {
      file: 'suites.json',
      raw: JSON.stringify({ ...isolated, suites: project.config.suites }),
    });
    expect(generated.entry).toBe('lib/main_flutter_pilot.dart');
    expect(generated.config.isolatedHost?.patches).toEqual([{ file: 'ios-host.patch' }]);

    const combined = await json(index);
    combined.cases.push(realMapping);
    combined.suites.push(suiteMapping);
    await writeFile(index, JSON.stringify(combined));
    const together = await readQuickProject(directory);
    const available = together.config.suites.map((item) => item.id);
    for (const [id, testId] of [
      ['navigation_smoke', registered.id],
      ['navigation_real', real.id],
    ]) {
      const groups = quickGroups(JSON.stringify({ suites: [id] }), available);
      expect(quickTimeline(together, groups, 'business')).toMatchObject([{ suite: id, cases: [{ testId }] }]);
    }
    const launch = await json(join(sample, 'vm-launch.json'));
    await writeFile(join(workspace, 'lib/main.dart'), 'void main() {}');
    const candidate = (policy: string | undefined) =>
      readDebugProject(workspace, {
        file: 'suites.json',
        raw: JSON.stringify({
          ...launch,
          startupPolicy: policy,
          suites: [{ id: 'vm', fixture: 'guest', cases: [registered.id] }],
        }),
      });
    await expect(candidate(undefined)).rejects.toMatchObject({ code: 'INVALID_SUITE' });
    const vm = await candidate(launch.startupPolicy);
    expect(debugSelection(vm.config, vm.tests, { testId: registered.id }).cases[0].fixture).toBe('guest');
    const navigation = bundle.scenes[0];
    navigation.targets.searchInput = { source: 'flutter', key: 'help.search' };
    navigation.targets.searchSubmit = { source: 'flutter', key: 'help.submit' };
    navigation.actions.push(search);
    const [searchScene] = await scenes.importPackage(bundle);
    const actions = await scenes.prepareSnapshot([{ sceneId: searchScene, actionId: search.id }]);
    const steps = compileSceneAction(actions, searchScene, search.id, { keyword: '退款' }).steps;
    expect(steps.map((step) => step.tool)).toEqual([
      'wait_for_widget',
      'enter_text',
      'hide_keyboard',
      'wait_for_widget',
      'tap',
    ]);
    expect(steps[1].args.text).toBe('退款');
  });

  it('overwrites shipped docs without backups and ignores generated docs in Git', async () => {
    const { directory } = await openProjectBinding(workspace, legacy);
    const guide = join(directory, 'docs/README.md');
    const template = join(directory, 'docs/example/tests/cases/help_visible.json');
    const real = join(directory, 'docs/example/help-real.json');
    const gitignore = join(directory, 'docs/.gitignore');
    await writeFile(gitignore, '/private.md');
    await writeFile(join(directory, 'docs/team.md'), 'team notes');
    await writeFile(real, 'custom example');
    await writeFile(guide, 'custom guide');
    await writeFile(join(directory, 'docs/monkey.md'), 'custom monkey guide');
    await rm(template);
    await openProjectBinding(workspace, legacy);
    expect(await readFile(guide, 'utf8')).toBe(await readFile('resources/testing/docs/README.md', 'utf8'));
    const backups = join(directory, 'docs/backups');
    await expect(lstat(backups)).rejects.toMatchObject({ code: 'ENOENT' });
    const oldGuide = join(backups, 'old-batch/README.md');
    await mkdir(join(backups, 'old-batch'), { recursive: true });
    await writeFile(oldGuide, 'previously archived guide');
    const rules = await readFile(gitignore, 'utf8');
    await ensureProjectDocs(directory);
    expect(await readdir(backups)).toEqual(['old-batch']);
    expect(await readFile(oldGuide, 'utf8')).toBe('previously archived guide');
    expect(await readFile(gitignore, 'utf8')).toBe(rules);
    expect(await readFile(gitignore, 'utf8')).toMatch(/^\/private\.md\n/);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: workspace, encoding: 'utf8' });
    git('init', '-q');
    const ignored = [
      'README.md',
      'monkey.md',
      'viktor-guide.md',
      'example/help-real.json',
      'backups/old-batch/README.md',
    ];
    const generated = ignored.map((path) => `.flutter-pilot/docs/${path}`);
    expect(
      git('check-ignore', '--', ...generated)
        .trim()
        .split('\n'),
    ).toEqual(generated);
    expect(git('ls-files', '--others', '--exclude-standard', '--', '.flutter-pilot/docs')).toBe(
      '.flutter-pilot/docs/.gitignore\n.flutter-pilot/docs/team.md\n',
    );
    expect(await readFile(real, 'utf8')).toBe(
      await readFile('resources/testing/docs/example/help-real.json', 'utf8'),
    );
    expect(await readFile(join(directory, 'docs/monkey.md'), 'utf8')).toBe(
      await readFile('resources/testing/docs/monkey.md', 'utf8'),
    );
    expect((await json(join(directory, 'docs/example/monkey-profiles.json'))).monkeyProfiles).toHaveLength(2);
    expect(await readMonkeyIgnoreTargets(join(directory, 'docs/example'))).toEqual({
      widgetKeys: ['monkey.delete', '42', 42],
      testIds: ['delete', 'confirm-delete'],
    });
    expect(monkeySettingsSchema.parse(await json(join(directory, 'docs/example/monkey.json')))).toMatchObject(
      {
        monkeyDefaults: {
          mode: 'planned',
          planning: { focus: [{ entry: { route: '/' }, weight: 2 }] },
          deferTargets: { testIds: ['external-help'] },
        },
        monkeyProfiles: [{ id: 'web_smoke', runtime: 'web' }],
      },
    );
    expect(await readFile(join(directory, 'docs/example/monkey.json'), 'utf8')).toBe(
      await readFile('resources/testing/docs/example/monkey.json', 'utf8'),
    );
    for (const { tool, arguments: args } of await json(join(directory, 'docs/example/monkey-quick.json')))
      expect(parseTool(tool, args)).toMatchObject(args);
    expect((await json(template)).id).toBe('help_visible');
  });

  it('rejects external example paths', async () => {
    const { directory } = await openProjectBinding(workspace, legacy);
    const cases = join(directory, 'docs/example/tests/cases');
    await rm(cases, { recursive: true });
    await symlink(legacy, cases);
    await expect(ensureProjectDocs(directory)).rejects.toThrow('符号链接');
    await expect(lstat(join(legacy, 'help_visible.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('creates the project Monkey ignore file by saving and preserves edits from another editor', async () => {
    const { directory } = await openProjectBinding(workspace, legacy);
    const path = join(directory, 'monkey-ignore.json');
    expect(await readMonkeyIgnoreTargets(directory)).toBeUndefined();
    expect(await readMonkeyIgnoreEditor(directory)).toMatchObject({ revision: null });
    const saved = await saveMonkeyIgnoreFile(
      directory,
      '{"widgetKeys":["42",42,42],"testIds":["leave"]}',
      null,
    );
    expect(saved.targets).toEqual({ widgetKeys: ['42', 42], testIds: ['leave'] });
    expect(await readMonkeyIgnoreEditor(directory)).toEqual({
      targets: saved.targets,
      revision: saved.revision,
    });
    expect(await readMonkeyIgnoreTargets(directory)).toEqual({
      widgetKeys: ['42', 42],
      testIds: ['leave'],
    });
    await expect(saveMonkeyIgnoreFile(directory, '{"testIds":[42]}', saved.revision)).rejects.toMatchObject({
      code: 'INVALID_MONKEY_IGNORE_TARGETS',
    });
    await writeFile(path, '{"testIds":["edited"]}');
    await expect(saveMonkeyIgnoreFile(directory, '{}', saved.revision)).rejects.toMatchObject({
      code: 'EDIT_CONFLICT',
    });
    expect(await readMonkeyIgnoreTargets(directory)).toEqual({ testIds: ['edited'] });
    await writeFile(path, '{');
    const broken = await readMonkeyIgnoreEditor(directory);
    expect(broken.error).toContain('不是有效 JSON');
    await saveMonkeyIgnoreFile(directory, '{}', broken.revision!);
    expect(await readMonkeyIgnoreTargets(directory)).toEqual({ widgetKeys: [], testIds: [] });
  });

  it.each([
    ['version', { version: 2 }, 'version'],
    ['UUID', { projectId: '../other-project' }, 'UUID'],
    ['mode', { connection: { mode: 'unsupported' } }, 'mode'],
    ['port', { connection: { mode: 'vm', port: 80 } }, 'port'],
    ['host', { connection: { mode: 'vm', connectionHost: 'ws://secret-token/ws' } }, '主机'],
    ['retention', { settings: { retentionDays: 0 } }, 'retentionDays'],
    ['record count', { settings: { maxRecords: 100001 } }, 'maxRecords'],
    ['body limit', { settings: { maxBodyBytes: 512 } }, 'maxBodyBytes'],
    ['timeout', { settings: { breakpointTimeout: 301 } }, 'breakpointTimeout'],
    ['autoStart', { settings: { autoStart: 'true' } }, 'autoStart'],
  ])('does not reset invalid existing configuration: %s', async (_label, patch, hint) => {
    const binding = await openProjectBinding(workspace, legacy);
    const invalid = JSON.stringify({ ...binding.config, ...patch });
    await writeFile(binding.file, invalid);
    await expect(openProjectBinding(workspace, legacy)).rejects.toThrow(hint);
    expect(await readFile(binding.file, 'utf8')).toBe(invalid);
  });

  it('does not expose malformed JSON contents or overwrite invalid existing rules', async () => {
    const binding = await openProjectBinding(workspace, legacy);
    await writeFile(binding.file, '{"private-authentication-value": invalid');
    await expect(openProjectBinding(workspace, legacy)).rejects.not.toThrow('private-authentication-value');
    await writeFile(binding.file, JSON.stringify(binding.config));
    await writeFile(join(binding.directory, 'scenes/index.json'), '{"private-rule-value": invalid');
    await expect(openProjectBinding(workspace, legacy)).resolves.toBeDefined();
    // The resource repository reports root health and can retain the previous directory snapshot.
    expect(await readFile(join(binding.directory, 'scenes/index.json'), 'utf8')).toContain(
      'private-rule-value',
    );
  });

  it('rejects a changed UUID during reload or save until the workspace is reopened', async () => {
    const binding = await openProjectBinding(workspace, legacy);
    const { randomUUID } = await import('node:crypto');
    await writeFile(binding.file, JSON.stringify({ ...binding.config, projectId: randomUUID() }));
    await expect(binding.reload()).rejects.toThrow('UUID 已变更');
    await expect(binding.saveConnection({ mode: 'proxy' })).rejects.toThrow('UUID 已变更');
  });

  it.each(['directory', 'project', 'rules'])(
    'rejects a %s symlink and leaves the external target untouched',
    async (kind) => {
      const outside = join(root, 'outside');
      await mkdir(outside);
      if (kind === 'directory') await symlink(outside, join(workspace, '.flutter-pilot'));
      else {
        const binding = await openProjectBinding(workspace, legacy);
        const file = join(binding.directory, kind === 'project' ? 'project.json' : 'scenes/index.json');
        const target = join(outside, 'target.json');
        await writeFile(target, 'untouched');
        await rm(file);
        await symlink(target, file);
      }
      await expect(openProjectBinding(workspace, legacy)).rejects.toThrow('符号链接');
      if (kind !== 'directory')
        expect(await readFile(join(outside, 'target.json'), 'utf8')).toBe('untouched');
    },
  );

  it('reload rejects rules replaced by a symlink after initialization', async () => {
    const binding = await openProjectBinding(workspace, legacy);
    const rules = join(binding.directory, 'scenes/index.json');
    const target = join(root, 'external-rules.json');
    await writeFile(target, JSON.stringify({ version: 1, rules: [rule] }));
    await rm(rules);
    await symlink(target, rules);
    await expect(binding.reload()).rejects.toThrow('符号链接');
    expect((await json(target)).rules).toEqual([rule]);
  });

  it('recreated project cannot reimport legacy rules or connection claimed by the old UUID', async () => {
    await writeFile(join(legacy, 'rules.json'), JSON.stringify({ version: 1, rules: [rule] }));
    await writeFile(join(legacy, 'connection.json'), JSON.stringify({ mode: 'proxy' }));
    const first = await openProjectBinding(workspace, legacy);
    expect((await json(join(first.directory, 'scenes/index.json'))).scenes).toEqual([]);
    await rm(first.directory, { recursive: true });
    const recreated = await openProjectBinding(workspace, legacy);
    expect(recreated.projectId).not.toBe(first.projectId);
    expect(recreated.config.connection.mode).toBe('vm');
    expect((await json(join(recreated.directory, 'scenes/index.json'))).scenes).toEqual([]);
    expect((await json(join(legacy, 'project-binding.json'))).projectId).toBe(first.projectId);
    expect((await json(join(legacy, 'rules.json'))).rules).toEqual([rule]);
  });

  it('changing project UUID cannot import the old claimed rules when project rules are missing', async () => {
    const { randomUUID } = await import('node:crypto');
    await writeFile(join(legacy, 'rules.json'), JSON.stringify({ version: 1, rules: [rule] }));
    const first = await openProjectBinding(workspace, legacy);
    const nextId = randomUUID();
    await writeFile(first.file, JSON.stringify({ ...first.config, projectId: nextId }));
    await rm(join(first.directory, 'scenes/index.json'));
    const reopened = await openProjectBinding(workspace, legacy);
    expect(reopened.projectId).toBe(nextId);
    await expect(readFile(join(reopened.directory, 'scenes/index.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect((await json(join(legacy, 'project-binding.json'))).projectId).toBe(first.projectId);
  });

  it('reload rejects missing rules instead of allowing an empty in-memory overwrite', async () => {
    const binding = await openProjectBinding(workspace, legacy);
    await rm(join(binding.directory, 'scenes/index.json'));
    await expect(binding.reload()).rejects.toThrow('规则文件已移除');
  });
});
