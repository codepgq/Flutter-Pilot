import { randomUUID } from 'node:crypto';
import type { Page, JSHandle } from 'playwright';
import { BrowserError } from './protocol';

const snapshots = new WeakMap<
  Page,
  { id: string; rows: JSHandle<{ el: Element; valid: () => boolean }[]> }
>();
export async function webElements(
  page: Page,
  args: { maxNodes?: number; interactiveOnly?: boolean; detailed?: boolean },
) {
  const id = 'web:' + randomUUID();
  const data = await page.evaluateHandle(
    ({ id, max, all, details }) => {
      const rows = [],
        elements = [];
      const identityOf = (el: Element) =>
        JSON.stringify([
          el.getAttribute('data-testid'),
          el.getAttribute('aria-label'),
          el.getAttribute('href'),
          el.id,
          el.getAttribute('type'),
          el.matches('button,a,[role=button]') ? el.textContent?.slice(0, 256) : null,
        ]);
      let total = 0;
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (
          !r.width ||
          !r.height ||
          r.bottom <= 0 ||
          r.right <= 0 ||
          r.left >= innerWidth ||
          r.top >= innerHeight ||
          !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        )
          continue;
        const style = getComputedStyle(el);
        const scroll =
          (['auto', 'scroll', 'overlay'].includes(style.overflowY) && el.scrollHeight > el.clientHeight) ||
          (['auto', 'scroll', 'overlay'].includes(style.overflowX) && el.scrollWidth > el.clientWidth);
        const editable = el.matches(
          'textarea,input:not([type]),input:is([type=text],[type=search],[type=password],[type=email],[type=url],[type=tel],[type=number]),[contenteditable=true],[contenteditable=""]',
        );
        const tap =
          editable ||
          el.matches(
            'button,a[href],input,select,summary,[onclick],[tabindex]:not([tabindex="-1"]),[role=button],[role=link],[role=checkbox],[role=switch],[role=radio],[role=tab],[role=menuitem]',
          );
        if (
          !tap &&
          !scroll &&
          (!all || el.childElementCount || !el.textContent?.trim() || el.closest('[contenteditable]'))
        )
          continue;
        if (total++ >= max) continue;
        const ref = id + ':' + rows.length;
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        const enabled = !el.closest('[inert],[aria-disabled=true]') && !el.matches(':disabled');
        const obscured = el.matches('input[type=password]');
        const label =
          el.getAttribute('aria-label') ||
          el
            .getAttribute('aria-labelledby')
            ?.split(/\s+/)
            .map((k) => document.getElementById(k)?.textContent)
            .join(' ') ||
          el.getAttribute('placeholder') ||
          el.getAttribute('title') ||
          (el instanceof HTMLInputElement ? el.labels?.[0]?.textContent : undefined) ||
          (!editable && !el.querySelector('textarea,[contenteditable]') ? el.textContent : null);
        const actions = [
          ...(tap ? ['tap'] : []),
          ...(editable && !el.matches(':read-only') ? ['enter_text'] : []),
          ...(scroll ? ['scroll'] : []),
        ];
        const state = (name: string) =>
          el.hasAttribute(name) ? el.getAttribute(name) === 'true' : undefined;
        elements.push({
          ref,
          selector: { source: 'web', ref },
          type: el.getAttribute('role') || el.tagName.toLowerCase(),
          label: label?.trim().slice(0, 256) || undefined,
          actions,
          enabled,
          actionable: enabled && !!actions.length && !!hit && el.contains(hit),
          focused: el === document.activeElement,
          checked:
            el instanceof HTMLInputElement && el.matches('[type=checkbox],[type=radio]')
              ? el.checked
              : state('aria-checked'),
          selected: state('aria-selected'),
          obscured: obscured || undefined,
          testId: el.getAttribute('data-testid') ?? undefined,
          ...(details ? { bounds: { x: r.x, y: r.y, width: r.width, height: r.height } } : {}),
        });
        const identity = identityOf(el);
        const url = location.href;
        rows.push({
          el,
          valid: () => el.isConnected && location.href === url && identityOf(el) === identity,
        });
      }
      return { rows, result: { source: 'web', snapshotId: id, total, truncated: total > max, elements } };
    },
    { id, max: args.maxNodes ?? 200, all: args.interactiveOnly === false, details: args.detailed },
  );
  try {
    const result = await data.evaluate((d) => d.result);
    const rows = await data.getProperty('rows');
    const previous = snapshots.get(page);
    snapshots.set(page, { id, rows });
    await previous?.rows.dispose();
    return result;
  } finally {
    await data.dispose();
  }
}

export async function webReference(page: Page, ref: string) {
  const snapshot = snapshots.get(page);
  if (snapshot && ref.startsWith(snapshot.id + ':')) {
    const handle = await snapshot.rows
      .evaluateHandle(
        (rows, index) => {
          const row = rows[index];
          return row?.valid() ? row.el : null;
        },
        Number(ref.slice(snapshot.id.length + 1)),
      )
      .catch(() => null);
    const element = handle?.asElement();
    if (element) return element;
    await handle?.dispose();
  }
  throw new BrowserError('STALE_REFERENCE', 'Page or element changed. Discover elements again.');
}
