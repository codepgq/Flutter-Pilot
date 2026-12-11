import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadFlutterE2eConfig } from './flutter-e2e-config.mjs';
import { createFlutterRunners, redactSecrets } from './test-dashboard.mjs';

const defaultReports = fileURLToPath(new URL('../artifacts/test-dashboard', import.meta.url));
const usage = `用法：
  npm run e2e-session -- list --config FILE
  npm run e2e-session -- run --config FILE --suite ID
  npm run e2e-session -- report BATCH_ID
可选：--reports DIR；--config 也可通过 PILOT_E2E_CONFIG 设置。
run 在前台持有一次会话，按 Ctrl-C 停止，并等清理和报告保存完成。`;

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string' },
      suite: { type: 'string' },
      reports: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  const [command, id] = positionals;
  if (!command || values.help) return console.log(usage);
  const reportDir = resolve(values.reports ?? defaultReports);
  if (command === 'report' && positionals.length === 2) {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new Error('无效的批次 ID。');
    const path = join(reportDir, `${id}.json`);
    const run = JSON.parse(await readFile(path, 'utf8'));
    console.log(
      JSON.stringify(
        {
          id,
          status: run.status,
          summary: run.summary,
          failure: run.failure,
          html: join(reportDir, `${id}.html`),
          json: path,
        },
        null,
        2,
      ),
    );
    return;
  }
  if (positionals.length !== 1 || !['run', 'list'].includes(command)) throw new Error(usage);
  const configPath = values.config ?? process.env.PILOT_E2E_CONFIG;
  if (!configPath) throw new Error('请通过 --config 或 PILOT_E2E_CONFIG 提供套件配置。');
  const config = await loadFlutterE2eConfig(configPath, {
    flutterBin: process.env.PILOT_DASHBOARD_FLUTTER_BIN,
    device: process.env.PILOT_DASHBOARD_FLUTTER_DEVICE,
  });
  if (command === 'list') {
    for (const suite of config.suites)
      console.log(`${suite.id}\t${suite.mode}\t${suite.file}\t${suite.label}`);
    return;
  }
  const suite =
    config.suites.find(({ id }) => id === values.suite) ??
    (!values.suite && config.suites.length === 1 ? config.suites[0] : undefined);
  if (!suite) throw new Error('请通过 --suite 指定清单中的一个套件 ID。');
  const [runner] = await createFlutterRunners({ ...config, suites: [suite] }, { reportDir });
  const batchId = runner.start();
  console.log(`已启动：${suite.label} · ${batchId}`);
  const stop = () => runner.stop(batchId);
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const printed = new Map();
  const phaseLabels = {
    building: '正在构建',
    'waiting-dds': '等待 Flutter 调试服务',
    resuming: '等待 Flutter 测试扩展',
    'waiting-handshake': '等待首条用例接入 Pilot',
    ready: 'Pilot 已接入',
    testing: '正在执行',
    stopping: '正在停止',
  };
  const caseLabels = {
    running: '运行中',
    passed: '通过',
    failed: '断言失败',
    error: '环境错误',
    uncertain: '未确认',
    skipped: '未执行',
  };
  const progress = () => {
    const run = runner.getActive() ?? runner.getLast();
    if (!run) return;
    const update = (key, value) => {
      if (value && printed.get(key) !== value) {
        printed.set(key, value);
        console.error(redactSecrets(value));
      }
    };
    update(
      'phase',
      run.status === 'running' &&
        phaseLabels[run.phase === 'building' ? (run.pilot?.startup ?? run.phase) : run.phase],
    );
    run.cases.forEach((item, index) => {
      if (caseLabels[item.status])
        update(index, `${caseLabels[item.status]} · ${item.name}${item.failure ? ` · ${item.failure}` : ''}`);
    });
  };
  const timer = setInterval(progress, 700);
  try {
    await runner.wait();
  } finally {
    clearInterval(timer);
    progress();
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
  const batch = runner.getLast();
  console.log(
    JSON.stringify(
      {
        id: batchId,
        status: batch.status,
        summary: batch.summary,
        failure: redactSecrets(batch.failure ?? ''),
        reportError: batch.reportError,
        lockError: batch.lockError,
        report: batch.reportError ? undefined : join(reportDir, `${batchId}.html`),
      },
      null,
      2,
    ),
  );
  process.exitCode =
    batch.reportError || batch.lockError ? 2 : ({ passed: 0, failed: 1, cancelled: 130 }[batch.status] ?? 2);
}

main().catch((error) => {
  console.error(redactSecrets(error.message));
  process.exitCode = 2;
});
