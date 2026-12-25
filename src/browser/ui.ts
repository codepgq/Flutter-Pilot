import { webElements, webReference } from './elements';
import type { Page, Locator } from 'playwright';
import { BrowserError } from './protocol';
import { webSelectorSchema, type WebSelector } from './ui-schema';
import { pause } from '../automation/model';

async function locator(page: Page, input: unknown): Promise<Locator> {
  const selector = webSelectorSchema.parse(input);
  let scope: any = page;
  if (selector.frame) {
    const frame = page.getByTestId(selector.frame.testId);
    const count = await frame.count();
    if (count !== 1)
      throw new BrowserError(
        count ? 'AMBIGUOUS_FRAME' : 'FRAME_NOT_FOUND',
        'Frame testId must resolve to one iframe.',
      );
    if (await frame.evaluate((el) => el.tagName !== 'IFRAME'))
      throw new BrowserError('FRAME_INVALID', 'Frame selector is not an iframe.');
    scope = frame.contentFrame();
  }
  return 'testId' in selector
    ? scope.getByTestId(selector.testId)
    : scope.getByRole(selector.role, { name: selector.name, exact: true });
}
async function unique(page: Page, selector: unknown) {
  const value = await locator(page, selector),
    count = await value.count();
  if (count !== 1)
    throw new BrowserError(
      count ? 'AMBIGUOUS_TARGET' : 'NOT_FOUND',
      `Expected one DOM target; found ${count}.`,
    );
  return value;
}
async function observation(value: Locator) {
  const count = await value.count();
  if (count > 1) throw new BrowserError('AMBIGUOUS_TARGET', `Found ${count} DOM targets.`);
  if (!count)
    return { code: 'NOT_FOUND', present: false, visible: false, enabled: false, actionable: false, text: '' };
  const visible = await value.isVisible(),
    enabled = await value.isEnabled();
  const detail = await value.evaluate((el) => {
    const box = el.getBoundingClientRect(),
      x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    const hit = el.ownerDocument.elementFromPoint(x, y);
    return { hit: !!hit && (el === hit || el.contains(hit)), text: el.textContent ?? '' };
  });
  return {
    code: 'OBSERVED',
    present: true,
    visible,
    enabled,
    actionable: visible && enabled && detail.hit,
    text: detail.text,
  };
}
export async function executeWebUi(page: Page, tool: string, args: any, signal: AbortSignal) {
  const started = performance.now(),
    timeout = args.timeoutMs ?? 5000;
  signal.throwIfAborted();
  const result = (extra: Record<string, unknown> = {}) => ({
    ok: true,
    backend: 'web',
    ...extra,
    timings: { totalMs: performance.now() - started },
  });
  if (tool === 'get_interactive_elements') return result(await webElements(page, args));
  if (tool === 'get_ui_snapshot') {
    const nodes = await page.locator('body *').evaluateAll(
      (elements, max) =>
        elements.slice(0, max).map((el) => {
          const r = el.getBoundingClientRect(),
            style = getComputedStyle(el);
          return {
            type: el.tagName.toLowerCase(),
            testId: el.getAttribute('data-testid') ?? undefined,
            role: el.getAttribute('role') ?? undefined,
            text: (el.textContent ?? '').slice(0, 256),
            visible: r.width > 0 && r.height > 0 && style.visibility !== 'hidden',
            enabled: !el.matches(':disabled'),
            bounds: { x: r.x, y: r.y, width: r.width, height: r.height },
          };
        }),
      args.maxNodes ?? 200,
    );
    return result({ nodes, widgets: nodes, url: page.url() });
  }
  if (tool === 'take_screenshot') {
    const dimensions = await page.evaluate(
      (full) => ({
        width: full ? Math.max(document.documentElement.scrollWidth, innerWidth) : innerWidth,
        height: full ? Math.max(document.documentElement.scrollHeight, innerHeight) : innerHeight,
      }),
      args.mode === 'full_page',
    );
    if (
      dimensions.width > 16384 ||
      dimensions.height > 16384 ||
      dimensions.width * dimensions.height > 32_000_000
    )
      throw new BrowserError('SCREENSHOT_LIMIT', 'Screenshot exceeds 16384px or 32 million pixels.');
    const png = await page.screenshot({
      ...(args.batchMask
        ? {
            mask: [
              page.locator(
                'input,textarea,select,[contenteditable],iframe,canvas,video,img,svg,object,embed,[data-pilot-private]',
              ),
            ],
            style: args.maskedDemo
              ? 'input,textarea,select,[contenteditable]{visibility:hidden!important}'
              : '*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;background-image:none!important;caret-color:transparent!important}',
          }
        : {}),
      type: 'png',
      fullPage: args.mode === 'full_page',
      timeout,
      scale: 'css',
    });
    if (png.length > 12 * 1024 * 1024) throw new BrowserError('SCREENSHOT_LIMIT', 'PNG exceeds 12 MiB.');
    const width = png.readUInt32BE(16),
      height = png.readUInt32BE(20);
    if (width > 16384 || height > 16384 || width * height > 32_000_000)
      throw new BrowserError('SCREENSHOT_LIMIT', 'Page dimensions changed beyond screenshot limit.');
    return result({
      width,
      height,
      mode: args.mode,
      source: 'web',
      image: { mimeType: 'image/png', data: png.toString('base64') },
    });
  }
  if (tool === 'press_key' && !args.selector) {
    await page.keyboard.press([...(args.modifiers ?? []), args.keyName].join('+'));
    signal.throwIfAborted();
    return result({ inputMethod: 'browser-keyboard' });
  }
  if (tool === 'wait_for_widget') {
    const selector = webSelectorSchema.parse(args.selector),
      condition = args.state ?? 'present';
    const deadline = performance.now() + timeout;
    let attempts = 0,
      last: any = { code: 'NOT_FOUND' };
    do {
      signal.throwIfAborted();
      attempts++;
      last = await observation(await locator(page, selector));
      last.textMatches =
        condition === 'text_equals'
          ? last.text === args.text
          : condition === 'text_contains'
            ? last.text.includes(args.text)
            : condition === 'text_changed'
              ? last.text !== args.text
              : undefined;
      const matched =
        condition === 'absent'
          ? !last.present
          : condition.startsWith('text_')
            ? last.present && last.textMatches
            : last[condition];
      if (matched) return result({ condition, attempts });
      if (performance.now() >= deadline) break;
      await pause(Math.min(50, Math.max(1, deadline - performance.now())), signal);
    } while (true);
    const { text: _text, ...lastObservation } = last;
    return {
      ok: false,
      backend: 'web',
      code: 'WAIT_TIMEOUT',
      message: 'DOM condition was not met before the deadline.',
      diagnostics: { selector, condition, timeoutMs: timeout, attempts, lastObservation },
    };
  }
  if (tool === 'find_widget')
    return result({ selector: args.selector, ...(await observation(await unique(page, args.selector))) });
  const handle = args.selector?.ref ? await webReference(page, args.selector.ref) : undefined;
  try {
    const value = handle ?? (await unique(page, args.selector));
    const inspect = <R>(fn: (el: Element, left: boolean) => R, left: boolean) =>
      handle ? handle.evaluate(fn, left) : (value as Locator).evaluate(fn, left);
    const position =
      tool === 'drag'
        ? await inspect((el, left) => {
            if (!el.matches('input[type=range]')) return null;
            return {
              x: el.clientWidth * (left ? 0.15 : 0.85),
              y: el.clientHeight * 0.5,
            };
          }, args.direction === 'left')
        : undefined;
    if (position === null) throw new BrowserError('NOT_ACTIONABLE', 'Target is no longer a range input.');
    if (
      ['tap', 'enter_text', 'double_tap', 'long_press', 'select_option', 'press_key', 'drag'].includes(tool)
    ) {
      try {
        await value.click({ trial: true, timeout });
        if (position) await value.click({ trial: true, timeout, position });
      } catch {
        throw new BrowserError('NOT_ACTIONABLE', 'DOM target is disabled, covered or not actionable.');
      }
      signal.throwIfAborted();
    }
    if (tool === 'tap') await value.click({ timeout });
    else if (tool === 'double_tap') await value.dblclick({ timeout });
    else if (tool === 'long_press') await value.click({ timeout, delay: 500 });
    else if (tool === 'press_key') {
      if (!(await inspect((el) => el === el.ownerDocument.activeElement, false)))
        throw new BrowserError('FOCUS_CHANGED', 'Keyboard target lost focus before the key was sent.');
      signal.throwIfAborted();
      await page.keyboard.press(args.keyName);
    } else if (position) {
      const bounds = await value.boundingBox();
      if (!bounds) throw new BrowserError('NOT_ACTIONABLE', 'Range target no longer has a layout box.');
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      signal.throwIfAborted();
      await page.mouse.down();
      try {
        await page.mouse.move(bounds.x + position.x, bounds.y + position.y, { steps: 8 });
      } finally {
        await page.mouse.up();
      }
    } else if (tool === 'select_option') {
      await value.press('ArrowDown', { timeout });
    } else if (tool === 'enter_text') {
      if (!(await value.isEditable())) throw new BrowserError('NOT_EDITABLE', 'DOM target is not editable.');
      const numeric =
        args.monkey === true && (await inspect((el) => el.matches('input[type=number]'), false));
      if (numeric) {
        // Playwright rejects invalid numbers before dispatching. Let Chromium apply its own
        // filtering and input events instead of stopping on ordinary invalid-number cases.
        if (args.mode !== 'append') await value.fill('', { timeout });
        else await value.press('End', { timeout });
        if (args.text) {
          if (!(await inspect((el) => el === el.ownerDocument.activeElement, false)))
            return { ok: false, code: 'FOCUS_CHANGED', uncertain: true };
          signal.throwIfAborted();
          await page.keyboard.insertText(args.text);
        }
      } else {
        const text = args.mode === 'append' ? (await value.inputValue()) + args.text : args.text;
        await value.fill(text, { timeout });
      }
    } else if (tool === 'scroll') {
      const direction = args.direction ?? 'down',
        horizontal = direction === 'left' || direction === 'right',
        distance = (args.distance ?? 400) * (direction === 'up' || direction === 'left' ? -1 : 1);
      for (let step = 0; step < (args.targetSelector ? (args.maxSteps ?? 10) : 1); step++) {
        signal.throwIfAborted();
        const region = handle ?? (await unique(page, args.selector));
        const evaluate = <R>(fn: (el: Element, h: boolean) => R, arg: boolean) =>
          handle ? handle.evaluate(fn, arg) : (region as Locator).evaluate(fn, arg);
        const before = await evaluate(
          (el, h) => ({
            root: el === document.scrollingElement,
            position: h ? el.scrollLeft : el.scrollTop,
            limit: h ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight,
            overflow: h ? getComputedStyle(el).overflowX : getComputedStyle(el).overflowY,
          }),
          horizontal,
        );
        if (before.limit <= 0 || (!before.root && !['auto', 'scroll', 'overlay'].includes(before.overflow)))
          throw new BrowserError('NOT_SCROLLABLE', 'Selected region is not scrollable in this direction.');
        if ((distance > 0 && before.position >= before.limit) || (distance < 0 && before.position <= 0))
          throw new BrowserError(
            'SCROLL_BOUNDARY',
            'Selected region is at its boundary; no parent scrolling.',
          );
        if (!before.root) await region.scrollIntoViewIfNeeded({ timeout });
        const point = await evaluate((el, h) => {
          // Root scrolling still needs a real hit on this document, not a child
          // scroller or an embedded frame underneath the viewport center.
          const root = el === document.scrollingElement;
          const r = root
            ? { x: 0, y: 0, width: innerWidth, height: innerHeight }
            : el.getBoundingClientRect();
          for (const fx of [0.5, 0.15, 0.85])
            for (const fy of [0.5, 0.15, 0.85]) {
              const x = r.x + r.width * fx,
                y = r.y + r.height * fy;
              let hit = el.ownerDocument.elementFromPoint(x, y);
              if (!hit || !el.contains(hit)) continue;
              while (hit && hit !== el) {
                const style = getComputedStyle(hit);
                if (hit.matches('iframe,object,embed') || (root && style.position === 'fixed')) break;
                if (
                  ['auto', 'scroll', 'overlay'].includes(h ? style.overflowX : style.overflowY) &&
                  (h ? hit.scrollWidth > hit.clientWidth : hit.scrollHeight > hit.clientHeight)
                )
                  break;
                hit = hit.parentElement;
              }
              if (hit === el) return { x, y };
            }
          return null;
        }, horizontal);
        if (!point)
          throw new BrowserError(
            'NOT_ACTIONABLE',
            'No unobscured pointer position belongs to the selected scroll region.',
          );
        const delta =
          Math.sign(distance) *
          Math.min(Math.abs(distance), distance > 0 ? before.limit - before.position : before.position);
        signal.throwIfAborted();
        await page.mouse.move(point.x, point.y);
        signal.throwIfAborted();
        await page.mouse.wheel(horizontal ? delta : 0, horizontal ? 0 : delta);
        await evaluate(async (el, h) => {
          await new Promise<void>((resolve) => {
            let last = h ? el.scrollLeft : el.scrollTop,
              stable = 0,
              frames = 0;
            const tick = () => {
              const next = h ? el.scrollLeft : el.scrollTop;
              stable = next === last ? stable + 1 : 0;
              last = next;
              if (++frames >= 120 || stable >= 3) resolve();
              else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          });
        }, horizontal);
        if (!args.targetSelector) return result({ inputMethod: 'browser-wheel' });
        const found = await locator(page, args.targetSelector);
        if ((await found.count()) === 1 && (await found.isVisible()))
          return result({ inputMethod: 'browser-wheel' });
      }
      throw new BrowserError(
        'SCROLL_TARGET_NOT_FOUND',
        'Target was not found in the bounded selected region.',
      );
    } else throw new BrowserError('TARGET_UNSUPPORTED', 'This browser UI operation is unsupported.');
    signal.throwIfAborted();
    return result({ inputMethod: tool === 'tap' ? 'browser-pointer' : 'browser-input' });
  } finally {
    await handle?.dispose();
  }
}
