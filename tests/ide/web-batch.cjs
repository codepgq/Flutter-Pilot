const vscode = require('vscode');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
exports.run = async () => {
  const client = new Client({ name: 'web-batch', version: '1.0.0' });
  const root = process.env.FLUTTER_PILOT_MCP_ROOT;
  const workspace = process.env.PILOT_IDE_TEST_WORKSPACE;
  await vscode.extensions.getExtension('flutter-pilot.flutter-pilot').activate();
  const panel = await vscode.commands.executeCommand('flutterPilot.open');
  try {
    await panel.handle({ action: 'mcp.enable', payload: { enabled: true } });
    await client.connect(
      new StdioClientTransport({
        command: process.env.PILOT_NODE,
        args: [join(root, 'bridge.cjs'), '--registry', join(root, 'sessions'), '--workspace', workspace],
        stderr: 'pipe',
      }),
    );
    const { sessionId } = (await client.callTool({ name: 'list_sessions', arguments: {} })).structuredContent
      .sessions[0];
    async function call(name, args = {}) {
      const response = await client.callTool({ name, arguments: { sessionId, ...args } });
      assert.ok(!response.isError, JSON.stringify(response.content).slice(0, 300));
      return response.structuredContent;
    }
    assert.equal((await call('list_debug_tests')).runtime, 'web');
    await vscode.commands.executeCommand('flutterPilot.openTestCenter');
    const { readFile } = require('node:fs/promises');
    const { url } = JSON.parse(
      await readFile(join(workspace, '.flutter-pilot', 'test-center.local.json'), 'utf8'),
    );
    const { batchId } = await call('run_debug_suite', { suiteId: 'web' });
    const end = Date.now() + 30000;
    while (true) {
      const { report } = await call('get_debug_batch', { batchId });
      if (!['queued', 'launching', 'running'].includes(report.status)) {
        assert.equal(report.status, 'passed');
        assert.equal(report.cleanup, 'browser_confirmed');
        assert.equal(report.cases.length, 2);
        const center = await (await fetch(url + 'batch/' + batchId)).json();
        assert.equal(center.report.id, batchId);
        assert.equal(center.report.status, 'passed');
        const cli = join(
          vscode.extensions.getExtension('flutter-pilot.flutter-pilot').extensionPath,
          'dist',
          'pilot-debug.mjs',
        );
        const { stdout } = await require('node:util').promisify(require('node:child_process').execFile)(
          process.env.PILOT_NODE,
          [cli, 'status', batchId, '--project', workspace],
        );
        const result = JSON.parse(stdout);
        assert.equal((result.report ?? result).id, batchId);
        assert.equal((result.report ?? result).status, 'passed');
        console.log('IDE_WEB_MCP_PASS', batchId);
        break;
      }
      assert.ok(Date.now() < end);
      await new Promise((done) => setTimeout(done, 150));
    }
  } finally {
    await client.close();
    await panel.handle({ action: 'mcp.enable', payload: { enabled: false } });
  }
};
