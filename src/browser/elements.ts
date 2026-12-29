import { randomUUID } from 'node:crypto';
import type { Page, Frame, JSHandle } from 'playwright';
import { BrowserError } from './protocol';
import type { Element as MonkeyElement } from '../testing/monkey/model';
import type { WebSelector } from './ui-schema';

export const testIdAttributes = ['data-testid', 'data-test-id', 'test-id'];
export const testIdSelector = testIdAttributes.map((name) => '[' + name + ']').join(',');

type RoleTarget = Extract<WebSelector, { role: string }>;

const snapshots = new WeakMap<
  Page | Frame,
  { id: string; rows: JSHandle<{ el: Element; valid: () => boolean }[]> }
>();
export async function webElements(
  page: Page | Frame,
  args: {
    maxNodes?: number;
    interactiveOnly?: boolean;
    detailed?: boolean;
    monkey?: boolean;
    ignoreTestIds?: string[];
  },
) {
  const id = 'web:' + randomUUID();
  const data = await page.evaluateHandle(
    ({ id, max, all, details, monkey, ignoreTestIds, testIdAttributes }) => {
      const ignored = new Set(ignoreTestIds);
      const marked = (element: Element | null): boolean => {
        for (let node = element; node; node = node.parentElement) {
          if (testIdAttributes.some((name) => ignored.has(node.getAttribute(name)!))) return true;
          const control = node instanceof HTMLLabelElement ? node.control : null;
          if (control && testIdAttributes.some((name) => ignored.has(control.getAttribute(name)!)))
            return true;
        }
        return false;
      };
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
      // Replay/export requires uniqueness in the whole frame, not just among
      // currently visible or interactive controls. Explore duplicates by ref.
      const testIds = new Map<string, number>();
      if (monkey)
        for (const el of document.querySelectorAll('[data-testid]')) {
          const key = el.getAttribute('data-testid')!;
          testIds.set(key, (testIds.get(key) ?? 0) + 1);
        }
      let total = 0;
      for (const el of [document.documentElement, ...document.querySelectorAll('body *')]) {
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
        const root = el === document.scrollingElement;
        const scroll =
          (root && el.scrollHeight > innerHeight) ||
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
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        if (ignored.size && (marked(el) || (tap && marked(hit)))) continue;
        if (total++ >= max) continue;
        const ref = id + ':' + rows.length;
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
        const focused = el === document.activeElement;
        const actions = [
          ...(tap ? ['tap', 'double_tap', 'long_press'] : []),
          ...(el.matches('select:not([multiple])') ? ['select_option'] : []),
          ...(editable &&
          (monkey
            ? !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || !el.readOnly
            : !el.matches(':read-only'))
            ? [
                'enter_text',
                ...(monkey &&
                (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
                  ? el.value.length
                  : el.textContent?.length)
                  ? ['clear_text']
                  : []),
              ]
            : []),
          ...(monkey && tap && focused ? ['press_key'] : []),
          ...(monkey && el.matches('input[type=range]') ? ['drag'] : []),
          ...(scroll ? ['scroll'] : []),
        ];
        const state = (name: string) =>
          el.hasAttribute(name) ? el.getAttribute(name) === 'true' : undefined;
        const testId = el.getAttribute('data-testid');
        const anchor = el.closest('a[href]');
        const leavesApp =
          anchor instanceof HTMLAnchorElement &&
          (anchor.origin !== location.origin || !['http:', 'https:'].includes(anchor.protocol));
        elements.push({
          ref,
          selector: { source: 'web' as const, ref },
          type: el.getAttribute('role') || el.tagName.toLowerCase(),
          label: label?.trim().slice(0, 256) || undefined,
          actions,
          enabled,
          actionable: enabled && !!actions.length && (root || (!!hit && el.contains(hit))),
          inputKind: editable ? (el.getAttribute('type') ?? undefined) : undefined,
          context: el.closest('dialog,[role=dialog]') ? 'dialog' : undefined,
          focused,
          leavesApp: monkey && leavesApp,
          navigation:
            monkey &&
            (el.matches('a[href], [role=link], [role=tab]') ||
              el.closest('nav, [role=navigation], [role=tablist]') !== null),
          checked:
            el instanceof HTMLInputElement && el.matches('[type=checkbox],[type=radio]')
              ? el.checked
              : state('aria-checked'),
          selected: state('aria-selected'),
          obscured: obscured || undefined,
          testId: testId && (!monkey || testIds.get(testId) === 1) ? testId : undefined,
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
    {
      id,
      max: args.maxNodes ?? 200,
      all: args.interactiveOnly === false,
      details: args.detailed,
      monkey: args.monkey,
      ignoreTestIds: args.ignoreTestIds,
      testIdAttributes,
    },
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
  for (const scope of [page, ...page.mainFrame().childFrames().slice(0, 16)]) {
    const snapshot = snapshots.get(scope);
    if (!snapshot || !ref.startsWith(snapshot.id + ':')) continue;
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

export function visualWebState(page: Page) {
  return page.evaluate(() => {
    const visible = (node: Element) => {
      const rect = node.getBoundingClientRect();
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.right > 0 &&
        rect.bottom > 0 &&
        rect.left < innerWidth &&
        rect.top < innerHeight &&
        node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      );
    };
    const marked = (selector: string) => [...document.querySelectorAll(selector)].slice(0, 200).some(visible);
    const loading = marked('progress:not([value]),[role=progressbar],[aria-busy=true]');
    return {
      blank:
        document.readyState !== 'loading' &&
        !loading &&
        !document.body?.innerText.trim() &&
        !marked('canvas,svg,img,video,input,select,textarea,button,iframe'),
      loading,
      hasHistory: history.length > 1,
      route: location.pathname.replace(/\d+/g, '#'),
    };
  });
}

// Explore visible first-level same-origin iframes, never independently navigate their source.
async function associateStableRoles(
  scope: Page | Frame,
  elements: MonkeyElement[],
  targets: readonly RoleTarget[],
  frameId: string | undefined,
  signal: AbortSignal,
) {
  const snapshot = snapshots.get(scope);
  if (!snapshot) return;
  for (const target of targets) {
    signal.throwIfAborted();
    if (target.frame?.testId !== frameId) continue;
    try {
      const locator = scope.getByRole(target.role as Parameters<Page['getByRole']>[0], {
        name: target.name,
        exact: true,
      });
      if ((await locator.count()) !== 1) continue;
      const index = await locator.evaluate(
        (el, rows) => rows.findIndex((row) => row.el === el),
        snapshot.rows,
        {
          timeout: 150,
        },
      );
      // One-shot association with the hit-tested snapshot only. Never store a name
      // inferred from app content, or bind a role locator to a different element.
      const row = elements[index];
      if (row?.actionable && row.selector.ref === snapshot.id + ':' + index && !row.stableRole)
        row.stableRole = target;
    } catch {
      // A role that changed or became ambiguous is not a persistent selector.
    }
  }
}

export async function monkeyWebElements(
  page: Page,
  origin: string,
  signal: AbortSignal,
  roles: readonly RoleTarget[] = [],
  ignoreTestIds?: string[],
) {
  const discovery = { monkey: true, ignoreTestIds };
  const primary = await webElements(page, { ...discovery, maxNodes: 300 });
  const frames = page.mainFrame().childFrames();
  let truncated = primary.truncated || frames.length > 16;
  const elements = [...primary.elements];
  if (roles.length) await associateStableRoles(page, elements, roles, undefined, signal);
  for (const [index, child] of frames.slice(0, 16).entries()) {
    signal.throwIfAborted();
    if (elements.length >= 300) {
      truncated = true;
      break;
    }
    let handle;
    try {
      if (new URL(child.url()).origin !== origin) {
        truncated = true;
        continue;
      }
      handle = await child.frameElement();
      const marking = await handle.evaluate(
        (el, { ignoreTestIds, selector, attributes }) => {
          if (!(el instanceof HTMLElement)) return { visible: false };
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          const id = el.getAttribute('data-testid');
          function* ancestors(node: Element) {
            let parent = node.parentElement;
            while (parent) {
              yield parent;
              parent = parent.parentElement;
            }
          }
          return {
            visible:
              hit === el &&
              ![el, ...ancestors(el)].some(
                (node) =>
                  node.matches(selector) &&
                  attributes.some((name) => ignoreTestIds.includes(node.getAttribute(name)!)),
              ),
            id,
            unique:
              !!id &&
              [...document.querySelectorAll('[data-testid]')].filter(
                (node) => node.getAttribute('data-testid') === id,
              ).length === 1,
          };
        },
        { ignoreTestIds: ignoreTestIds ?? [], selector: testIdSelector, attributes: testIdAttributes },
      );
      if (!marking.visible) continue;
      const observed = await webElements(child, { ...discovery, maxNodes: 300 - elements.length });
      if (roles.length && marking.unique && marking.id)
        await associateStableRoles(child, observed.elements, roles, marking.id, signal);
      elements.push(
        ...observed.elements.map((row) => ({
          ...row,
          context: 'iframe:' + (marking.unique ? marking.id : index) + (row.context ? ':' + row.context : ''),
          testId: marking.unique ? row.testId : undefined,
          ...(marking.unique && marking.id ? { frame: { testId: marking.id } } : {}),
          actions: row.actions.filter((action: string) => action !== 'scroll'),
        })),
      );
      truncated ||= observed.truncated || child.childFrames().length > 0;
    } catch {
      truncated = true;
    } finally {
      await handle?.dispose().catch(() => {});
    }
  }
  return { ...primary, elements, truncated };
}
