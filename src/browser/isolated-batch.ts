import type { Browser, BrowserContext } from 'playwright';
import { runIsolatedBatch } from '../testing/isolated-batch';

/** Worker-side lifecycle only. The caller installs Pilot interception before navigation. */
export function runBrowserBatch<Item, Result>(
  browser: Browser,
  items: readonly Item[],
  execute: (context: BrowserContext, item: Item, signal: AbortSignal) => Promise<Result>,
  signal: AbortSignal,
  publish: (result: Result, index: number) => Promise<void>,
) {
  return runIsolatedBatch(
    items,
    {
      open: () => browser.newContext({ serviceWorkers: 'block' }),
      execute,
      close: (context) => context.close(),
    },
    signal,
    publish,
  );
}
