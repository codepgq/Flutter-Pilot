import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { commandFailureDetail, flutterProcessEnv } from '../src/flutter-env';

const execute = promisify(execFile);

it('drops an incomplete GIT_CONFIG override and keeps a complete one', () => {
  const broken = flutterProcessEnv({
    PATH: '/usr/bin',
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_KEY_1: 'core.pager',
    GIT_CONFIG_VALUE_1: 'cat',
  });
  expect(broken).toEqual({ PATH: '/usr/bin' });

  const complete = {
    PATH: '/usr/bin',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.pager',
    GIT_CONFIG_VALUE_0: 'cat',
  };
  expect(flutterProcessEnv(complete)).toBe(complete);
  expect(flutterProcessEnv({ PATH: '/usr/bin' })).toEqual({ PATH: '/usr/bin' });
});

it('lets git start after an incomplete override is removed', async () => {
  const broken: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.pager',
  };
  delete broken.GIT_CONFIG_VALUE_0;
  await expect(execute('git', ['rev-parse', '--is-inside-work-tree'], { env: broken })).rejects.toMatchObject(
    {
      code: 128,
    },
  );
  const result = await execute('git', ['rev-parse', '--is-inside-work-tree'], {
    env: flutterProcessEnv(broken),
  });
  expect(result.stdout.trim()).toBe('true');
});

it('keeps the command stderr for the preflight failure', () => {
  expect(
    commandFailureDetail({
      stderr: 'error: missing config value GIT_CONFIG_VALUE_0\nfatal: unable to parse command-line config\n',
      message: 'Command failed',
    }),
  ).toBe('error: missing config value GIT_CONFIG_VALUE_0 fatal: unable to parse command-line config');
});
