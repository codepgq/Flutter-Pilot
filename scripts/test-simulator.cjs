const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const name = 'Flutter Pilot Test';
const simulatorId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

// Include powered-off devices across all iOS runtimes. Flutter only lists booted simulators.
function checkSimulator(device, inventory) {
  const matches = Object.entries(inventory.devices)
    .filter(([runtime]) => runtime.startsWith('com.apple.CoreSimulator.SimRuntime.iOS-'))
    .flatMap(([, rows]) => rows.filter((row) => row.name === name));
  if (matches.length !== 1)
    throw new Error(
      `需要唯一的「${name}」iOS 模拟器，找到 ${matches.length} 台。请检查已有设备，不要为不同用例创建或克隆模拟器。`,
    );
  const target = matches[0];
  if (!simulatorId.test(device) || target.udid.toLowerCase() !== device.toLowerCase())
    throw new Error(`仅允许使用「${name}」，请指定完整 UDID ${target.udid}。`);
  if (!target.isAvailable || target.state !== 'Booted')
    throw new Error(`请先确认「${name}」可用并启动这台模拟器。`);
}
async function requireTestSimulator(device, signal) {
  const { stdout } = await promisify(execFile)('xcrun', ['simctl', 'list', 'devices', '--json'], {
    signal,
    timeout: 15000,
    maxBuffer: 4 * 1024 * 1024,
  });
  checkSimulator(device, JSON.parse(stdout));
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
module.exports = { checkSimulator, requireTestSimulator, checkFlutterTestDevice, simulatorId };
