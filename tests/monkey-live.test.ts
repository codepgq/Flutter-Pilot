import { describe, expect, it } from 'vitest';
import { validateRuleDocument } from '../src/model';
import { normalizeVmUrl } from '../src/vm/client';
import {
  guardRuleId,
  liveGuardRules,
  monkeyLivePolicy,
  restrictObservation,
  wireRequestAllowed,
} from '../src/testing/monkey/live-policy';
import { resolveMonkeyProfile } from '../src/testing/monkey/model';
import type { Observation } from '../src/testing/monkey/model';

const policy = {
  allowedHosts: ['api.test.example.com'],
  allowedWrites: [
    { method: 'POST' as const, path: '/v1/auth/refresh' },
    { method: '*' as const, path: '/v1/drafts/*' },
  ],
};

describe('monkey live policy', () => {
  it('is optional in every field and only rejects malformed settings', () => {
    for (const value of [
      {},
      { denyActions: [] },
      { denyActions: ['wallet'] },
      { allowedHosts: ['API.test.example.com'] },
      policy,
    ])
      expect(monkeyLivePolicy.safeParse(value).success, JSON.stringify(value)).toBe(true);
    for (const value of [
      { allowedHosts: ['*'] },
      { allowedHosts: ['https://api.example.com'] },
      { allowedWrites: policy.allowedWrites },
      { ...policy, allowedWrites: [{ method: 'POST', path: 'v1' }] },
      { environment: 'test' },
    ])
      expect(monkeyLivePolicy.safeParse(value).success, JSON.stringify(value)).toBe(false);
  });

  it('waits for login by default and lets the host turn that off', () => {
    const base = { runtime: 'flutter', live: true, start: 'observe' } as const;
    const ref = { sceneId: 'ui', actionId: 'enter' };
    expect(resolveMonkeyProfile('flutter', base).manualLogin).toBe(true);
    expect(resolveMonkeyProfile('flutter', { ...base, manualLogin: false }).manualLogin).toBe(false);
    const setup = resolveMonkeyProfile('flutter', { ...base, setup: ref, reset: ref });
    expect(setup.manualLogin).toBe(false);
    expect(setup).toMatchObject({ setup: ref, reset: ref });
  });

  it('allows reads and listed writes, then denies the rest last', () => {
    const { rules } = validateRuleDocument({ version: 1, rules: liveGuardRules(policy) });
    const last = rules.at(-1)!;
    expect(last).toMatchObject({ id: guardRuleId, match: {}, mock: { status: 403 } });
    expect(rules.slice(0, -1).every((rule) => rule.priority > last.priority && rule.match.host)).toBe(true);
    expect(rules.filter((rule) => rule.match.path).map(({ match }) => [match.method, match.path])).toEqual([
      ['POST', '/v1/auth/refresh'],
      [undefined, '/v1/drafts/*'],
    ]);
  });

  it('flags writes that reached the network without a permit', () => {
    const base = 'https://api.test.example.com';
    expect(wireRequestAllowed(policy, 'get', 'https://cdn.example.com/a.png')).toBe(true);
    expect(wireRequestAllowed(policy, 'POST', base + '/v1/auth/refresh?x=1')).toBe(true);
    expect(wireRequestAllowed(policy, 'DELETE', base + '/v1/drafts/7')).toBe(true);
    expect(wireRequestAllowed(policy, 'POST', base + '/v1/orders')).toBe(false);
    expect(wireRequestAllowed(policy, 'POST', 'https://other.example.com/v1/auth/refresh')).toBe(false);
    expect(wireRequestAllowed(policy, 'DELETE', 'invalid')).toBe(false);
  });

  it('keeps every control unless the host excludes it', () => {
    const element = (ref: string, extra: object) => ({
      selector: { ref },
      actions: ['tap', 'long_press'],
      ...extra,
    });
    const raw = {
      canGoBack: true,
      elements: [
        element('unnamed', {}),
        element('buy', { label: 'Buy BTC' }),
        element('chinese', { label: '确认下单' }),
        element('password', { label: 'Password', obscured: true }),
        element('custom', { key: 'home.wallet_entry' }),
        element('camel', { key: 'openWalletButton', label: 'Next' }),
      ],
    } as unknown as Observation;
    expect(restrictObservation(raw)).toEqual({ observation: raw, excluded: 0 });
    const { observation, excluded } = restrictObservation(raw, ['Wallet']);
    expect(observation).toEqual({ ...raw, elements: raw.elements.slice(0, 4) });
    expect(excluded).toBe(2);
  });

  it('accepts the address printed by flutter run', () => {
    expect(normalizeVmUrl('http://127.0.0.1:5000/token=/')).toBe('ws://127.0.0.1:5000/token=/ws');
    expect(normalizeVmUrl('ws://127.0.0.1:5000/token=/ws')).toBe('ws://127.0.0.1:5000/token=/ws');
    expect(() => normalizeVmUrl('file:///tmp')).toThrow();
  });
});
