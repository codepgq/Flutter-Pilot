import { access, constants, lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const suitePattern = /^integration_test\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+_test\.dart$/;
const text = (s, limit = 300) =>
  typeof s === 'string' && s.trim() === s && !!s && s.length <= limit && !/[\x00-\x1f]/.test(s);
const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
const check = (valid, message) => {
  if (!valid) throw new Error(message);
};
const fields = (object, allowed, section) =>
  check(
    Object.keys(object).every((key) => allowed.includes(key)),
    `${section} 包含未支持的字段；请检查配置文档。`,
  );
const inside = (root, child) => {
  const path = relative(root, child);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`));
};

async function suiteFile(cwd, file) {
  check(
    typeof file === 'string' &&
      suitePattern.test(file) &&
      !file.split('/').some((p) => p === '..' || p === '.'),
    '测试文件必须位于 integration_test/ 且以 _test.dart 结尾。',
  );
  const path = join(cwd, file);
  check(
    inside(cwd, await realpath(path)) && (await lstat(path)).isFile(),
    '测试文件必须是项目内的普通文件。',
  );
  return file;
}

async function discover(cwd) {
  const files = [];
  async function walk(folder, depth) {
    if (depth > 16) return;
    const entries = await readdir(join(cwd, folder), { withFileTypes: true });
    for (const entry of entries) {
      const name = `${folder}/${entry.name}`;
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) await walk(name, depth + 1);
      else if (entry.isFile() && suitePattern.test(name)) {
        files.push(name);
        check(files.length <= 200, '发现超过 200 个测试文件；请使用显式套件清单。');
      }
    }
  }
  const directory = await lstat(join(cwd, 'integration_test')).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (directory?.isDirectory()) await walk('integration_test', 0);
  return files.sort();
}

function pilotCase(value) {
  check(
    record(value) &&
      text(value.name) &&
      text(value.runnerName) &&
      typeof value.sceneId === 'string' &&
      idPattern.test(value.sceneId),
    'Pilot 用例须声明 name、完整 runnerName 和有效 sceneId。',
  );
  fields(value, ['name', 'runnerName', 'sceneId', 'httpRules', 'httpPath', 'wsRule'], 'Pilot 用例');
  check(
    Array.isArray(value.httpRules) &&
      value.httpRules.length >= 1 &&
      value.httpRules.length <= 16 &&
      value.httpRules.every((rule) => typeof rule === 'string' && idPattern.test(rule)) &&
      new Set(value.httpRules).size === value.httpRules.length,
    'Pilot 用例须声明 1–16 个不重复的 HTTP 规则 ID。',
  );
  check(
    value.httpPath === undefined ||
      (text(value.httpPath, 160) && /^\/api(?:\/[A-Za-z0-9_-]+)+$/.test(value.httpPath)),
    'Pilot httpPath 必须是无通配符、查询参数或跳转的 /api/ 路径。',
  );
  check(
    value.wsRule === undefined || (typeof value.wsRule === 'string' && idPattern.test(value.wsRule)),
    'Pilot wsRule 必须是一个有效的入站 WS 规则 ID。',
  );
  return {
    name: value.name,
    runnerName: value.runnerName,
    sceneId: value.sceneId,
    httpRules: value.httpRules,
    httpPath: value.httpPath,
    wsRule: value.wsRule,
  };
}

export async function loadFlutterE2eConfig(configFile, { flutterBin, device } = {}) {
  const path = resolve(configFile);
  const config = JSON.parse(await readFile(path, 'utf8'));
  check(
    record(config) && config.version === 1 && text(config.projectRoot, 4096),
    'Flutter E2E 配置需要 version: 1 和 projectRoot。',
  );
  fields(
    config,
    [
      'version',
      'projectRoot',
      'appDir',
      'flutterBin',
      'device',
      'discover',
      'noPub',
      'flavor',
      'dartDefines',
      'suites',
    ],
    'Flutter E2E 配置',
  );
  const workspace = await realpath(resolve(dirname(path), config.projectRoot));
  check(
    config.appDir === undefined || (text(config.appDir, 4096) && !isAbsolute(config.appDir)),
    'appDir 必须是项目内的相对目录。',
  );
  const cwd = await realpath(resolve(workspace, config.appDir ?? '.'));
  check(inside(workspace, cwd), 'appDir 不得离开 projectRoot。');
  await access(join(cwd, 'pubspec.yaml'), constants.R_OK);
  flutterBin ??= config.flutterBin;
  device ??= config.device;
  check(
    typeof flutterBin === 'string' && isAbsolute(flutterBin),
    '请提供 Flutter SDK 可执行文件的绝对路径。',
  );
  check(text(device, 160) && !device.startsWith('-') && device !== 'all', '请选择一个明确的 Flutter 设备。');
  await access(flutterBin, constants.X_OK);
  check(
    config.suites === undefined || (Array.isArray(config.suites) && config.suites.length <= 100),
    'suites 必须是最多 100 个套件的数组。',
  );
  check(config.discover === undefined || typeof config.discover === 'boolean', 'discover 必须是布尔值。');
  check(config.noPub === undefined || typeof config.noPub === 'boolean', 'noPub 必须是布尔值。');
  check(
    config.flavor === undefined || (typeof config.flavor === 'string' && idPattern.test(config.flavor)),
    'flavor 无效。',
  );
  check(config.dartDefines === undefined || record(config.dartDefines), 'dartDefines 必须是字符串映射。');
  const defines = Object.entries(config.dartDefines ?? {});
  check(
    defines.length <= 24 &&
      defines.every(
        ([key, value]) =>
          /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) &&
          !/^((EXIO|FLUTTER)_E2E_PILOT_)/.test(key) &&
          !/(token|passw|secret|api_?key|authorization)/i.test(key) &&
          typeof value === 'string' &&
          value.length <= 1024 &&
          !/[\x00-\x1f]/.test(value),
      ),
    'dartDefines 仅允许非敏感的普通编译参数。',
  );
  const args = [
    ...(config.noPub ? ['--no-pub'] : []),
    ...(config.flavor ? ['--flavor', config.flavor] : []),
    ...defines.map(([key, value]) => `--dart-define=${key}=${value}`),
  ];
  const suites = [];
  const ids = new Set();
  for (const item of config.suites ?? []) {
    check(
      record(item) &&
        typeof item.id === 'string' &&
        idPattern.test(item.id) &&
        !ids.has(item.id) &&
        text(item.label),
      '测试套件须声明唯一 id 和 label。',
    );
    fields(item, ['id', 'label', 'file', 'mode', 'cases'], '测试套件');
    const file = await suiteFile(cwd, item.file);
    const mode = item.mode ?? 'runner';
    check(mode === 'runner' || mode === 'pilot', '套件 mode 只支持 runner 或 pilot。');
    check(
      mode === 'runner'
        ? item.cases === undefined
        : Array.isArray(item.cases) && item.cases.length >= 2 && item.cases.length <= 100,
      'runner 套件不声明 cases；pilot 套件须声明 2–100 个有序用例。',
    );
    const cases = item.cases?.map(pilotCase) ?? [];
    check(
      ['name', 'runnerName'].every((key) => new Set(cases.map((item) => item[key])).size === cases.length),
      'Pilot 用例名称不得重复。',
    );
    ids.add(item.id);
    suites.push({ id: item.id, label: item.label, file, mode, cases });
  }
  if (config.discover ?? !suites.length) {
    const configured = new Set(suites.map(({ file }) => file));
    for (const file of await discover(cwd)) {
      if (!configured.has(file))
        suites.push({ id: file, label: file, file: await suiteFile(cwd, file), mode: 'runner', cases: [] });
    }
  }
  check(suites.length, '没有找到可运行的 Flutter E2E 套件。');
  return { workspace, cwd, flutterBin, device, args, suites };
}

// Legacy dashboard startup remains compatible while users migrate to an explicit manifest.
export function legacyFlutterSuite(cases) {
  return {
    id: 'exio-legacy',
    label: 'Flutter Integration Test · 交易实验',
    file: 'integration_test/long_lifecycle_session_test.dart',
    mode: 'pilot',
    cases: cases.map(({ name }, index) => {
      const sceneId = `long-lifecycle-runner-${index === 1 ? 'reject' : 'accept'}`;
      return {
        name,
        runnerName: `long-lifecycle trading session ${name}`,
        sceneId,
        httpRules: [`${sceneId}-http`, `${sceneId}-http-used`],
        wsRule: `${sceneId}-ws`,
      };
    }),
  };
}
