import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getUsageGuide } from '../src/mcp/guide';
import { getMcpPrompt } from '../src/mcp/prompts';
import { discoverSessions, McpSessionServer, requestSession } from '../src/mcp/server';
import { parseTool } from '../src/mcp/tools';
import { preflightMonkey } from '../src/testing/debug-cli';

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
