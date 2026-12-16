import { test, expect } from '@playwright/test';
import { runBrowserBatch } from '../../src/browser/isolated-batch';

test('two occurrences share Chromium but no cookies or local storage', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium');
  const before = browser.contexts().length;
  const results: number[] = [];
  await runBrowserBatch(
    browser,
    ['login', 'login'],
    async (context) => {
      const page = await context.newPage();
      await page.route('http://127.0.0.1/fixture', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<html></html>' }),
      );
      await page.goto('http://127.0.0.1/fixture');
      const initial = await page.evaluate(() => [document.cookie, localStorage.length]);
      expect(initial).toEqual(['', 0]);
      await page.evaluate(() => {
        document.cookie = 'test=1';
        localStorage.setItem('test', '1');
      });
      expect(await page.evaluate(() => [document.cookie, localStorage.length])).toEqual(['test=1', 1]);
      return true;
    },
    new AbortController().signal,
    async (result, index) => {
      expect(browser.contexts()).toHaveLength(before);
      expect(result).toBe(true);
      results.push(index);
    },
  );
  expect(results).toEqual([0, 1]);
});
