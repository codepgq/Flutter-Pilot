import { expect, it } from 'vitest';
import { checkSimulator } from '../scripts/test-simulator.cjs';
const udid = 'AAAAAAAA-1234-1234-1234-123456789ABC';
const dedicated = { name: 'Flutter Pilot Test', udid, state: 'Booted', isAvailable: true };
const personal = { ...dedicated, name: 'iPhone 17 Pro', udid: 'BBBBBBBB-1234-1234-1234-123456789ABC' };
function inventory(...others: (typeof dedicated)[]) {
  return { devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-26-5': [personal, ...others] } };
}
it('reuses the same exact simulator across batches alongside a booted personal device', () => {
  for (const device of [udid, udid.toLowerCase()])
    expect(() => checkSimulator(device, inventory(dedicated))).not.toThrow();
});
it.each([personal.udid, 'booted', udid.slice(0, 8)])('rejects a different device or selector %s', (id) =>
  expect(() => checkSimulator(id, inventory(dedicated))).toThrow('完整 UDID'),
);
it('counts shut down duplicates across runtimes', () => {
  const list = inventory(dedicated);
  expect(() =>
    checkSimulator(udid, {
      devices: {
        ...list.devices,
        'com.apple.CoreSimulator.SimRuntime.iOS-27-0': [
          { ...dedicated, udid: personal.udid, state: 'Shutdown' },
        ],
      },
    }),
  ).toThrow('2 台');
});
it('does not provision a missing simulator or fall back to another device', () => {
  expect(() => checkSimulator(udid, inventory())).toThrow('0 台');
  for (const row of [
    { ...dedicated, state: 'Shutdown' },
    { ...dedicated, isAvailable: false },
  ])
    expect(() => checkSimulator(udid, inventory(row))).toThrow('可用并启动');
});
