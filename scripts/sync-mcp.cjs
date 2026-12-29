const { mkdir, lstat, chmod, readFile, writeFile, rename, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { homedir } = require('node:os');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
function bridgeRoot() {
  return process.env.FLUTTER_PILOT_MCP_ROOT ?? join(homedir(), '.flutter-pilot', 'mcp');
}
async function syncBridge(extension, version, root = bridgeRoot()) {
  const source = await readFile(join(extension, 'dist', 'mcp-bridge.cjs'));
  const release = (bytes) => /^\/\/ flutter-pilot (\d+\.\d+\.\d+)\n/.exec(bytes.toString('utf8', 0, 96))?.[1];
  if (release(source) !== version) throw new Error('MCP 构建与插件版本不一致，请重新安装插件');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const info = await lstat(root);
  if (!info.isDirectory() || (process.getuid && info.uid !== process.getuid()))
    throw new Error('MCP 私有目录无效');
  await chmod(root, 0o700);
  const target = join(root, 'bridge.cjs'),
    temp = join(root, randomUUID() + '.tmp'),
    lock = join(root, '.sync-lock');
  for (let i = 0; ; i++) {
    try {
      await mkdir(lock, { mode: 0o700 });
      break;
    } catch (e) {
      if (e.code !== 'EEXIST' || i >= 60) throw e;
      await delay(50);
    }
  }
  try {
    const current = await lstat(target).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
    if (current) {
      if (!current.isFile() || current.nlink !== 1) throw new Error('MCP 桥接必须为独立普通文件');
      const old = await readFile(target);
      if (old.equals(source)) {
        await chmod(target, 0o600);
        return;
      }
      const installed = release(old);
      if (installed && installed.localeCompare(version, 'en', { numeric: true }) > 0)
        throw new Error(`已有新版 MCP ${installed}，请更新插件 ${version} 并重载窗口`);
    }
    await writeFile(temp, source, { flag: 'wx', mode: 0o600 });
    await rename(temp, target);
    if (!(await readFile(target)).equals(source)) throw new Error('MCP 桥接校验失败');
  } finally {
    await rm(temp, { force: true }).finally(() => rm(lock, { recursive: true, force: true }));
  }
}
module.exports = { syncBridge, bridgeRoot };
