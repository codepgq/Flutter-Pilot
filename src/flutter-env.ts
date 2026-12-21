/** Flutter 启动时会调用 git。宿主若注入了不完整的 GIT_CONFIG_*，git 会直接退出，设备枚举也会失败。 */
export function flutterProcessEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!incompleteGitConfig(env)) return env;
  const next = { ...env };
  for (const key of Object.keys(next)) {
    if (
      key === 'GIT_CONFIG_COUNT' ||
      key.startsWith('GIT_CONFIG_KEY_') ||
      key.startsWith('GIT_CONFIG_VALUE_')
    )
      delete next[key];
  }
  return next;
}

export function commandFailureDetail(error: unknown) {
  if (!error || typeof error !== 'object') return '';
  const stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : '';
  const stdout = 'stdout' in error && typeof error.stdout === 'string' ? error.stdout : '';
  const message = error instanceof Error ? error.message : '';
  return (stderr || stdout || message).replace(/\s+/g, ' ').trim().slice(0, 240);
}

function incompleteGitConfig(env: NodeJS.ProcessEnv) {
  const countRaw = env.GIT_CONFIG_COUNT;
  if (countRaw === undefined) return false;
  if (!/^\d+$/.test(countRaw)) return true;
  const count = Number(countRaw);
  for (let index = 0; index < count; index++) {
    if (env[`GIT_CONFIG_KEY_${index}`] === undefined || env[`GIT_CONFIG_VALUE_${index}`] === undefined)
      return true;
  }
  return false;
}
