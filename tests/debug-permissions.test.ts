import { expect, it, vi } from 'vitest';
import { parseNativeSource } from '../src/automation/native';
import {
  handleSystemPermission,
  permissionPlanSchema,
  type PermissionState,
} from '../src/testing/system-permission';

const title = 'Allow Pilot Example to send notifications?';
function setup(
  options: {
    ios?: boolean;
    initial?: PermissionState;
    wrongOwner?: boolean;
    duplicate?: boolean;
    twoAlerts?: boolean;
    unknownResult?: boolean;
  } = {},
) {
  let state: PermissionState = options.initial ?? 'not_determined';
  let show = false;
  const owner = options.ios ? 'com.apple.springboard' : 'com.android.permissioncontroller';
  const node = (type: string, attrs: string) =>
    options.ios
      ? `<XCUIElementType${type} ${attrs} x="0" y="0" width="100" height="100" visible="true"/>`
      : `<node class="android.widget.${type}" ${attrs} package="${owner}" bounds="[0,0][100,100]"/>`;
  const notice = node('StaticText', `${options.ios ? 'label' : 'text'}="${title}"`);
  const androidID = (choice: string) => `resource-id="${owner}:id/permission_${choice}_button"`;
  const allow = node('Button', options.ios ? 'label="Allow"' : androidID('allow'));
  const deny = node('Button', options.ios ? 'label="Deny"' : androidID('deny'));
  const alert = `<XCUIElementTypeAlert ${options.ios ? `label="${title}" visible="true" x="0" y="0" width="100" height="100"` : ''}>${notice}${allow}${deny}${options.duplicate ? allow : ''}</XCUIElementTypeAlert>`;
  const widgets = parseNativeSource(
    `<hierarchy>${alert}${options.twoAlerts ? alert : ''}</hierarchy>`,
    'fixture',
  );
  const receipts = vi.fn();
  const trigger = vi.fn(async () => {
    show = true;
  });
  const click = vi.fn(async (_observation: unknown, _node: unknown) => {
    show = false;
    if (options.unknownResult) throw new Error('device lost after click');
    state = options.ios ? 'denied' : 'granted';
  });
  const plan = permissionPlanSchema.parse({
    id: 'notifications',
    initial: 'not_determined',
    trigger: 'ask',
    choice: options.ios ? 'deny' : 'allow',
    timeoutMs: 1000,
    ios: { title, allow: 'Allow', deny: 'Deny' },
    android: { title, allow: 'permission_allow_button', deny: 'permission_deny_button' },
  });
  return {
    click,
    trigger,
    receipts,
    run: () =>
      handleSystemPermission(
        plan,
        {
          platform: options.ios ? 'ios' : 'android',
          read: async () => state,
          observe: async () => ({
            owner: show && !options.wrongOwner ? owner : 'dev.pilot',
            nodes: show ? widgets : [],
          }),
          click,
          update: receipts,
        },
        trigger,

        AbortSignal.timeout(1500),
      ),
  };
}

it.each([false, true])(
  'arms before the action, clicks one system decision, and verifies OS state (%s)',
  async (ios) => {
    const fixture = setup({ ios });
    await fixture.run();
    expect(fixture.click).toHaveBeenCalledTimes(1);
    expect(fixture.click.mock.calls[0][1]).toMatchObject(
      ios ? { text: 'Deny' } : { resourceId: expect.stringMatching(/permission_allow_button$/) },
    );
    expect(fixture.receipts.mock.lastCall?.[0]).toMatchObject({
      mode: 'system',
      phase: 'verified',
      final: ios ? 'denied' : 'granted',
    });
  },
);

it('does not trigger or hide an already granted permission', async () => {
  const fixture = setup({ initial: 'granted' });
  await expect(fixture.run()).rejects.toMatchObject({ code: 'PERMISSION_PRECONDITION' });
  expect(fixture.trigger).not.toHaveBeenCalled();
  expect(fixture.click).not.toHaveBeenCalled();
});

it('never clicks an app-owned imitation or an ambiguous system dialog', async () => {
  const wrong = setup({ wrongOwner: true }),
    duplicate = setup({ duplicate: true });
  await expect(duplicate.run()).rejects.toMatchObject({ code: 'PERMISSION_AMBIGUOUS' });
  expect(duplicate.click).not.toHaveBeenCalled();
  await expect(wrong.run()).rejects.toMatchObject({ code: 'PERMISSION_NOT_OBSERVED' });
  expect(wrong.click).not.toHaveBeenCalled();
});

it('never replays a native decision that may already have happened', async () => {
  const fixture = setup({ unknownResult: true });
  await expect(fixture.run()).rejects.toMatchObject({ code: 'PERMISSION_UNCONFIRMED', uncertain: true });
  expect(fixture.click).toHaveBeenCalledTimes(1);
});

it('rejects two iOS alerts with the same title even when duplicated labels inside one alert are permitted', async () => {
  const fixture = setup({ ios: true, twoAlerts: true });
  await expect(fixture.run()).rejects.toMatchObject({ code: 'PERMISSION_AMBIGUOUS' });
  expect(fixture.click).not.toHaveBeenCalled();
});
