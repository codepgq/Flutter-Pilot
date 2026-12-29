const vscode = require('vscode');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { readFile, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

exports.run = async () => {
  const extension = vscode.extensions.getExtension('flutter-pilot.flutter-pilot');
  await extension.activate();
  const workbench = await vscode.commands.executeCommand('flutterPilot.open');
  const client = new Client({ name: 'monkey-ide-smoke', version: '1.0.0' });
  const root = process.env.FLUTTER_PILOT_MCP_ROOT;
  const workspace = process.env.PILOT_MONKEY_WORKSPACE;
  const center = process.env.PILOT_MONKEY_CENTER;
  const marker = join(workspace, 'monkey-ide-checkpoint.json');
  const cliPath = join(extension.extensionPath, 'dist', 'pilot-debug.mjs');
  const cli = async (...args) => {
    const { stdout } = await promisify(execFile)(
      process.env.PILOT_NODE,
      [cliPath, 'monkey', ...args, '--project', workspace],
      { timeout: 10000 },
    );
    return JSON.parse(stdout);
  };
  let runId;
  let handoff = false;
  let call;
  const poll = async (condition) => {
    const until = Date.now() + 40000;
    do {
      const state = await call('get_monkey_run', { runId });
      if (condition(state)) return state;
      assert.ok(
        ['queued', 'preparing', 'running', 'paused', 'stopping', 'finalizing'].includes(state.status),
        JSON.stringify(state),
      );
      await new Promise((done) => setTimeout(done, 250));
    } while (Date.now() < until);
    throw Error('Monkey IDE condition not reached');
  };
  try {
    await workbench.handle({ action: 'mcp.enable', payload: { enabled: true } });
    await client.connect(
      new StdioClientTransport({
        command: process.env.PILOT_NODE,
        args: [join(root, 'bridge.cjs'), '--registry', join(root, 'sessions'), '--workspace', workspace],
        stderr: 'pipe',
      }),
    );
    const { sessionId } = (await client.callTool({ name: 'list_sessions', arguments: {} })).structuredContent
      .sessions[0];
    call = async (name, args) => {
      const result = await client.callTool({ name, arguments: { sessionId, ...args } });
      assert.ok(!result.isError, JSON.stringify(result.content));
      return result.structuredContent;
    };
    // The production Workbench route attaches its IDE Webview to the same local test center.
    await workbench.handle({ action: 'tests.monkey', payload: {} });
    if (process.env.PILOT_MONKEY_PHASE === 'dispatch') {
      const request = {
        profileId: 'fixture',
        mode: 'stress',
        durationSeconds: 90,
        seed: 17,
        ignoreTargets: { testIds: ['fault'] },
      };
      if (process.env.PILOT_MONKEY_QUICK === '1') {
        const prompt = await client.getPrompt({
          name: 'monkey_testing',
          arguments: { task: '跑一下 Monkey 测试，90 秒。' },
        });
        assert.match(prompt.messages[0].content.text, /quick_run_monkey/);
        const plan = await call('plan_quick_monkey', {});
        assert.equal(plan.start, 'observe');
        assert.equal(plan.runtime, 'web');
        assert.equal(plan.mode, 'planned');
        assert.equal(plan.strategy.budget.percentages.scan, 10);
        ({ runId } = await call('quick_run_monkey', {
          mode: 'stress',
          durationSeconds: 90,
          ignoreTargets: request.ignoreTargets,
          openReport: false,
        }));
      } else {
        assert.equal((await call('preflight_monkey', request)).profile.runtime, 'web');
        ({ runId } = await call('run_monkey', request));
      }
      const state = await poll((run) => run.status === 'running' && run.steps >= 2);
      const centerRun = await (await fetch(center + 'monkey/' + runId)).json();
      assert.equal(centerRun.runId, runId);
      assert.equal(centerRun.explorationPlan.phase, 'explore');
      assert.deepEqual(
        state.explorationPlan.modules.map(({ id }) => id),
        ['auto'],
      );
      const graph = await call('get_monkey_graph', { runId, limit: 1 });
      assert.equal(graph.nodes[0].module, 'auto');
      assert.ok(['partial', 'exhausted'].includes(graph.nodes[0].exploration));
      const { discovered, executed, uncoveredActions } = graph.nodes[0];
      assert.deepEqual(
        uncoveredActions,
        Object.keys(discovered).filter((id) => !executed[id]),
      );
      assert.equal((await cli('status', '--run-id', runId)).runId, runId);
      await writeFile(marker, JSON.stringify({ runId, steps: state.steps }));
      handoff = true;
      console.log('MONKEY_IDE_DISPATCH', runId, state.steps);
    } else {
      const prior = JSON.parse(await readFile(marker, 'utf8'));
      runId = prior.runId;
      await poll((run) => run.status === 'running' && run.steps > prior.steps);
      await call('pause_monkey_run', { runId });
      const paused = await poll((run) => run.status === 'paused');
      const centerRun = await (await fetch(center + 'monkey/' + runId)).json();
      assert.equal(centerRun.status, 'paused');
      assert.equal(centerRun.steps, paused.steps);
      assert.equal((await cli('status', '--run-id', runId)).steps, paused.steps);
      await call('resume_monkey_run', { runId });
      await poll((run) => run.status === 'running' && run.steps > paused.steps);
      await call('cancel_monkey_run', { runId });
      const cancelled = await poll((run) => run.status === 'cancelled');
      assert.equal(cancelled.cleanup, 'confirmed', JSON.stringify(cancelled));
      const link = await fetch(center + 'monkey-report/' + runId + '/report.html');
      assert.equal(link.status, 200);
      const html = await link.text();
      assert.equal(html, await readFile(cancelled.report, 'utf8'));
      assert.equal(cancelled.report, (await cli('status', '--run-id', runId)).report);
      assert.match(html, /Monkey 探索/);
      assert.match(html, /cancelled/);
      console.log('MONKEY_IDE_REOPEN_PASS', runId, cancelled.steps, cancelled.report);
      if (process.env.PILOT_MONKEY_QUICK === '1') {
        ({ runId } = await call('quick_run_monkey', {
          mode: 'planned',
          maxSteps: 100,
          deferTargets: { testIds: ['fault'] },
          openReport: false,
        }));
        const finished = await poll((run) => ['completed', 'failed'].includes(run.status));
        assert.equal(finished.cleanup, 'confirmed');
        assert.equal(finished.explorationPlan.external.executed, 1);
        const page = await call('get_monkey_issues', { runId, limit: 1 });
        assert.equal(page.total, 1);
        const [issue] = page.issues;
        assert.equal(issue.kind, 'WEB_PAGE_ERROR');
        assert.equal(issue.lastOccurrence.exploration.phase, 'external');
        assert.equal(issue.lastOccurrence.exploration.event, 'external-dispatched');
        assert.deepEqual(await call('get_monkey_issues', { runId, offset: 1, limit: 1 }), {
          total: 1,
          issues: [],
        });
        console.log('MONKEY_IDE_EXPLORATION_EVIDENCE_PASS', runId);
      }
    }
  } finally {
    if (runId && !handoff && call) await call('cancel_monkey_run', { runId }).catch(() => {});
    await client.close();
    await workbench.handle({ action: 'mcp.enable', payload: { enabled: false } });
  }
};
