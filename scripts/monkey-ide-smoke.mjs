import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runTests } from '@vscode/test-electron';
import { closeServer, listen, productionHost } from './web-test-support.mjs';

const root = resolve('.');
const quick = process.argv.includes('--quick');
const temp = await realpath(await mkdtemp(join(tmpdir(), 'pilot-monkey-ide-')));
const workspace = join(temp, 'workspace');
const userData = join(temp, 'user');
const configDir = join(workspace, '.flutter-pilot');
await mkdir(configDir, { recursive: true });
await mkdir(join(userData, 'User'), { recursive: true });
await writeFile(join(workspace, 'index.html'), '<button>Isolated fixture</button>');
await writeFile(
  join(userData, 'User', 'settings.json'),
  JSON.stringify({
    'security.workspace.trust.enabled': false,
    'workbench.startupEditor': 'none',
    'update.mode': 'none',
  }),
);
const server = createServer((_req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(
    '<!doctype html><button data-testid="fixture" onclick="this.dataset.count=+(this.dataset.count||0)+1">Fixture</button>' +
      '<button data-testid="fault" onclick="throw new Error(\'Synthetic boundary fault\')">Boundary fixture</button>',
  );
});
const port = await listen(server);
const storage = resolve(
  process.env.PILOT_BROWSER_STORAGE ?? 'artifacts/web-flutter-runtime/browser-validation',
);
let center;
try {
  await writeFile(join(configDir, 'tests.json'), JSON.stringify({ version: 2, tests: [] }));
  await writeFile(
    join(configDir, 'suites.json'),
    JSON.stringify({
      version: 1,
      runtime: 'web',
      webUrl: 'http://127.0.0.1:' + port + '/',
      suites: [],
      ...(quick ? { monkeyDefaults: { webAssets: ['/'] } } : {}),
      monkeyProfiles: quick
        ? []
        : [
            {
              id: 'fixture',
              name: 'Monkey IDE fixture',
              runtime: 'web',
              mockSceneId: 'fixture',
              webAssets: ['/'],
              verify: { sceneId: 'fixture', actionId: 'verify' },
            },
          ],
    }),
  );
  const { SceneStore } = await productionHost();
  const store = new SceneStore(configDir);
  await store.load();
  await store.importPackage(
    {
      version: 2,
      scenes: [
        {
          id: 'fixture',
          name: 'Synthetic UI',
          httpRules: [],
          wsRules: [],
          targets: { fixture: { source: 'web', testId: 'fixture' } },
          actions: [
            {
              id: 'verify',
              name: 'Verify fixture',
              steps: [{ id: 'fixture', type: 'wait_for_widget', target: 'fixture', state: 'actionable' }],
            },
          ],
        },
      ],
    },
    false,
  );
  const cli = join(root, 'dist/pilot-debug.mjs');
  center = spawn(process.execPath, [cli, 'center', '--project', workspace], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PILOT_BROWSER_STORAGE: storage },
  });
  const centerURL = String((await once(center.stdout, 'data'))[0]).trim();
  assert.match(centerURL, /^http:\/\/127\.0\.0\.1:/);
  console.log('Monkey IDE fixture:', workspace);
  for (const phase of ['dispatch', 'resume']) {
    await runTests({
      vscodeExecutablePath:
        process.env.PILOT_IDE_EXECUTABLE ?? '/Applications/Cursor.app/Contents/MacOS/Cursor',
      extensionDevelopmentPath: root,
      extensionTestsPath: join(root, 'tests/ide/monkey.cjs'),
      extensionTestsEnv: {
        FLUTTER_PILOT_MCP_ROOT: join(temp, 'mcp'),
        PILOT_BROWSER_STORAGE: storage,
        PILOT_NODE: process.execPath,
        PILOT_MONKEY_PHASE: phase,
        PILOT_MONKEY_QUICK: quick ? '1' : '0',
        PILOT_MONKEY_WORKSPACE: workspace,
        PILOT_MONKEY_CENTER: centerURL,
      },
      launchArgs: [
        workspace,
        '--user-data-dir',
        userData,
        '--extensions-dir',
        join(temp, 'extensions'),
        '--disable-workspace-trust',
        '--skip-welcome',
        '--skip-release-notes',
        '--disable-updates',
        '--disable-extensions',
      ],
    });
  }
  console.log('Monkey IDE/MCP/CLI/Center passed. Reports:', workspace);
} finally {
  if (center && center.exitCode === null) {
    const closed = once(center, 'exit');
    center.kill('SIGTERM');
    await closed;
  }
  await closeServer(server);
}
