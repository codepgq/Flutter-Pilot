import { randomUUID } from 'node:crypto';
import { rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hash, json, readText, safePath, SceneFiles } from '../../scene-files';
import { TestError } from '../model';
import { combineMonkeyIgnoreTargets, monkeyIgnoreTargets, type MonkeyIgnoreTargets } from './model';

export const monkeyIgnoreFile = 'monkey-ignore.json';
const label = '.flutter-pilot/' + monkeyIgnoreFile;
const limit = 1024 * 1024;
const empty = { widgetKeys: [], testIds: [] };

function parseIgnoreFile(text: string) {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new TestError('INVALID_MONKEY_IGNORE_TARGETS', `${label} 不是有效 JSON。`);
  }
  const parsed = monkeyIgnoreTargets.safeParse(value);
  if (!parsed.success) {
    const field = parsed.error.issues[0].path.join('.');
    throw new TestError(
      'INVALID_MONKEY_IGNORE_TARGETS',
      `${label}${field ? ' 的 ' + field : ''} 格式无效。widgetKeys 接受字符串或整数，testIds 接受字符串。`,
    );
  }
  return parsed.data;
}

export async function readMonkeyIgnoreTargets(directory: string) {
  try {
    const text = await readText(directory, monkeyIgnoreFile, limit);
    return text === undefined ? undefined : parseIgnoreFile(text);
  } catch (error) {
    if (error instanceof TestError) throw error;
    throw new TestError('INVALID_MONKEY_IGNORE_TARGETS', `无法读取 ${label}：${(error as Error).message}`);
  }
}

export interface MonkeyIgnoreEditorState {
  targets?: MonkeyIgnoreTargets;
  revision?: string | null;
  error?: string;
  saved?: boolean;
}

export async function readMonkeyIgnoreEditor(directory: string): Promise<MonkeyIgnoreEditorState> {
  let text: string | undefined;
  try {
    text = await readText(directory, monkeyIgnoreFile, limit);
  } catch (error) {
    return { error: (error as Error).message };
  }
  if (text === undefined) return { targets: empty, revision: null };
  const revision = hash(text);
  try {
    return { targets: parseIgnoreFile(text), revision };
  } catch (error) {
    return { revision, error: (error as Error).message };
  }
}

export async function saveMonkeyIgnoreFile(directory: string, text: string, revision: string | null) {
  if (Buffer.byteLength(text) > limit)
    throw new TestError('INVALID_MONKEY_IGNORE_TARGETS', `${label} 超过 1 MiB。`);
  const targets = combineMonkeyIgnoreTargets(parseIgnoreFile(text)) ?? empty;
  const content = json(targets);
  if (Buffer.byteLength(content) > limit)
    throw new TestError('INVALID_MONKEY_IGNORE_TARGETS', `${label} 格式化后超过 1 MiB。`);
  return new SceneFiles(directory).locked(async () => {
    const file = await safePath(directory, monkeyIgnoreFile);
    const temporary = join(directory, `.${monkeyIgnoreFile}-${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, content, { flag: 'wx', mode: 0o600 });
      const current = await readText(directory, monkeyIgnoreFile, limit);
      if ((current === undefined ? null : hash(current)) !== revision)
        throw new TestError('EDIT_CONFLICT', `${label} 已在别处修改。请重新读取后再保存。`);
      await rename(temporary, file);
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
    return { targets, revision: hash(content), saved: true } satisfies MonkeyIgnoreEditorState;
  });
}
