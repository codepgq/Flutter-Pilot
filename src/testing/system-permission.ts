import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { NativeNode } from '../automation/native';
import { TestError } from './model';

const label = z.string().min(1).max(250);
export const permissionPlanSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/),
    initial: z.literal('not_determined'),
    choice: z.enum(['allow', 'deny']),
    trigger: z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/),
    timeoutMs: z.number().int().min(1000).max(60000).default(15000),
    ios: z.object({ title: label, allow: label, deny: label }).strict().optional(),
    android: z
      .object({
        title: label,
        allow: z.string().regex(/^permission_allow(?:_[a-z_]+)?_button$/),
        deny: z.enum(['permission_deny_button', 'permission_deny_and_dont_ask_again_button']),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((plan) => !!(plan.ios || plan.android) && (!plan.ios || plan.ios.allow !== plan.ios.deny));
export type PermissionPlan = z.infer<typeof permissionPlanSchema>;
export type PermissionState = 'not_determined' | 'granted' | 'denied' | 'unsupported';
export interface PermissionReceipt {
  permission: string;
  trigger: string;
  initial?: PermissionState;
  final?: PermissionState;
  choice: 'allow' | 'deny';
  mode: 'system';
  observation?: {
    owner: 'system' | 'other' | 'changed';
    alerts: number;
    titleMatched: boolean;
    choicesMatched: number;
  };
  phase: 'checking' | 'armed' | 'dispatching' | 'dismissed' | 'verified';
}

export const permissionPackages: ReadonlySet<string> = new Set([
  'com.android.permissioncontroller',
  'com.google.android.permissioncontroller',
  'com.android.packageinstaller',
]);
interface Observation {
  owner: string;
  nodes: NativeNode[];
  debug?: PermissionReceipt['observation'];
}

export function matchesPermissionTitle(
  actual: string | undefined,
  expected: string,
  platform: 'ios' | 'android',
) {
  if (!actual) return false;
  const normalize = (value: string) =>
    value
      .normalize('NFC')
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/\s+/g, platform === 'ios' ? '' : ' ')
      .trim();
  // Accessibility clients can join the alert title and explanatory paragraph.
  const segments = platform === 'ios' ? [actual, actual.split(/\n\s*\n/, 1)[0] ?? actual] : [actual];
  return segments.some((segment) => normalize(segment) === normalize(expected));
}

/** Accept only an OS-owned dialog, the configured app-specific title and both exact choices. */
function decision(plan: PermissionPlan, platform: 'ios' | 'android', { owner, nodes }: Observation) {
  const expected = plan[platform];
  if (!expected) throw new TestError('PERMISSION_PLATFORM', '没有为当前平台定义权限弹窗。');
  if (platform === 'ios' ? owner !== 'com.apple.springboard' : !permissionPackages.has(owner)) return;
  const visible = nodes.filter(
    ({ visible, packageName }) => visible && (platform === 'ios' || packageName === owner),
  );
  const title = visible.filter((node) =>
    [node.text, node.semantics].some((text) => matchesPermissionTitle(text, expected.title, platform)),
  );
  const buttons = (value: string) =>
    visible.filter(
      (node) =>
        node.actionable &&
        (platform === 'ios'
          ? node.type === 'XCUIElementTypeButton' && (node.text === value || node.semantics === value)
          : node.type === 'android.widget.Button' &&
            !!node.resourceId &&
            [...permissionPackages].some((namespace) => node.resourceId === `${namespace}:id/${value}`)),
    );
  let allow = buttons(expected.allow),
    deny = buttons(expected.deny);
  const ambiguous = () => new TestError('PERMISSION_AMBIGUOUS', '系统权限对话框匹配不唯一，未点击。');
  if (platform === 'ios') {
    const byRef = new Map(nodes.map((node) => [node.ref, node]));
    const alert = (node: NativeNode) => {
      let current: NativeNode | undefined = node;
      while (current && current.type !== 'XCUIElementTypeAlert') current = byRef.get(current.parentRef ?? '');
      return current?.ref;
    };
    // XCUITest may expose the same title on both the alert and its StaticText.
    // Require one matching alert and unique real buttons within that alert.
    const frames = new Set(title.map(alert).filter(Boolean));
    if (frames.size > 1) throw ambiguous();
    const [frame] = frames;
    if (!frame) return;
    allow = allow.filter((node) => alert(node) === frame);
    deny = deny.filter((node) => alert(node) === frame);
  } else if (title.length > 1) throw ambiguous();
  if (allow.length > 1 || deny.length > 1) throw ambiguous();
  if (!title.length || allow.length !== 1 || deny.length !== 1) return;
  return plan.choice === 'allow' ? allow[0] : deny[0];
}

interface PermissionHost {
  platform: 'ios' | 'android';
  read(signal: AbortSignal): Promise<PermissionState>;
  observe(signal: AbortSignal): Promise<Observation>;
  click(observation: Observation, button: NativeNode, signal: AbortSignal): Promise<void>;
  update(receipt: PermissionReceipt): void;
}

export async function handleSystemPermission(
  plan: PermissionPlan,
  host: PermissionHost,
  trigger: () => Promise<void>,
  signal: AbortSignal,
) {
  const scope = new AbortController();
  const until = AbortSignal.any([signal, scope.signal, AbortSignal.timeout(plan.timeoutMs)]);
  const receipt: PermissionReceipt = {
    permission: plan.id,
    trigger: plan.trigger,
    choice: plan.choice,
    mode: 'system',
    phase: 'checking',
  };
  const update = (phase: PermissionReceipt['phase']) => host.update({ ...receipt, phase });
  const expected = plan.choice === 'allow' ? 'granted' : 'denied';
  update('checking');
  let action: Promise<void> | undefined;
  let actionFailure: unknown;
  let dispatched = false,
    dismissed = false;
  try {
    receipt.initial = await host.read(until);
    update('checking');
    if (receipt.initial !== plan.initial)
      throw new TestError(
        'PERMISSION_PRECONDITION',
        `权限 ${plan.id} 的初始状态为 ${receipt.initial}，需要从未请求。未触发动作。`,
      );
    if (decision(plan, host.platform, await host.observe(until)))
      throw new TestError('PERMISSION_PRECONDITION', '权限对话框在触发前已出现，未点击。');
    until.throwIfAborted();
    update('armed');
    action = Promise.resolve()
      .then(trigger)
      .catch((error) => {
        actionFailure = error;
        scope.abort(error);
      });
    while (!until.aborted) {
      const observation = await host.observe(until);
      const button = decision(plan, host.platform, observation);
      if (JSON.stringify(receipt.observation) !== JSON.stringify(observation.debug)) {
        receipt.observation = observation.debug;
        update('armed');
      }
      if (button) {
        until.throwIfAborted();
        dispatched = true;
        update('dispatching');
        await host.click(observation, button, until);
        break;
      }
      await delay(100, undefined, { signal: until });
    }
    until.throwIfAborted();
    while (!until.aborted) {
      const remaining = await host.observe(until);
      if (!decision(plan, host.platform, remaining)) {
        dismissed = true;
        update('dismissed');
        receipt.final = await host.read(until);
        if (receipt.final === expected) {
          await action;
          if (actionFailure) throw actionFailure;
          until.throwIfAborted();
          update('verified');
          return;
        }
      }
      await delay(100, undefined, { signal: until });
    }
    throw until.reason;
  } catch (error) {
    if (actionFailure && !dispatched) throw actionFailure;
    if (dispatched)
      throw new TestError(
        'PERMISSION_UNCONFIRMED',
        dismissed
          ? '弹窗已关闭，但权限或触发动作结果未确认；不重复点击。'
          : '系统权限选择结果未确认；不重复点击。',
        true,
      );
    if (error instanceof TestError) throw error;
    if (signal.aborted) throw signal.reason;
    throw new TestError('PERMISSION_NOT_OBSERVED', '未确认指定系统权限对话框，未点击。');
  } finally {
    scope.abort();
    // The runner still owns the action until it settles. Never release the
    // observation scope into the next case while a native decision is pending.
    await action;
  }
}
