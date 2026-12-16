import { runTests } from '@vscode/test-electron';
import { createServer } from 'node:net';
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve('.');
const tmp = await realpath(await mkdtemp(join(tmpdir(), 'pilot-ide-center-')));
const workspace = join(tmp, 'workspace');
const user = join(tmp, 'user');
const socket = createServer();
await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
const port = socket.address().port;
await new Promise((resolve) => socket.close(resolve));
const server = (await import('node:http')).createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end('<button data-testid="ok">ready</button>');
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
try {
  await mkdir(join(user, 'User'), { recursive: true });
  await mkdir(workspace, { recursive: true });
  await writeFile(join(workspace, 'index.html'), '<button data-testid="ok">ready</button>');
  const { productionHost } = await import('./web-test-support.mjs');
  const { SceneStore } = await productionHost();
  const project = join(workspace, '.flutter-pilot');
  const store = new SceneStore(project);
  await store.load();
  const selector = { source: 'web', testId: 'ok' };
  await store.importPackage(
    {
      version: 2,
      scenes: [
        {
          id: 'web',
          name: 'web',
          httpRules: [],
          wsRules: [],
          targets: { ok: selector },
          actions: [{ id: 'tap', name: 'tap', steps: [{ id: 'tap', type: 'tap', target: 'ok' }] }],
        },
      ],
    },
    false,
  );
  await writeFile(
    join(project, 'tests.json'),
    JSON.stringify({
      version: 2,
      tests: [
        {
          id: 'ready',
          name: 'ready',
          action: { sceneId: 'web', actionId: 'tap' },
          expect: { ui: [{ id: 'ready', selector, state: 'text_equals', text: 'ready' }] },
        },
      ],
    }),
  );
  await writeFile(
    join(project, 'suites.json'),
    JSON.stringify({
      version: 1,
      runtime: 'web',
      webUrl: 'http://127.0.0.1:' + server.address().port,
      suites: [{ id: 'web', cases: ['ready', 'ready'] }],
    }),
  );
  await writeFile(
    join(user, 'User', 'settings.json'),
    JSON.stringify({
      'security.workspace.trust.enabled': false,
      'workbench.startupEditor': 'none',
      'update.mode': 'none',
    }),
  );
  await runTests({
    vscodeExecutablePath:
      process.env.PILOT_IDE_EXECUTABLE ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
    extensionDevelopmentPath: root,
    extensionTestsPath: join(root, 'tests/ide/web-batch.cjs'),
    extensionTestsEnv: {
      FLUTTER_PILOT_MCP_ROOT: join(tmp, 'mcp'),
      PILOT_BROWSER_STORAGE: join(root, 'artifacts/web-flutter-runtime/browser-validation'),
      PILOT_NODE: process.execPath,
      PILOT_IDE_CDP_PORT: String(port),
      PILOT_IDE_TEST_WORKSPACE: workspace,
    },
    launchArgs: [
      workspace,
      '--user-data-dir',
      user,
      '--extensions-dir',
      join(tmp, 'extensions'),
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-updates',
      '--disable-extensions',
    ],
  });
} finally {
  server.close();
  // This profile and project are wholly owned by this smoke test.
  await rm(tmp, { recursive: true, force: true });
}
