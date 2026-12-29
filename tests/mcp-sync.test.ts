import { it, expect } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { syncBridge } from '../scripts/sync-mcp.cjs';
it('repairs a shared bridge, serializes writers and refuses downgrades or links', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pilot-sync-'));
  const root = join(dir, 'mcp'),
    target = join(root, 'bridge.cjs'),
    source = join(dir, 'dist', 'mcp-bridge.cjs');
  try {
    await mkdir(join(dir, 'dist'));
    const body = '// flutter-pilot 0.0.9\ncurrent';
    await writeFile(source, body);
    const sync = () => syncBridge(dir, '0.0.9', root);
    await Promise.all([sync(), sync()]);
    await writeFile(target, body + 'stale');
    await sync();
    expect(await readFile(target, 'utf8')).toBe(body);
    await writeFile(target, '// flutter-pilot 0.0.10\nnew');
    await expect(sync()).rejects.toThrow('新版');
    await rm(target);
    await symlink(source, target);
    await expect(sync()).rejects.toThrow('普通文件');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
