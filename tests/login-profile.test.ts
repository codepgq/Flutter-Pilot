import { it, expect, vi } from 'vitest';
import { ensureLogin, protectLogin, loginProfile } from '../src/testing/login-profile';
import type { HistoryEntry } from '../src/model';
const p = loginProfile.parse({ accountKey: 'fixture.a', guestKey: 'guest', loginRuleId: 'local-login' });
const signal = new AbortController().signal;
const hit = { mocked: true, requestRuleId: 'local-login', response: { status: 200 } } as HistoryEntry;
it('logs in once across two runs and logs in again only after returning to guest', async () => {
  let current = 'guest';
  const login = vi.fn(async () => {
    current = 'fixture.a';
  });
  const read = vi.fn(async () => [hit]);
  const run = () => ensureLogin(p, async (k) => k === current, login, read, signal);
  expect(await run()).toBe('logged_in');
  expect(await run()).toBe('reused');
  expect(login).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(1);
  current = 'guest';
  expect(await run()).toBe('logged_in');
  expect(login).toHaveBeenCalledTimes(2);
});
it('never submits when identity is ambiguous or wrong', async () => {
  const login = vi.fn();
  for (const value of [true, false])
    await expect(
      ensureLogin(
        { ...p, timeoutMs: 0 },
        async () => value,
        login,
        async () => [],
        signal,
      ),
    ).rejects.toMatchObject({ code: 'PROFILE_UNCONFIRMED' });
  expect(login).not.toHaveBeenCalled();
});
it('does not accept UI success when mock is missing', async () => {
  let current = 'guest';
  await expect(
    ensureLogin(
      p,
      async (k) => k === current,
      async () => {
        current = 'fixture.a';
      },
      async () => [],
      signal,
    ),
  ).rejects.toMatchObject({ code: 'PROFILE_MOCK_MISSING' });
});
it('rejects missing login rule and blocks unmatched requests on attached clients', () => {
  expect(() => protectLogin([], p)).toThrow();
  const rules = protectLogin(
    [
      {
        id: 'local-login',
        name: 'login',
        priority: 1,
        enabled: true,
        match: { host: 'fixture.invalid', path: '/login' },
        mock: { status: 200, headers: {}, body: '{}' },
      },
    ],
    p,
  );
  expect(rules.at(-1)).toMatchObject({ match: {}, mock: { status: 503 } });
});

it('rejects repeated login requests even when the last response succeeds', async () => {
  let current = 'guest';
  await expect(
    ensureLogin(
      p,
      async (k) => k === current,
      async () => {
        current = p.accountKey;
      },
      async () => [hit, hit],
      signal,
    ),
  ).rejects.toMatchObject({ code: 'PROFILE_MOCK_MISSING' });
});
