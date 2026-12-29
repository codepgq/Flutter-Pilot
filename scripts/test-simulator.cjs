const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const name = 'Flutter Pilot Test';
const simulatorId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

// Include powered-off devices across all iOS runtimes. Flutter only lists booted simulators.
function selectSimulator(inventory, device) {
  const matches = Object.entries(inventory.devices)
    .filter(([runtime]) => runtime.startsWith('com.apple.CoreSimulator.SimRuntime.iOS-'))
    .flatMap(([, rows]) => rows.filter((row) => row.name === name));
  if (matches.length !== 1)
    throw new Error(
      `需要唯一的「${name}」iOS 模拟器，找到 ${matches.length} 台。请检查已有设备，不要为不同用例创建或克隆模拟器。`,
    );
  const target = matches[0];
  if (
    !simulatorId.test(target.udid) ||
    (device !== undefined && target.udid.toLowerCase() !== device.toLowerCase())
  )
    throw new Error(`仅允许使用「${name}」，请指定完整 UDID ${target.udid}。`);
  return target;
}
function checkSimulator(device, inventory) {
  const target = selectSimulator(inventory, device);
  if (!device || !target.isAvailable || target.state !== 'Booted')
    throw new Error(`请先确认「${name}」可用并启动这台模拟器。`);
}
async function listSimulators(signal) {
  const { stdout } = await promisify(execFile)('xcrun', ['simctl', 'list', 'devices', '--json'], {
    signal,
    timeout: 15000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}
async function requireTestSimulator(device, signal) {
  checkSimulator(device, await listSimulators(signal));
}
async function inspectTestSimulator(device, signal) {
  const target = selectSimulator(await listSimulators(signal), device);
  if (!target.isAvailable || !['Booted', 'Shutdown', 'Booting'].includes(target.state))
    throw new Error(`请检查「${name}」模拟器状态。`);
  return { deviceId: target.udid, booted: target.state === 'Booted' };
}
async function findBootedTestSimulator(signal) {
  const inventory = await listSimulators(signal);
  const target = selectSimulator(inventory);
  checkSimulator(target.udid, inventory);
  return target.udid;
}
// Only an explicit one-click run may boot the already dedicated simulator.
async function prepareTestSimulator(device, signal) {
  const target = selectSimulator(await listSimulators(signal), device);
  if (!target.isAvailable || !['Shutdown', 'Booted', 'Booting'].includes(target.state))
    throw new Error(`请检查「${name}」模拟器状态。`);
  if (target.state !== 'Booted')
    await promisify(execFile)('xcrun', ['simctl', 'bootstatus', target.udid, '-b'], {
      signal,
      timeout: 120000,
    });
  await requireTestSimulator(target.udid, signal);
  return target.udid;
}
// Flutter accepts names and prefixes for -d. Resolve only exact IDs before invoking a test command.
async function checkFlutterTestDevice(flutter, cwd, device, signal) {
  const { stdout } = await promisify(execFile)(flutter, ['devices', '--machine', '--device-timeout=6'], {
    cwd,
    signal,
    timeout: 30000,
    maxBuffer: 1024 * 1024,
  });
  const targets = JSON.parse(stdout).filter((row) => row.id?.toLowerCase() === device.toLowerCase());
  if (targets.length !== 1 || !targets[0].targetPlatform) throw new Error('请指定已连接测试设备的完整 ID。');
  if (targets[0].targetPlatform === 'ios' && targets[0].emulator !== false)
    await requireTestSimulator(device, signal);
}
module.exports = {
  prepareTestSimulator,
  checkSimulator,
  requireTestSimulator,
  inspectTestSimulator,
  findBootedTestSimulator,
  checkFlutterTestDevice,
  simulatorId,
};
