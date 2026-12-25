import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export async function verifySoakDirectory(directory) {
  const state = JSON.parse(await readFile(join(directory, 'monkey.json'), 'utf8'));
  assert.equal(state.status, 'completed');
  assert.equal(state.cleanup, 'confirmed');
  assert.equal(state.issues, 0, 'Clean soak fixture should not generate issues');
  assert.ok(state.steps >= 10000);
  assert.ok(Number.isSafeInteger(state.elapsedMs) && state.elapsedMs > 0);
  assert.ok((state.timeline?.length ?? 0) <= 100);
  assert.ok((state.trends?.length ?? 0) <= 180);
  const trace = join(directory, 'trace.jsonl');
  const lines = createInterface({ input: createReadStream(trace), crlfDelay: Infinity });
  let dispatched,
    count = 0,
    executed = 0;
  for await (const line of lines) {
    const row = JSON.parse(line);
    assert.doesNotMatch(line, /"(?:ref|text|password|authorization|cookie)"\s*:/i);
    assert.equal(row.step, count + 1);
    assert.ok(row.before && row.action.identity && row.action.tool);
    if (!dispatched) {
      assert.equal(row.status, 'dispatched');
      dispatched = row;
    } else {
      assert.deepEqual(row.action, dispatched.action);
      assert.equal(row.at, dispatched.at);
      assert.ok(row.status === 'executed' || row.status === 'skipped');
      if (row.status === 'executed') {
        assert.ok(row.after && Number.isSafeInteger(row.durationMs));
        executed++;
      }
      dispatched = undefined;
      count++;
    }
  }
  assert.equal(dispatched, undefined);
  assert.equal(count, state.steps);
  assert.ok(executed >= 10000);
  const graph = JSON.parse(await readFile(join(directory, 'graph.json'), 'utf8'));
  assert.equal(graph.nodes.length, state.states);
  assert.equal(graph.edges.length, state.edges);
  assert.ok(state.states > 0 && state.edges > 0);
  assert.match(await readFile(join(directory, 'report.html'), 'utf8'), /Flutter Pilot · Monkey 探索/);
  const bytes = (await stat(trace)).size;
  return {
    runId: state.runId,
    runtime: state.runtime,
    elapsedMs: state.elapsedMs,
    steps: state.steps,
    executed,
    traceBytes: bytes,
    finalTimelineLength: state.timeline?.length ?? 0,
    trendSamples: state.trends?.length ?? 0,
    states: graph.nodes.length,
    edges: graph.edges.length,
    cleanup: state.cleanup,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) throw new Error('Pass the directory of a completed clean Monkey soak.');
  console.log(JSON.stringify(await verifySoakDirectory(dir), null, 2));
}
