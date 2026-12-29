import { randomUUID } from 'node:crypto';
import { rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SceneFiles, hash, json, readText, safePath } from '../../scene-files';
import { TestError } from '../model';
import { directoryMode } from '../store';
import { monkeySettingsFile, monkeySettingsSchema, type MonkeySettingsEditor } from './settings';

const label = '.flutter-pilot/' + monkeySettingsFile;
const limit = 4 * 1024 * 1024;

function invalid(file: string, reason: string) {
  return new TestError('INVALID_MONKEY_SETTINGS', `${file}：${reason}`);
}

function readJson(text: string, file: string) {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw invalid(file, 'JSON 格式无效。');
  }
}

function validate(value: unknown, file: string) {
  const parsed = monkeySettingsSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw invalid(file, [issue.path.join('.'), issue.message].filter(Boolean).join(' · '));
  }
  return parsed.data;
}

export async function readMonkeySettings(directory: string) {
  const raw = await readText(directory, monkeySettingsFile, limit);
  return raw === undefined ? undefined : validate(readJson(raw, label), label);
}

async function source(directory: string) {
  const raw = await readText(directory, monkeySettingsFile, limit);
  if (raw !== undefined) return { revision: hash(raw), file: label, raw, hasFile: true };
  const index = directoryMode(directory);
  const path = index ? 'tests/index.json' : 'suites.json';
  const legacy = await readText(directory, path, limit);
  const file = '.flutter-pilot/' + path;
  const document = legacy === undefined ? undefined : readJson(legacy, file);
  const launch = index ? document?.launch : document;
  const fields = (launch && typeof launch === 'object' ? launch : {}) as Record<string, unknown>;
  const onlyMonkey = json({
    monkeyDefaults: fields.monkeyDefaults,
    monkeyProfiles: fields.monkeyProfiles,
    monkeyLive: fields.monkeyLive,
  });
  return { revision: hash(file + onlyMonkey), file, raw: onlyMonkey, hasFile: false };
}

export async function readMonkeySettingsEditor(directory: string): Promise<MonkeySettingsEditor> {
  let saved;
  try {
    saved = await source(directory);
  } catch (error) {
    return { error: (error as Error).message };
  }
  const { file, raw, ...editor } = saved;
  try {
    const settings = readJson(raw, file);
    validate(settings, file);
    return { ...editor, settings };
  } catch (error) {
    return { ...editor, error: (error as Error).message };
  }
}

export async function saveMonkeySettings(directory: string, settings: unknown, revision: string) {
  validate(settings, label);
  const content = json(settings);
  if (Buffer.byteLength(content) > limit) throw invalid(label, '配置超过 4 MiB。');
  return new SceneFiles(directory).locked(async () => {
    const file = await safePath(directory, monkeySettingsFile);
    const temporary = join(directory, `.${monkeySettingsFile}-${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, content, { flag: 'wx', mode: 0o600 });
      if ((await source(directory)).revision !== revision)
        throw new TestError('EDIT_CONFLICT', `${label} 或旧配置已修改，请重新读取。`);
      await rename(temporary, file);
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
    return { settings: readJson(content, label), revision: hash(content), hasFile: true, saved: true };
  });
}
