import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { loadFlutterE2eConfig } from '../scripts/flutter-e2e-config.mjs';

let root: string | undefined;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

async function loadCases(httpPath?: string) {
  root = await mkdtemp(join(tmpdir(), 'pilot-runner-config-'));
  await mkdir(join(root, 'integration_test'));
  await writeFile(join(root, 'pubspec.yaml'), 'name: test_app\n');
  await writeFile(join(root, 'integration_test/order_test.dart'), 'void main() {}\n');
  const config = join(root, 'e2e.json');
  await writeFile(
    config,
    JSON.stringify({
      version: 1,
      projectRoot: '.',
      suites: [
        {
          id: 'orders',
          label: 'Orders',
          file: 'integration_test/order_test.dart',
          mode: 'pilot',
          cases: [
            { name: 'accept', runnerName: 'accept', sceneId: 'accept', httpRules: ['post'], httpPath },
            {
              name: 'fixture',
              runnerName: 'fixture',
              sceneId: 'fixture',
              httpRules: ['get'],
              wsRule: 'push',
            },
          ],
        },
      ],
    }),
  );
  return loadFlutterE2eConfig(config, { flutterBin: process.execPath, device: 'simulator' });
}

it('accepts an HTTP-only loopback API case alongside a legacy HTTP/WS fixture', async () => {
  const { suites } = await loadCases('/api/v1/order');
  expect(suites[0].cases[0]).toMatchObject({ httpPath: '/api/v1/order', httpRules: ['post'] });
  expect(suites[0].cases[0].wsRule).toBeUndefined();
  expect(suites[0].cases[1].httpPath).toBeUndefined();
  expect(suites[0].cases[1].wsRule).toBe('push');
});

it.each([
  '/control/prepare',
  '/api/../control/prepare',
  '/api/v1/*',
  '/api/v1/order?a=1',
  'https://example.com/api/a',
])('rejects a nonliteral or non-fixture path: %s', async (path) => {
  await expect(loadCases(path)).rejects.toThrow('Pilot httpPath');
});
