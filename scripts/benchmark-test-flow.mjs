import { realpathSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createRequire } from 'node:module';
const { createFlowIndex } = createRequire(import.meta.url)('../dist/debug-runner.cjs');
const source = join(process.argv[2], '.flutter-pilot');
const samples = JSON.parse(readFileSync(join(source, 'tests.json'), 'utf8')).tests;
const spot = samples.find((t) => t.id === 'exio-pilot-spot-filled');
const action = spot.steps?.find((step) => step.action)?.action ?? spot.action;
function sample(shape, i) {
  const id = 'test' + i;
  if (shape === 'wide') {
    const row = structuredClone(spot);
    const ref = row.steps?.find((step) => step.action)?.action ?? row.action;
    ref.actionId = 'entry' + i;
    return { ...row, id, groupId: 'trade' };
  }
  if (shape === 'shared') return { ...spot, id, groupId: 'trade' };
  if (shape === 'independent') return { ...spot, id, groupId: id };
  return {
    id,
    name: id,
    groupId: 'trade',
    steps: [
      { id: 'submit', action },
      { id: 'select', since: 'submit.dispatch', selectOutcome: true, timeoutMs: 500 },
    ],
    expect: {},
    outcomes: Array.from({ length: 8 }, (_, n) => ({
      id: 'branch' + n,
      when: { id: 'ws' + n, direction: 'inbound', json: { '/status': String(n) } },
      ui: [
        {
          id: 'ui' + n,
          selector: { source: 'flutter', key: 'result' + n },
          state: 'visible',
          timeoutMs: 150,
        },
      ],
    })),
  };
}
const now = () => performance.now();
async function measure(size, shape) {
  const root = mkdtempSync(join(tmpdir(), 'pilot-flow-matrix-'));
  const directory = join(root, '.flutter-pilot/tests');
  const file = (i) => join(directory, 'cases/test' + i + '.json');
  let index;
  try {
    mkdirSync(join(directory, 'cases'), { recursive: true });
    writeFileSync(join(root, 'main.dart'), '');
    const cases = Array.from({ length: size }, (_, i) => {
      const test = sample(shape, i);
      writeFileSync(file(i), JSON.stringify(test));
      return { id: test.id, file: test.id + '.json' };
    });
    mkdirSync(join(directory, 'suites'));
    writeFileSync(
      join(directory, 'suites/trade.json'),
      JSON.stringify({ id: 'trade', betweenCases: 'hot_restart', cases: ['test0'] }),
    );
    writeFileSync(
      join(directory, 'index.json'),
      JSON.stringify({
        version: 1,
        testVersion: 3,
        cases,
        suites: [{ id: 'trade', file: 'trade.json' }],
        launch: { version: 1, entry: 'main.dart', flutterRoot: '.' },
      }),
    );
    let start = now();
    index = await createFlowIndex(root);
    const cold = now() - start;
    index.close();
    start = now();
    index = await createFlowIndex(root);
    const overview = await index.get({});
    const warm = now() - start;
    const times = [];
    for (const query of [
      { search: 'test3' },
      { group: shape === 'independent' ? 'test0' : 'trade' },
      { test: 'test0' },
    ]) {
      const runs = [];
      for (let n = 0; n < 30; n++) {
        start = now();
        await index.get(query);
        runs.push(now() - start);
      }
      times.push(runs[0], runs.sort((a, b) => a - b)[28]);
    }
    start = now();
    writeFileSync(file(0), JSON.stringify({ ...sample(shape, 0), name: 'edited' }));
    do {
      await delay(10);
      if (now() - start > 10000) throw Error('update timeout');
    } while ((await index.get({ test: 'test0' })).selected.name !== 'edited');
    console.log(
      shape,
      size,
      ...[cold, warm, ...times, now() - start].map((t) => t.toFixed(2)),
      overview.nodes.length + 1,
    );
  } finally {
    index?.close();
    const key = createHash('sha256').update(realpathSync(root)).digest('hex');
    rmSync(join(homedir(), '.flutter-pilot', 'test-index', key + '.sqlite'), { force: true });
    rmSync(root, { recursive: true, force: true });
  }
}
console.log('shape size cold warm search search95 branch branch95 detail detail95 edit nodes');
for (const size of [100, 1000, 5000, 10000])
  for (const shape of ['shared', 'wide', 'independent', 'outcomes']) await measure(size, shape);
