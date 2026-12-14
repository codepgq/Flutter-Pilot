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
  const source = join(project, 'tests.json');
  const library = JSON.parse(await readFile(source, 'utf8'));
  while (library.tests.length < 1000) {
    const id = 'perf' + library.tests.length;
    library.tests.push({ ...library.tests[0], id, name: id, groupId: 'bench' });
  }
  await writeFile(source, JSON.stringify(library));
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
  assert.match(await readFile(join(project, 'docs/README.md'), 'utf8'), /Flutter Pilot 宿主项目使用手册/);
  const discovery = JSON.parse(await readFile(join(project, 'test-center.local.json'), 'utf8'));
  const runner = require(join(extension.extensionPath, 'dist/debug-runner.cjs'));
  const index = await runner.createFlowIndex(await runner.readDebugProject(workspace));
  try {
    assert.equal((await index.get({ search: 'perf999' })).total, 1);
    console.log('FLOW_INDEX', process.version, index.backend);
  } finally {
    index.close();
  }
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
    await waitFor(() => frame.locator('#flow-rows button').first().isVisible());
    await measure(frame, 'IDE');
    await frame.locator('#flow-rows button').first().click();
    await waitFor(() => frame.locator('#flow-details button.entry').first().isVisible());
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
    await waitFor(() => web.locator('#flow-rows button').first().isVisible());
    await measure(web, 'Chrome');
    await web.locator('#flow-search').fill('IDE 创建的隔离用例');
    await waitFor(() =>
      web.locator('#flow-rows').getByText('IDE 创建的隔离用例', { exact: true }).isVisible(),
    );
    await waitFor(() => web.locator(reportLink).isVisible());
    console.log('IDE_CENTER_PASS: isolated IDE edits, standalone browser sees same definitions and report');
  } finally {
    await browser?.close();
    await connected?.close();
    process.kill(discovery.pid, 'SIGTERM');
  }
};

async function measure(page, host) {
  const metrics = await page.evaluate(async () => {
    const canvas = document.querySelector('#flow-canvas');
    canvas.scrollIntoView({ block: 'center' });
    const ctx = canvas.getContext('2d');
    const clear = ctx.clearRect;
    let painted;
    let frames = 0;
    ctx.clearRect = function (...args) {
      clear.apply(this, args);
      frames++;
      if (painted) {
        const done = painted;
        painted = undefined;
        done();
      }
    };
    const sample = async (trigger) => {
      const start = performance.now();
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('等待画布更新超时')), 5000);
        painted = () => {
          clearTimeout(timer);
          resolve();
        };
        trigger();
      });
      return performance.now() - start;
    };
    const results = {};
    const search = document.querySelector('#flow-search');
    const home = () => document.querySelector('#flow-breadcrumb button').click();
    const samples = { search: [], branch: [], detail: [] };
    for (let i = 0; i < 25; i++) {
      samples.search.push(
        await sample(() => {
          search.value = 'perf' + (90 + i);
          search.dispatchEvent(new Event('input'));
        }),
      );
      samples.branch.push(await sample(() => document.querySelector('#flow-details .entry').click()));
      samples.detail.push(await sample(() => document.querySelector('#flow-rows .entry').click()));
      await sample(home);
    }
    for (const [name, values] of Object.entries(samples)) results[name] = values.sort((a, b) => a - b)[23];
    {
      const event = 'wheel';
      const start = performance.now();
      frames = 0;
      for (let i = 0; i < 90; i++) {
        canvas.dispatchEvent(new WheelEvent(event, { deltaY: i % 2 ? 10 : -10 }));

        await new Promise(requestAnimationFrame);
      }
      results[event] = (frames * 1000) / (performance.now() - start);
    }
    window.flowFrameCount = () => frames;
    window.restoreFlowPaint = () => {
      ctx.clearRect = clear;
    };

    return results;
  });
  const mouse = (host === 'IDE' ? page.page() : page).mouse;
  const box = await page.locator('#flow-canvas').boundingBox();
  await mouse.move(box.x + 60, box.y + 50);
  await mouse.down();
  const baseline = await page.evaluate(() => window.flowFrameCount());
  const start = performance.now();
  await mouse.move(box.x + 160, box.y + 150, { steps: 90 });
  await mouse.up();
  const count = await page.evaluate(() => {
    window.restoreFlowPaint();
    return window.flowFrameCount();
  });
  metrics.drag = ((count - baseline) * 1000) / (performance.now() - start);
  console.log('FLOW_PERFORMANCE', host, JSON.stringify(metrics));
}
