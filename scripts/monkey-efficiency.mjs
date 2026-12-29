import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { closeServer, listen } from './web-test-support.mjs';
import { checkFlutterTestDevice } from './test-simulator.cjs';

const runtime = process.argv.includes('--flutter') ? 'flutter' : 'web';
const baseline = process.env.PILOT_MONKEY_BASELINE ?? '705fd2d';
const seedCount = 20;
const maxSteps = 64;
const pages = {
  home: { market: 'market', assets: 'assets', 'cycle-a': 'cycle-a', noop: 'home', external: 'home' },
  market: { depth: 'depth', home: 'home', quote: 'market' },
  depth: { market: 'market', chart: 'depth' },
  assets: { home: 'home', balance: 'assets' },
  'cycle-a': { 'cycle-b': 'cycle-b' },
  'cycle-b': { 'cycle-a': 'cycle-a', home: 'home' },
};
// The fixture owns these controls and declares their semantics independently of the engine.
const navigation = new Set(
  Object.entries(pages).flatMap(([page, entries]) =>
    Object.entries(entries).flatMap(([id, target]) => (target === page ? [] : [id])),
  ),
);
const expectedPages = Object.keys(pages).length;
const root = await mkdtemp(join(tmpdir(), 'pilot-monkey-efficiency-'));
const output = resolve(
  process.env.PILOT_MONKEY_EFFICIENCY ?? 'artifacts/monkey-validation/planner-' + runtime + '.json',
);
await mkdir(resolve(output, '..'), { recursive: true });
const require = createRequire(import.meta.url);
const source = resolve('src/testing/monkey/engine.ts');
const previous = execFileSync('git', ['show', baseline + ':src/testing/monkey/engine.ts'], {
  encoding: 'utf8',
});
const bundle = (entryPoints, options = {}) =>
  build({
    entryPoints,
    outdir: root,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outExtension: { '.js': '.cjs' },
    target: 'node20',
    ...options,
  });
await bundle({
  engine: source,
  model: 'src/testing/monkey/model.ts',
  client: 'src/vm/client.ts',
  flutterUi: 'src/vm/ui.ts',
  lease: 'src/automation/lease.ts',
});
// Observation and dispatch must share the same snapshot registry.
await build({
  stdin: {
    contents: `export { monkeyWebElements } from './src/browser/elements';
export { executeWebUi } from './src/browser/ui';`,
    resolveDir: process.cwd(),
  },
  outfile: join(root, 'browser.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
});
await bundle(
  { baseline: source },
  {
    plugins: [
      {
        name: 'baseline',
        setup(build) {
          build.onLoad({ filter: /[/\\]monkey[/\\]engine\.ts$/ }, () => ({
            contents: previous,
            loader: 'ts',
            resolveDir: resolve(source, '..'),
          }));
        },
      },
    ],
  },
);

const { explore: before } = require(join(root, 'baseline.cjs'));
const { explore: after } = require(join(root, 'engine.cjs'));
const { monkeyProfile } = require(join(root, 'model.cjs'));
const config = monkeyProfile.parse({
  id: 'efficiency',
  name: 'Fixture',
  runtime,
  start: 'observe',
  limits: { maxSteps },
});
const receipt = { runtime, baseline, maxSteps, seedCount, runs: [] };
let close;
try {
  let observe, perform, reset;
  if (runtime === 'web') {
    const { monkeyWebElements, executeWebUi } = require(join(root, 'browser.cjs'));
    const server = createServer((_request, response) => {
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end(
        '<!doctype html><title>Exploration fixture</title><main></main><script>' +
          `const pages=${JSON.stringify(pages)}; let n=0; function show(page) {
          document.querySelector('main').replaceChildren(...Object.entries(pages[page]).map(([id, next]) => {
            const button=document.createElement('button'); button.dataset.testid=id;
            button.textContent=id + ' ' + n;
            button.onclick=()=>{n++; if(next!==page) history.replaceState(null,'','/'+next); show(next)};
            return button;
          }));
        } show('home');` +
          '</script>',
      );
    });
    const port = await listen(server);
    const origin = 'http://127.0.0.1:' + port;
    let browser;
    close = async () => {
      await browser?.close();
      await closeServer(server);
    };
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    const page = await context.newPage();
    reset = () => page.goto(origin + '/home', { waitUntil: 'domcontentloaded' });
    observe = async (signal) => ({
      ...(await monkeyWebElements(page, origin, signal)),
      route: new URL(page.url()).pathname,
    });
    perform = (selector, signal) => executeWebUi(page, 'tap', { selector, monkey: true }, signal);
  } else {
    const device = process.env.PILOT_E2E_DEVICE;
    assert(device, 'Set PILOT_E2E_DEVICE to the dedicated Flutter fixture device.');
    await checkFlutterTestDevice('flutter', process.cwd(), device);
    const { DeviceLease } = require(join(root, 'lease.cjs'));
    const lease = new DeviceLease(join(homedir(), '.flutter-pilot', 'automation', 'leases'));
    await lease.acquire(device);
    let app, ui, vm;
    close = async () => {
      await ui?.dispose();
      vm?.disconnect();
      if (app && app.exitCode === null) {
        const exit = new Promise((resolve) => app.once('exit', resolve));
        app.kill('SIGTERM');
        await Promise.race([exit, delay(5000)]);
      }
      await lease.release();
    };
    const project = join(root, 'fixture');
    execFileSync(
      'flutter',
      [
        'create',
        '--platforms=' + (device.startsWith('emulator-') ? 'android' : 'ios'),
        '--project-name=pilot_planner_fixture',
        project,
      ],
      { stdio: 'ignore', timeout: 180000 },
    );
    const source = `import 'dart:convert';
import 'package:flutter/material.dart';
void main() => runApp(MaterialApp(initialRoute: '/home', onGenerateRoute: (settings) {
  final page = settings.name == '/' ? 'home' : settings.name!.substring(1);
  return PageRouteBuilder<void>(settings: RouteSettings(name: '/$page'),
    transitionDuration: Duration.zero, reverseTransitionDuration: Duration.zero,
    pageBuilder: (_, _, _) => Fixture(page: page));
}, onGenerateInitialRoutes: (name) => [PageRouteBuilder<void>(
  settings: const RouteSettings(name: '/home'), pageBuilder: (_, _, _) => const Fixture(page: 'home'))]));
final pages = jsonDecode(r'''${JSON.stringify(pages)}''') as Map<String, dynamic>;
class Fixture extends StatefulWidget {
  const Fixture({super.key, required this.page});
  final String page;
  @override State<Fixture> createState() => FixtureState();
}
class FixtureState extends State<Fixture> {
  int count = 0;
  @override Widget build(BuildContext context) => Scaffold(body: SafeArea(child: Column(children: [
    for (final entry in (pages[widget.page] as Map<String, dynamic>).entries)
      TextButton(key: ValueKey<String>(entry.key), onPressed: () {
        if (entry.value == widget.page) {
          setState(() => count++);
        } else {
          Navigator.of(context).pushReplacementNamed('/${'${entry.value}'}');
        }
      }, child: Text('${'${entry.key}'} ${'$count'}')),
    TextButton(key: const ValueKey<String>('fixture.reset'), onPressed: () {
      Navigator.of(context).pushReplacementNamed('/home');
    }, child: const Text('Reset fixture')),
  ])));
}`;
    await writeFile(join(project, 'lib', 'main.dart'), source);
    let uri,
      started = false,
      buffer = '';
    app = spawn('flutter', ['run', '--machine', '--no-pub', '-d', device], {
      cwd: project,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    app.stdout.on('data', (chunk) => {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('[{')) continue;
        try {
          for (const event of JSON.parse(line.trim())) {
            if (event.event === 'app.debugPort') uri = event.params.wsUri;
            if (event.event === 'app.started') started = true;
          }
        } catch {}
      }
    });
    for (let i = 0; !(uri && started); i++) {
      assert(app.exitCode === null && i < 720, 'Flutter efficiency fixture did not start.');
      await delay(250);
    }
    const { VmServiceClient } = require(join(root, 'client.cjs'));
    const { VmUiController } = require(join(root, 'flutterUi.cjs'));
    vm = new VmServiceClient();
    ui = new VmUiController(vm, { templatePath: resolve('resources/vm/ui.dart.txt') });
    await vm.connect(uri);
    await vm.call('streamListen', { streamId: 'Extension' });
    reset = async () =>
      assert.equal(
        (await ui.execute('tap', { selector: { source: 'flutter', key: 'fixture.reset' } })).ok,
        true,
      );
    observe = async (signal) => {
      const observation = await ui.execute(
        'get_interactive_elements',
        { monkey: true, maxNodes: 300 },
        signal,
      );
      assert.equal(observation.ok, true, observation.code);
      return { ...observation, elements: observation.elements.filter(({ key }) => key !== 'fixture.reset') };
    };
    perform = (selector, signal) => ui.execute('tap', { selector }, signal);
  }

  for (let seed = 1; seed <= seedCount; seed++) {
    for (const [name, explore, mode] of [
      ['before', before, 'random'],
      ['random', after, 'random'],
      ['planned', after, 'planned'],
    ]) {
      await reset();
      const rows = [];
      let metrics;
      const adapter = {
        capabilities: new Set(['tap']),
        observe: async (signal) => {
          const screen = await observe(signal);
          screen.elements = screen.elements.map((item) => ({
            ...item,
            navigation: navigation.has(item.key ?? item.testId),
          }));
          return screen;
        },
        perform: (_action, selector, _input, signal) => perform(selector, signal),
        diagnostics: () => [],
      };
      const deferTargets = runtime === 'web' ? { testIds: ['external'] } : { widgetKeys: ['external'] };
      let failure;
      try {
        await explore(
          adapter,
          { ...config, mode, deferTargets },
          seed,
          {
            control: async () => 'run',
            trace: async (row) => {
              if (row.status !== 'dispatched') rows.push(structuredClone(row));
            },
            checkpoint: async (graph, _issues, steps, _recoveries, _paused, _omitted, progress) => {
              metrics = {
                steps,
                pages: new Set([...graph.nodes.values()].map((node) => node.page)).size,
                covered: [...graph.nodes.values()].reduce(
                  (sum, node) => sum + Object.keys(node.executed).length,
                  0,
                ),
                discovered: [...graph.nodes.values()].reduce(
                  (sum, node) => sum + Object.keys(node.discovered).length,
                  0,
                ),
                rawRepeated: progress.repeated,
                lowYield: progress.explorationPlan?.repetitions.lowYield,
                necessaryNavigation: progress.explorationPlan?.repetitions.navigation,
                escaped: progress.explorationPlan?.escape.successes,
                end: progress.explorationPlan?.end,
              };
            },
          },
          AbortSignal.timeout(90000),
        );
      } catch (error) {
        if (!['NO_REACHABLE_FRONTIER', 'LOOP_ESCAPE_EXHAUSTED'].includes(error.code)) throw error;
        failure = error.code;
      }
      assert(metrics.steps <= maxSteps);
      const inputId = ({ action }) => action.stable?.testId ?? action.stable?.key;
      const external = rows.filter((row) => inputId(row) === 'external');
      const seen = new Set();
      const repeated = new Set();
      const necessary = new Set();
      const travel = [];
      for (const row of rows) {
        const id = inputId(row);
        const signature = JSON.stringify([row.before, id ?? row.action.identity, row.after]);
        if (row.status !== 'executed') continue;
        if (!seen.has(signature)) {
          seen.add(signature);
          for (const leg of travel) necessary.add(leg.step);
          travel.length = 0;
        } else {
          repeated.add(row.step);
          if (navigation.has(id) && row.before !== row.after) {
            const loop = travel.findIndex(({ before }) => before === row.after);
            if (loop !== -1) travel.splice(loop);
            else travel.push(row);
          }
        }
      }
      const comparableLowYield = [...repeated].filter((step) => !necessary.has(step)).length;
      const result = {
        seed,
        name,
        ...metrics,
        comparableLowYield,
        failure,
        external: external.map(({ step }) => step),
        trace: rows.map((row) => ({
          step: row.step,
          state: row.before,
          target: inputId(row),
          next: row.after,
          status: row.status,
          code: row.code,
        })),
      };
      receipt.runs.push(result);
      await writeFile(output, JSON.stringify(receipt, null, 2) + '\n');
      if (name === 'planned') {
        const detail = JSON.stringify({ ...result, trace: undefined });
        assert.equal(failure, undefined, detail);
        assert.equal(metrics.pages, expectedPages, detail);
        assert(metrics.covered / metrics.discovered >= 0.9, detail);
        assert(metrics.lowYield / metrics.steps <= 0.1, detail);
        assert(external.length <= 1 && (!external.length || external[0].step === rows.at(-1).step), detail);
      }
    }
    console.log(runtime, 'seeds completed', seed, '/', seedCount);
  }
  const aggregate = (name, field) =>
    receipt.runs.filter((row) => row.name === name).reduce((sum, row) => sum + row[field], 0);
  const oldRate = aggregate('before', 'comparableLowYield') / aggregate('before', 'steps');
  const newRate = aggregate('random', 'comparableLowYield') / aggregate('random', 'steps');
  receipt.comparison = { oldRate, newRate };
  await writeFile(output, JSON.stringify(receipt, null, 2) + '\n');
  assert(oldRate - newRate >= 0.1, JSON.stringify({ oldRate, newRate }));
  console.log('Monkey coverage comparison passed', output, { oldRate, newRate });
} finally {
  await close?.();
  await rm(root, { recursive: true, force: true });
}
