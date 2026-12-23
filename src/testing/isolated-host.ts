import { execFile } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { flutterProcessEnv } from '../flutter-env';
import { readText, safePath } from '../scene-files';
import { TestError } from './model';

const command = promisify(execFile);
const name = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/);
export const isolatedHostSchema = z
  .object({
    include: z.array(name).min(1).max(64),
    patches: z
      .array(
        z
          .object({
            file: name.refine((value) => value.endsWith('.patch')),
            suites: z.array(name).min(1).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(32),
  })
  .strict();

type Host = z.infer<typeof isolatedHostSchema>;

export function selectedPatches(host: Host, suites: Set<string>) {
  return host.patches
    .filter((patch) => !patch.suites || patch.suites.some((id) => suites.has(id)))
    .map((patch) => patch.file);
}

// Keep ownership with the batch even if preparation fails or is cancelled.
export async function createIsolatedHost() {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pilot-host-'));
  return { root, dispose: () => rm(root, { recursive: true, force: true, maxRetries: 3 }) };
}

export async function prepareIsolatedHost(
  destination: string,
  project: { root: string; project: string; flutterRoot: string; entry: string },
  host: Host,
  suites: Set<string>,
  flutter: string,
  signal: AbortSignal,
) {
  const { root, flutterRoot, entry } = project;
  const patches = selectedPatches(host, suites);
  if (!patches.length) throw new TestError('INVALID_SUITE', '所选套件没有适用的隔离宿主补丁。');
  const env = { ...flutterProcessEnv() };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[key];
  const options = { env, signal, timeout: 60000, maxBuffer: 16 * 1024 * 1024 };
  let stage = '读取 Git 工作树文件清单';
  try {
    signal.throwIfAborted();
    const { stdout } = await command(
      'git',
      [
        '--literal-pathspecs',
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
        '--',
        ...host.include,
      ],
      { ...options, cwd: root },
    );
    // Copy working files (including unstaged edits), never the index contents or ignored build caches.
    stage = '复制 include 中的源码（请检查文件权限和符号链接）';
    const files = [...new Set(stdout.split('\0').filter(Boolean))];
    for (let i = 0; i < files.length; i += 32) {
      signal.throwIfAborted();
      const results = await Promise.allSettled(
        files.slice(i, i + 32).map(async (path) => {
          const source = await safePath(root, path);
          const info = await lstat(source).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') throw error;
          });
          if (!info) return; // Deleted locally.
          if (!info.isFile()) throw new TestError('INVALID_SUITE', '隔离宿主只支持普通源码文件。');
          const target = join(destination, path);
          await mkdir(dirname(target), { recursive: true });
          await copyFile(source, target);
        }),
      );
      for (const result of results) if (result.status === 'rejected') throw result.reason;
    }
    if (!files.length) throw Error();
    for (const file of patches) {
      stage = '应用 .flutter-pilot/' + file + '（请检查补丁是否匹配当前源码）';
      const patch = await readText(project.project, file, 4 * 1024 * 1024);
      if (!patch || /^(?:new file |old |new )?mode 120000/m.test(patch)) throw Error();
      const path = join(destination, '.pilot.patch');
      await writeFile(path, patch, { flag: 'wx', mode: 0o600 });
      await command('git', ['apply', '--', path], { ...options, cwd: destination });
      await rm(path);
    }
    stage = '校验隔离副本中的 Flutter 工作目录和测试入口 ' + entry;
    const cwd = await safePath(destination, relative(root, flutterRoot));
    const main = await safePath(cwd, entry);
    if (!(await lstat(main)).isFile()) throw Error();
    stage = '在 Flutter 子目录执行 flutter pub get --offline（请检查 SDK 和依赖缓存）';
    await command(flutter, ['pub', 'get', '--offline'], { ...options, cwd, timeout: 120000 });
    return cwd;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof TestError) throw error;
    throw new TestError('HOST_PREPARATION_FAILED', '隔离测试宿主准备失败：' + stage + '。');
  }
}
