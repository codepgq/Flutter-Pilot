import { z } from 'zod';
import { TestError } from './model';
import type { Rule, HistoryEntry } from '../model';
const key = z.string().trim().min(1).max(128);
export const loginProfile = z
  .object({
    accountKey: key,
    guestKey: key,
    loginRuleId: key,
    timeoutMs: z.number().int().min(500).max(60000).default(10000),
  })
  .strict()
  .refine((p) => p.guestKey !== p.accountKey, '身份和访客标识不能相同');
export type LoginProfile = z.infer<typeof loginProfile>;
const guard = 'pilot-profile-unmatched';
export function protectLogin(rules: Rule[], profile: LoginProfile): Rule[] {
  const matches = rules.filter((r) => r.id === profile.loginRuleId);
  if (
    matches.length !== 1 ||
    !matches[0].mock ||
    !matches[0].match.host ||
    !matches[0].match.path ||
    rules.some((r) => r.id === guard || !r.mock || r.redirect || r.request)
  )
    throw new TestError('INVALID_PROFILE', '登录需唯一的本地 Mock，且所有启用的 HTTP 规则必须为 Mock。');
  return [
    ...rules,
    {
      id: guard,
      name: guard,
      priority: -1000000,
      enabled: true,
      match: {},
      mock: { status: 503, headers: { 'content-type': 'application/json' }, body: '{}' },
    },
  ];
}
export async function ensureLogin(
  profile: LoginProfile,
  visible: (key: string, timeout: number) => Promise<boolean>,
  login: () => Promise<void>,
  records: () => Promise<HistoryEntry[]>,
  signal: AbortSignal,
) {
  const check = async (key: string, t: number) => {
    signal.throwIfAborted();
    return visible(key, t);
  };
  const end = Date.now() + profile.timeoutMs;
  do {
    if (await check(profile.accountKey, 300)) {
      if (await check(profile.guestKey, 150)) break;
      signal.throwIfAborted();
      return 'reused';
    }
    if (await check(profile.guestKey, 300)) {
      if (await check(profile.accountKey, 150)) break;
      signal.throwIfAborted();
      await login();
      if (!(await check(profile.accountKey, profile.timeoutMs)) || (await check(profile.guestKey, 150)))
        break;
      const events = await records();
      signal.throwIfAborted();
      if (
        events.filter((r) => r.requestRuleId === profile.loginRuleId).length !== 1 ||
        events.some((r) => !r.mocked || r.requestRuleId === guard) ||
        !events.some(
          (r) =>
            r.requestRuleId === profile.loginRuleId &&
            r.mocked &&
            r.response &&
            r.response.status >= 200 &&
            r.response.status < 300,
        )
      )
        throw new TestError('PROFILE_MOCK_MISSING', '登录 Mock 须恰好成功一次，且不能存在未覆盖请求。');
      return 'logged_in';
    }
  } while (Date.now() < end);
  throw new TestError('PROFILE_UNCONFIRMED', '无法唯一确认目标账号或访客状态，停止执行。');
}
