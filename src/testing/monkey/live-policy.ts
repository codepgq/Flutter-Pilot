import { z } from 'zod';
import type { Rule } from '../../model';
import { globRegex } from '../../glob';
import type { Element, Observation } from './model';

const host = z
  .string()
  .max(253)
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/, '只填写准确域名，不含协议、端口或通配符。')
  .transform((value) => value.toLowerCase());
const path = z
  .string()
  .max(512)
  .regex(/^\/[^\s?#]*$/, '写接口路径以 / 开头，可用 * 通配。');

/**
 * Optional limits a host chooses for its own live sessions. Every field is off unless the host sets it:
 * the plugin provides the mechanism and has no opinion about which business operations are acceptable.
 */
export const monkeyLivePolicy = z
  .object({
    allowedHosts: z.array(host).min(1).max(20).optional(),
    allowedWrites: z
      .array(z.object({ method: z.enum(['*', 'POST', 'PUT', 'PATCH', 'DELETE']), path }).strict())
      .max(50)
      .optional(),
    denyActions: z.array(z.string().trim().min(1).max(100)).max(200).optional(),
  })
  .strict()
  .refine(({ allowedHosts, allowedWrites }) => !allowedWrites || allowedHosts, {
    message: 'allowedWrites 需要同时填写 allowedHosts。',
  });
export type MonkeyLivePolicy = z.infer<typeof monkeyLivePolicy>;
export type NetworkLimits = Pick<MonkeyLivePolicy, 'allowedWrites'> & { allowedHosts: string[] };

const readMethods = ['GET', 'HEAD', 'OPTIONS'];
export const guardRuleId = 'pilot-live-guard-deny';

/** Ordered allowlist. The last rule answers everything else inside the App, before any socket opens. */
export function liveGuardRules(policy: NetworkLimits): Rule[] {
  const allow = (id: string, match: Rule['match']): Rule => ({
    id: 'pilot-live-guard-' + id,
    name: 'Monkey 放行',
    enabled: true,
    priority: 1,
    match,
    request: {},
  });
  return [
    ...policy.allowedHosts.flatMap((name, index) => [
      ...readMethods.map((method) => allow(`read-${index}-${method}`, { host: name, method })),
      ...(policy.allowedWrites ?? []).map((write, item) =>
        allow(`write-${index}-${item}`, {
          host: name,
          ...(write.method === '*' ? {} : { method: write.method }),
          path: write.path,
        }),
      ),
    ]),
    {
      id: guardRuleId,
      name: 'Monkey 拦截',
      enabled: true,
      priority: 0,
      match: {},
      mock: {
        status: 403,
        headers: { 'content-type': 'application/json' },
        body: '{"code":"PILOT_MONKEY_BLOCKED","message":"Blocked by Flutter Pilot Monkey"}',
      },
      // A scenario makes the injector fail instead of warn when any Dio instance is not covered.
      scenario: { id: 'pilot-live-guard', initial: 'on', when: 'on' },
    },
  ];
}

export function wireRequestAllowed(policy: NetworkLimits, method: string, address: string) {
  const verb = method.toUpperCase();
  // dart:io reports a proxy tunnel as CONNECT; the request inside it is listed separately.
  if ([...readMethods, 'CONNECT'].includes(verb)) return true;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  return (
    policy.allowedHosts.includes(url.hostname.toLowerCase()) &&
    (policy.allowedWrites ?? []).some(
      (write) =>
        (write.method === '*' || write.method === verb) &&
        new RegExp(globRegex(write.path)).test(url.pathname),
    )
  );
}

const words = (value: string) =>
  value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_.\-/:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Drop only the controls the host listed, matched by text, Key or testId. */
export function restrictObservation(observation: Observation, denyActions: string[] = []) {
  const denied = denyActions.map((value) => words(value).toLowerCase());
  const elements = observation.elements.filter((element: Element) => {
    const names = [element.label, element.key, element.testId]
      .filter((value) => value !== undefined)
      .map((value) => words(String(value)).toLowerCase());
    return !names.some((name) => denied.some((value) => name.includes(value)));
  });
  return {
    observation: { ...observation, elements },
    excluded: observation.elements.length - elements.length,
  };
}
