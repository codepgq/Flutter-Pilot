import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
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
  await mkdir(join(project, 'docs'));
  await writeFile(join(project, 'docs/README.md'), 'outdated host guide');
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
    await expect(lstat(join(project, 'docs/backups'))).rejects.toMatchObject({ code: 'ENOENT' });
    const ignore = (await readFile(join(project, 'docs/.gitignore'), 'utf8')).split('\n');
    expect(ignore).toEqual(expect.arrayContaining(['/README.md', '/example/', '/backups/', '/.gitignore']));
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

test('standalone report filters repeated cases and retains failure diagnostics after compaction', async ({
  page,
}) => {
  const { summarizeDebugCaseForHtml, debugReportScriptHash } = await import('../../src/testing/debug-report');
  const batch = {
    status: 'failed',
    startedAt: 1,
    coldStarts: 1,
    suiteId: 'Trade',
    cases: [
      {
        testId: 'OTC-001',
        status: 'passed',
        run: { name: '首次进入', status: 'passed', durationMs: 2100, steps: [], assertions: [] },
      },
      {
        testId: 'OTC-001',
        status: 'failed',
        performance: { initializeMs: 824, probeMs: 145 },
        run: {
          name: '再次进入',
          status: 'failed',
          startedAt: 100,
          finishedAt: 6500,
          durationMs: 6400,
          inputs: { password: 'omit-input' },
          failure: { code: 'WAIT_TIMEOUT', message: '控件等待超时' },
          steps: [
            {
              startedAt: 120,
              path: 'home/list',
              tool: 'wait_for_widget',
              status: 'failed',
              failure: {
                code: 'TIMEOUT',
                message: '<img src=x onerror=alert(1)>',
                diagnostics: {
                  selector: { key: 'holdings.list' },
                  condition: 'visible',
                  timeoutMs: 5000,
                  attempts: 4,
                  lastObservation: { code: 'NOT_FOUND', visible: false },
                },
              },
            },
          ],
          assertions: [
            {
              id: 'asset-check',
              kind: 'ui',
              status: 'failed',
              finishedAt: 5300,
              message: '列表不可见',
              observation: { actual: 'omit-value' },
            },
          ],
        },
      },
      { testId: 'OTC-003', status: 'skipped', skippedReason: '执行中断' },
    ],
  } as unknown as DebugBatchReport;
  batch.cases = batch.cases.map(summarizeDebugCaseForHtml).map(summarizeDebugCaseForHtml);
  const html = renderDebugReport(batch);
  expect(html).not.toMatch(/omit-input|omit-value/);
  await page.setContent(
    html.replace(
      '<head>',
      "<head><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; script-src " +
        debugReportScriptHash +
        '">',
    ),
  );
  const detail = page.locator('article:visible');
  await expect(detail).toContainText('再次进入');
  await expect(detail.locator('.reason')).toContainText('visible=false');
  await expect(detail.locator('img')).toHaveCount(0);
  const search = page.getByRole('searchbox');
  await search.fill('HOLDINGS.LIST');
  await expect(detail.locator('mark')).toHaveText('holdings.list');
  await search.fill('asset-check');
  await expect(detail.locator('.timeline mark')).toHaveText('asset-check');
  await page.getByLabel('用例状态').selectOption('passed');
  await expect(page.locator('#empty')).toBeVisible();
  await page.getByRole('button', { name: '清除筛选' }).click();
  await expect(detail).toContainText('首次进入');
  await page.getByLabel('排序').selectOption('desc');
  await expect(page.locator('.case-nav button').first()).toContainText('再次进入');
  await page.getByLabel('耗时筛选').selectOption('5000');
  await expect(page.locator('.case-nav button:visible')).toHaveCount(1);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.getByText('耗时明细').click();
  await expect(detail.getByText('824 ms')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole('button', { name: '清除筛选' }).click();
  await page.locator('.case-nav button').last().click();
  await expect(detail).toContainText('执行中断');
});

test('Monkey panel opens the unified report of an interrupted run without redispatching it', async ({
  page,
  context,
}) => {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), 'pilot-center-monkey-')));
  const project = join(workspace, '.flutter-pilot');
  const runId = randomUUID();
  const reportDir = join(project, 'reports', runId);
  await mkdir(reportDir, { recursive: true });
  await writeFile(
    join(project, 'suites.json'),
    JSON.stringify({
      version: 1,
      runtime: 'web',
      webUrl: 'http://127.0.0.1:1/',
      suites: [],
      monkeyProfiles: [
        {
          id: 'fixture',
          name: '本地 Monkey 夹具',
          runtime: 'web',
          webAssets: ['/'],
          verify: { sceneId: 'example', actionId: 'verify' },
        },
      ],
    }),
  );
  await writeFile(join(project, 'tests.json'), JSON.stringify({ version: 2, tests: [] }));
  await writeFile(
    join(reportDir, 'monkey.json'),
    JSON.stringify({
      version: 1,
      runId,
      runtime: 'web',
      mode: 'smart',
      status: 'running',
      startedAt: Date.now() - 90000,
      heartbeat: Date.now() - 60000,
      seed: 7,
      steps: 0,
      states: 0,
      edges: 0,
      discovered: 0,
      exercised: 0,
      issues: 0,
      omittedIssues: 0,
      recoveries: 0,
      truncated: false,
      cleanup: 'pending',
    }),
  );
  const center = spawn(
    process.execPath,
    [resolve('dist/pilot-debug.mjs'), 'center', '--project', workspace],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const closed = once(center, 'exit');
  try {
    const url = String((await once(center.stdout, 'data'))[0]).trim();
    await page.goto(url);
    await page.getByRole('link', { name: 'Monkey 测试' }).click();
    await expect(page.locator('#monkey-profile')).toHaveValue('@auto');
    await expect(page.locator('#monkey-profile option[value="fixture"]')).toHaveCount(1);
    await expect(page.locator('#monkey-progress')).toContainText('uncertain');
    await expect(page.locator('#monkey-controls')).not.toContainText('继续');
    const opened = context.waitForEvent('page');
    await page.getByRole('link', { name: '打开 HTML 报告' }).click();
    const report = await opened;
    await expect(report.getByRole('heading', { name: 'Monkey 探索' })).toBeVisible();
    await expect(report.getByText('运行已中断', { exact: false })).toBeVisible();
    await expect(report.getByRole('navigation', { name: '用例导航' })).toHaveCount(0);
    await expect(report).toHaveURL(url + 'monkey-report/' + runId + '/report.html');
  } finally {
    center.kill('SIGTERM');
    await closed;
    await rm(workspace, { recursive: true, force: true });
  }
});

test('Monkey panel attaches to a running App without host limits', async ({ page }) => {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), 'pilot-center-live-')));
  const project = join(workspace, '.flutter-pilot');
  await mkdir(project, { recursive: true });
  await mkdir(join(workspace, 'lib'));
  await writeFile(join(workspace, 'lib/main.dart'), 'void main() {}');
  await writeFile(
    join(project, 'suites.json'),
    JSON.stringify({ version: 1, runtime: 'vm_mock', startupPolicy: 'after_attach', suites: [] }),
  );
  await writeFile(join(project, 'tests.json'), JSON.stringify({ version: 2, tests: [] }));
  const center = spawn(process.execPath, ['dist/pilot-debug.mjs', 'center', '--project', workspace], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    await page.goto(String((await once(center.stdout, 'data'))[0]).trim());
    await page.getByRole('link', { name: 'Monkey 测试' }).click();
    await expect(page.locator('#monkey-check')).toBeEnabled();
    await page.locator('#monkey-advanced > summary').click();
    await expect(page.locator('#monkey-vm-field')).toBeHidden();
    await page.locator('#monkey-existing').selectOption('live');
    await expect(page.locator('#monkey-vm')).toBeVisible();
    await expect(page.locator('#monkey-start')).toHaveText('开始探索');
    await expect(page.locator('#monkey-vm')).toHaveAttribute('type', 'password');
    await expect(page.locator('#monkey-login')).toBeEnabled();
    await expect(page.locator('#monkey-hold')).toBeDisabled();
    await page.locator('#monkey-device').fill('device-1');
    await page.locator('#monkey-check').click();
    await expect(page.locator('#monkey-check')).toBeEnabled();
    await expect(page.locator('#monkey-message')).not.toContainText(/REQUIRED|monkeyLive/);
    await page.locator('#monkey-existing').selectOption('');
    await expect(page.locator('#monkey-vm-field')).toBeHidden();
    await expect(page.locator('#monkey-login')).toBeEnabled();
  } finally {
    center.kill();
  }
});
