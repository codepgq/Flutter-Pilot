import { it, expect, vi } from 'vitest';
import { waitForDio } from '../src/testing/after-attach';
function fixture() {
  const state = { status: 'connected', mockEnabled: true, instances: 0 };
  return {
    state,
    rescan: vi.fn(async () => {
      state.instances = 1;
    }),
  } as unknown as Parameters<typeof waitForDio>[0];
}
it('waits for a late Dio before proceeding', async () => {
  const vm = fixture();
  await waitForDio(vm, new AbortController().signal, 2000);
  expect(vm.state.instances).toBe(1);
});
it('does not proceed on timeout, disconnection or cancellation', async () => {
  const vm = fixture();
  await expect(waitForDio(vm, new AbortController().signal, 0)).rejects.toMatchObject({
    code: 'DIO_NOT_READY',
  });
  vm.state.mockEnabled = false;
  await expect(waitForDio(vm, new AbortController().signal, 100)).rejects.toMatchObject({
    code: 'TEST_MOCK_NOT_READY',
  });
  await expect(waitForDio(vm, AbortSignal.abort(), 100)).rejects.toMatchObject({ name: 'AbortError' });
  expect(vm.rescan).not.toHaveBeenCalled();
});
