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
try {
  await mkdir(join(user, 'User'), { recursive: true });
  await cp(join(root, 'examples/flutter/.flutter-pilot'), join(workspace, '.flutter-pilot'), {
    recursive: true,
    filter: (path) => !/\/(?:reports|\.debug-center-cache|[^/]*\.local\.json)$/.test(path),
  });
  await cp(
    join(root, 'examples/flutter/lib/pilot_debug_example.dart'),
    join(workspace, 'lib/pilot_debug_example.dart'),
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
    extensionTestsPath: join(root, 'tests/ide/debug-center.cjs'),
    extensionTestsEnv: { PILOT_IDE_CDP_PORT: String(port), PILOT_IDE_TEST_WORKSPACE: workspace },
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
  // This profile and project are wholly owned by this smoke test.
  await rm(tmp, { recursive: true, force: true });
}
