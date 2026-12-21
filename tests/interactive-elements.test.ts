import { it, expect } from 'vitest';
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { nativeElements, parseNativeSource } from '../src/automation/native';
import { executeWebUi } from '../src/browser/ui';
import { parseTool } from '../src/mcp/tools';

it('filters static Android text and protects secure native controls', () => {
  const widgets = parseNativeSource(
    '<hierarchy><node class="android.widget.TextView" text="static" bounds="[0,0][50,50]"/><node class="android.widget.EditText" password="true" text="secret" content-desc="secret" bounds="[0,55][50,80]"/><node class="XCUIElementTypeSwitch" label="Toggle" value="1" x="0" y="90" width="80" height="20"/></hierarchy>',
    'device:test',
  );
  const snap = {
    widgets,
    snapshotId: 'device:test',
    geometry: { rect: { x: 0, y: 0, width: 300, height: 300 } },
  };
  const data = nativeElements(snap, {});
  expect(data.total).toBe(2);
  expect(JSON.stringify(data)).not.toContain('secret');
  expect(data.elements[1].checked).toBe(true);
  expect(nativeElements(snap, { interactiveOnly: false, maxNodes: 1 })).toMatchObject({
    total: 3,
    truncated: true,
  });
  for (const item of data.elements) parseTool('tap', { sessionId: 's', selector: item.selector });
});
it('validates discovery for all three runtimes', () => {
  for (const source of ['flutter', 'device'])
    parseTool('get_interactive_elements', { sessionId: 's', source, detailed: true });
  expect(() => parseTool('get_interactive_elements', { sessionId: 's', source: 'web' })).toThrow();
});
it.skipIf(!process.env.PILOT_CHROMIUM && !existsSync(chromium.executablePath()))(
  'operates exact DOM nodes and refuses replaced controls',
  async () => {
    const browser = await chromium.launch({ executablePath: process.env.PILOT_CHROMIUM });
    try {
      const page = await browser.newPage();
      await page.setContent(
        '<p>static</p><button onclick="document.title=123"><span>Save</span></button><input type=password value="secret"><button disabled>Off</button>',
      );
      const run = async (tool: string, args: object) => {
        const input = { sessionId: 's', target: { runtimeId: 'r', generation: 1, pageId: 'p' }, ...args };
        parseTool(tool, input);
        return (await executeWebUi(page, tool, input, new AbortController().signal)) as any;
      };
      const data = await run('get_interactive_elements', { source: 'web' });
      expect(data.total).toBe(3);
      expect(JSON.stringify(data)).not.toContain('secret');
      const [button, input, disabled] = data.elements;
      expect(disabled.actionable).toBe(false);
      await run('tap', { selector: button.selector });
      expect(await page.title()).toBe('123');
      await run('enter_text', { selector: input.selector, text: 'updated' });
      expect(await page.locator('input').inputValue()).toBe('updated');
      await page
        .locator('button')
        .first()
        .evaluate((el) => el.replaceWith(el.cloneNode(true)));
      await expect(run('tap', { selector: button.selector })).rejects.toMatchObject({
        code: 'STALE_REFERENCE',
      });
    } finally {
      await browser.close();
    }
  },
);
