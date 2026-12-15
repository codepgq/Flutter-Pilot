import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { configText } from '../../src/testing/store';
import { renderDebugReport } from '../../src/testing/debug-report';
import type { DebugBatchReport } from '../../src/testing/debug-runner';

test('host project center copies and edits via production revision validation, and filters historical cases', async ({
  page,
  context,
}) => {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), 'pilot-center-ui-')));
  const project = join(workspace, '.flutter-pilot');
  await cp('examples/flutter/.flutter-pilot', project, {
    recursive: true,
    filter: (path) => !/\/(local\.json|reports|test-center\.local\.json)$/.test(path),
  });
  await cp('examples/flutter/lib/pilot_debug_example.dart', join(workspace, 'lib/pilot_debug_example.dart'));
  await rm(join(project, 'docs'), { recursive: true, force: true });
  const id = randomUUID();
  await mkdir(join(project, 'reports', id), { recursive: true });
  const report: DebugBatchReport = {
    id,
    suiteId: 'trading',
    status: 'passed',
    startedAt: Date.now(),
    projectKey: createHash('sha256').update(workspace).digest('hex'),
    device: 'example',
    configHash: 'example',
    coldStarts: 1,
    cases: [
      {
        testId: 'btc_filled',
        status: 'passed',
        occurrence: randomUUID(),
        screenshots: [
          {
            at: Date.now(),
            status: 'saved',
            checkpoint: 'assertion',
            generation: 1,
            runId: randomUUID(),
            assertionId: 'filledHistoryRow',
            file: '1.screen-7.png',
          },
        ],
      },
    ],
  };
  const dir = join(project, 'reports', id);
  await writeFile(join(dir, 'batch.json'), JSON.stringify(report));
  await writeFile(join(dir, 'report.html'), renderDebugReport(report));
  await writeFile(join(dir, '1.html'), renderDebugReport(report, 0));
  const png = new PNG({ width: 2, height: 2 });
  png.data.fill(255);
  await writeFile(join(dir, '1.screen-7.png'), PNG.sync.write(png));
  const extra = join(workspace, 'other-reports');
  const interruptedId = randomUUID(),
    occurrence = randomUUID();
  await mkdir(join(extra, interruptedId), { recursive: true });
  await writeFile(
    join(extra, interruptedId, 'batch.json'),
    JSON.stringify({
      id: interruptedId,
      suiteId: 'trading',
      status: 'running',
      startedAt: Date.now(),
      projectKey: createHash('sha256').update(workspace).digest('hex'),
      cases: [{ testId: 'btc_pending', status: 'skipped', occurrence }],
    }),
  );
  await writeFile(
    join(extra, interruptedId, '1.json'),
    JSON.stringify({ testId: 'btc_pending', status: 'running', occurrence }),
  );
  const child = spawn(
    process.execPath,
    [resolve('dist/pilot-debug.mjs'), 'center', '--project', workspace, '--reports', extra],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const closed = once(child, 'exit');
  try {
    const url = String((await once(child.stdout, 'data'))[0]).trim();
    await page.goto(url);
    expect(await readFile(join(project, 'docs/README.md'), 'utf8')).toContain('help_visible');
    expect(JSON.parse((await configText(project, 'tests.json'))!).tests).not.toContainEqual(
      expect.objectContaining({ id: 'help_visible' }),
    );
    await expect(page.getByText('这里只显示最后已持久化的证据', { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: '取消批次' })).toBeDisabled();
    const recovered = await (await page.request.get(`${url}batch/${interruptedId}`)).json();
    expect(recovered).toMatchObject({
      live: false,
      report: { id: interruptedId, cases: [{ status: 'running' }] },
    });
    await page.locator('#flow-search').fill('btc_filled');
    await expect(page.locator('#flow-rows button')).toHaveCount(1);
    await page.locator('#flow-rows button').first().click();
    await expect(page.locator('#flow-details')).toContainText('编辑用例');
    await page.locator('#flow-details .entry').first().click();
    await expect(page.locator('#flow-details h3').first()).toBeVisible();
    await page.getByRole('button', { name: '折叠分支' }).click();
    await expect(page.locator('#flow-details .entry')).toHaveCount(1);
    await page.getByRole('button', { name: '展开分支' }).click();
    await page.getByRole('button', { name: '全库', exact: true }).click();
    const other = await context.newPage();
    await other.goto(url);
    for (const tab of [page, other]) {
      await tab.getByText('管理用例和套件定义').click();
      await tab.getByRole('button', { name: '读取磁盘' }).click();
      await expect(tab.getByText('已读取磁盘版本。')).toBeVisible();
    }
    await page.getByRole('button', { name: '复制', exact: true }).click();
    const name = page.getByLabel(/^名称/);
    await name.fill('复制的成交用例');
    await name.blur();
    for (const kind of ['HTTP', 'WS', '组合 UI'])
      await page.getByRole('button', { name: `添加 ${kind} 断言`, exact: true }).click();
    await page.getByLabel('HTTP 状态码').last().fill('204');
    await page.getByLabel('WS URL').last().fill('wss://test.example.test/events');
    await page.getByLabel('组合断言祖先 Key').last().fill('test-order-row');
    await page.getByLabel('组合断言祖先 Key').last().blur();
    const requestMap = page.getByRole('group', { name: '原始请求 JSON Pointer 条件' }).last();
    await requestMap.getByRole('button', { name: '添加条件' }).click();
    await requestMap.getByLabel('JSON Pointer').fill('/quantity');
    await requestMap.getByLabel('期望值（JSON）').fill('20');
    await requestMap.getByLabel('期望值（JSON）').blur();
    await page.getByRole('button', { name: '配置结果分支' }).click();
    const branches = page.getByLabel('网络证据');
    await expect(branches).toHaveCount(2);
    await branches.last().selectOption('ws');
    await page.getByRole('button', { name: '校验并保存' }).click();
    await expect(page.getByText('已通过校验并保存。')).toBeVisible();
    await expect(page.locator('#tests').getByText('复制的成交用例', { exact: true })).toBeVisible();
    await other.getByRole('button', { name: '校验并保存' }).click();
    await expect(other.getByText('定义已被修改')).toBeVisible();
    const reportLink = page.locator(`a[href="${id}/report.html"]`);
    await page.getByLabel('查找套件、用例或批次').fill('deposit');
    await expect(reportLink).toHaveCount(0);
    await page.getByLabel('查找套件、用例或批次').fill('btc_filled');
    await expect(reportLink).toBeVisible();
    const saved = JSON.parse((await configText(project, 'tests.json'))!);
    expect(saved.tests.find(({ id }: { id: string }) => id === 'btc_filled_copy')?.expect).toMatchObject({
      http: expect.arrayContaining([
        expect.objectContaining({ status: 204, requestJson: { '/quantity': 20 } }),
      ]),
      ws: expect.arrayContaining([expect.objectContaining({ url: 'wss://test.example.test/events' })]),
      uiGroups: expect.arrayContaining([
        expect.objectContaining({ ancestor: expect.objectContaining({ key: 'test-order-row' }) }),
      ]),
    });
    expect(saved.tests.find(({ id }: { id: string }) => id === 'btc_filled_copy')?.outcomes).toEqual([
      expect.objectContaining({ when: expect.objectContaining({ match: expect.anything() }) }),
      expect.objectContaining({ when: expect.objectContaining({ url: expect.any(String) }) }),
    ]);
    await expect(reportLink).toContainText('1 张截图');
    await other.close();
    await page.setViewportSize({ width: 390, height: 850 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await reportLink.click();
    const image = page.getByRole('img', { name: 'filledHistoryRow · Flutter 截图' });
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(2);
    const thumbnail = page.getByRole('button', { name: '查看原图 · filledHistoryRow' });
    const preview = page.getByRole('dialog', { name: '截图预览' });
    await thumbnail.click();
    await expect(preview).toBeVisible();
    await expect
      .poll(() => preview.getByRole('img').evaluate((node: HTMLImageElement) => node.naturalWidth))
      .toBe(2);
    const bounds = (await preview.boundingBox())!;
    expect(bounds.x + bounds.width / 2).toBeCloseTo(195, 0);
    expect(bounds.y + bounds.height / 2).toBeCloseTo(425, 0);
    await expect(page).toHaveURL(`${url}${id}/report.html`);
    expect(context.pages()).toHaveLength(1);
    await page.keyboard.press('Escape');
    await expect(preview).toBeHidden();
    await expect(thumbnail).toBeFocused();
    await thumbnail.click();
    await preview.getByRole('button', { name: '关闭预览' }).click();
    await expect(preview).toBeHidden();
    await thumbnail.click();
    await page.mouse.click(2, 2);
    await expect(preview).toBeHidden();
    expect((await page.request.get(`${url}${id}/1.screen-7.png`)).headers()['content-type']).toBe(
      'image/png',
    );
    expect((await page.request.get(`${url}${id}/1.screen-8.png`)).status()).toBe(404);
    await page.goto(`${url}${id}/1.html`);
    await expect(page.getByRole('heading', { name: 'btc_filled', exact: true }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: '批次报告', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '查看原图 · filledHistoryRow' }).click();
    await expect(page.getByRole('dialog', { name: '截图预览' })).toBeVisible();
  } finally {
    child.kill('SIGTERM');
    await closed;
    await rm(workspace, { recursive: true, force: true });
  }
});

test('migration diagnostics survive a broken legacy document and recover after Agent repair', async ({
  page,
}) => {
  const workspace = await mkdtemp(join(tmpdir(), 'pilot-migration-ui-'));
  const root = join(workspace, '.flutter-pilot');
  await cp('examples/flutter/.flutter-pilot', root, {
    recursive: true,
    filter: (path) => !/(reports|local.json|cache)$/.test(path),
  });
  await cp('examples/flutter/lib/pilot_debug_example.dart', join(workspace, 'lib/pilot_debug_example.dart'));
  await writeFile(
    join(root, 'tests.json'),
    JSON.stringify({ version: 1, tests: [{ workflowId: 'missing' }] }),
  );
  const child = spawn(process.execPath, [resolve('dist/pilot-debug.mjs'), 'center', '--project', workspace], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(child, 'exit');
  try {
    const url = String((await once(child.stdout, 'data'))[0]).trim();
    await page.goto(url);
    await expect(page.locator('#migration')).toContainText('workflowId');
    const { findDebugCenter } = require('../../dist/debug-runner.cjs');
    expect(await findDebugCenter(workspace)).toBe(url);
    await expect(page.locator('#migration')).toContainText('Agent');
    await cp('examples/flutter/.flutter-pilot/tests.json', join(root, 'tests.json'));
    const repair = spawn(process.execPath, [
      resolve('dist/pilot-debug.mjs'),
      'migrate-tests',
      '--mode',
      'apply',
      '--project',
      workspace,
    ]);
    expect((await once(repair, 'exit'))[0]).toBe(0);
    await expect(page.locator('#flow-rows button').first()).toBeVisible();
    await expect(page.locator('#migration')).toBeEmpty();
  } finally {
    child.kill('SIGTERM');
    await closed;
    await rm(workspace, { recursive: true, force: true });
  }
});
