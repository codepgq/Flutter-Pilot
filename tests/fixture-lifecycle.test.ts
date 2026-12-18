import { it, expect } from 'vitest';
import { FixtureLease } from '../src/testing/fixture-lifecycle';
const signal = new AbortController().signal;
function fake() {
  let active: string | null = null;
  const calls: string[] = [];
  return {
    calls,
    lease: (id: string, fixture: string, stale = false) =>
      new FixtureLease(
        async (method, params) => {
          const op = method.split('.').pop()!;
          calls.push(op);
          if (op === 'prepare') active = params.fixture;
          if (op === 'reset') active = null;
          return {
            version: 1,
            ok: true,
            runId: stale && op === 'inspect' ? 'old' : params.runId,
            fixtures: ['guest', 'user-a', 'user-b'],
            active,
            ready: active !== null,
          };
        },
        fixture,
        id,
      ),
  };
}
it('prepares the same user twice independently with guest between runs', async () => {
  const vm = fake();
  for (const [i, f] of ['user-a', 'guest', 'user-a'].entries()) {
    const lease = vm.lease(String(i), f);
    await lease.prepare(signal);
    await lease.close(signal);
    await lease.close(signal);
  }
  expect(vm.calls).toEqual(Array(3).fill(['list', 'prepare', 'inspect', 'reset']).flat());
});
it('rejects stale evidence and cleans up without replaying prepare', async () => {
  const vm = fake();
  const lease = vm.lease('new', 'user-b', true);
  await expect(lease.prepare(signal)).rejects.toMatchObject({ code: 'FIXTURE_UNCONFIRMED' });
  await expect(lease.prepare(signal)).rejects.toMatchObject({ code: 'FIXTURE_REPLAY' });
  await lease.close(signal);
  expect(vm.calls).toEqual(['list', 'prepare', 'inspect', 'reset']);
});
