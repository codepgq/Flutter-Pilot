const assert = require('node:assert/strict');
const { readFile, writeFile, mkdir } = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('@playwright/test');
const vscode = require('vscode');

async function waitFor(work, timeout = 20000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const value = await work();
    if (value) return value;
    await delay(100);
  }
  throw Error('没有观测到隔离 IDE 测试中心的预期状态。');
}

exports.run = async () => {
  const workspace = process.env.PILOT_IDE_TEST_WORKSPACE;
  const project = join(workspace, '.flutter-pilot');
  const batchId = randomUUID();
  const batchDir = join(project, 'reports', batchId);
  await mkdir(batchDir, { recursive: true });
  await writeFile(
    join(batchDir, 'batch.json'),
    JSON.stringify({
      id: batchId,
      status: 'passed',
      suiteId: 'trading',
      startedAt: Date.now(),
      projectKey: createHash('sha256').update(workspace).digest('hex'),
      cases: [{ testId: 'btc_filled', status: 'passed' }],
    }),
  );
  const extension = vscode.extensions.getExtension('flutter-pilot.flutter-pilot');
  assert(extension);
  await extension.activate();
  await vscode.commands.executeCommand('flutterPilot.openTestCenter');
  const discovery = JSON.parse(await readFile(join(project, 'test-center.local.json'), 'utf8'));
  let connected, browser;
  try {
    connected = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.PILOT_IDE_CDP_PORT}`);
    const frame = await waitFor(async () => {
      for (const ctx of connected.contexts())
        for (const page of ctx.pages())
          for (const frame of page.frames()) {
            if (
              await frame
                .getByRole('heading', { name: '宿主项目测试中心' })
                .isVisible()
                .catch(() => false)
            )
              return frame;
          }
    });
    const reportLink = `a[href="${batchId}/report.html"]`;
    await waitFor(() => frame.locator(reportLink).isVisible());
    await frame.getByText('管理用例和套件定义').click();
    await frame.getByRole('button', { name: '读取磁盘' }).click();
    await waitFor(() => frame.getByText('已读取磁盘版本。').isVisible());
    await frame.getByRole('button', { name: '复制', exact: true }).click();
    await frame.getByLabel(/^名称/).fill('IDE 创建的隔离用例');
    await frame.getByLabel(/^名称/).blur();
    await frame.getByRole('button', { name: '校验并保存' }).click();
    await waitFor(() => frame.getByText('已通过校验并保存。').isVisible());
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const web = await browser.newPage();
    await web.goto(discovery.url);
    await waitFor(() => web.locator('#tests').getByText('IDE 创建的隔离用例', { exact: true }).isVisible());
    await waitFor(() => web.locator(reportLink).isVisible());
    console.log('IDE_CENTER_PASS: isolated IDE edits, standalone browser sees same definitions and report');
  } finally {
    await browser?.close();
    await connected?.close();
    process.kill(discovery.pid, 'SIGTERM');
  }
};
