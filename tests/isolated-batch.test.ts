import { expect, it } from 'vitest';
import { runBoundedBatch, runIsolatedBatch } from '../src/testing/isolated-batch';

it('isolates repeated cases and publishes business results only after release', async () => {
  const events: string[] = [];
  let count = 0;
  await runIsolatedBatch(
    ['a', 'a'],
    {
      async open(item) {
        events.push(item);
        return ++count;
      },
      async execute(id) {
        return id === 2;
      },
      async close(id) {
        events.push('close' + id);
      },
    },
    new AbortController().signal,
    async (passed, index) => {
      events.push(index + '=' + passed);
    },
  );
  expect(events).toEqual(['a', 'close1', '0=false', 'a', 'close2', '1=true']);
});

it('cleans up a resource acquired after cancellation without dispatching input', async () => {
  const controller = new AbortController();
  const events: string[] = [];
  await expect(
    runIsolatedBatch(
      [1, 2],
      {
        async open() {
          controller.abort(new Error('cancelled'));
          return 1;
        },
        async execute() {
          events.push('input');
        },
        async close() {
          events.push('closed');
        },
      },
      controller.signal,
      async () => {
        events.push('published');
      },
    ),
  ).rejects.toThrow('cancelled');
  expect(events).toEqual(['closed']);
});

it.each([true, false])('halts on cleanup failure and retains concurrent failure=%s', async (fails) => {
  const opened: number[] = [];
  const cleanup = new Error('cleanup');
  const execution = new Error('execution');
  const batch = runIsolatedBatch(
    [1, 2],
    {
      async open(item) {
        opened.push(item);
        return item;
      },
      async execute() {
        if (fails) throw execution;
        return true;
      },
      async close() {
        throw cleanup;
      },
    },
    new AbortController().signal,
    async () => {
      throw new Error('premature publication');
    },
  );
  if (fails) await expect(batch).rejects.toMatchObject({ errors: [execution, cleanup] });
  else await expect(batch).rejects.toBe(cleanup);
  expect(opened).toEqual([1]);
});

it('drains a concurrent sibling after cleanup failure without opening a third context', async () => {
  const opened: number[] = [],
    closed: number[] = [],
    published: number[] = [];
  await expect(
    runBoundedBatch(
      [1, 2, 3],
      {
        async open(item) {
          opened.push(item);
          return item;
        },
        async execute(item, _, signal) {
          if (item === 2)
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            );
          return item;
        },
        async close(item) {
          closed.push(item);
          if (item === 1) throw new Error('close failed');
        },
      },
      new AbortController().signal,
      async (result) => {
        published.push(result);
      },
      2,
    ),
  ).rejects.toThrow('close failed');
  expect(opened).toEqual([1, 2]);
  expect(closed).toEqual([1, 2]);
  expect(published).toEqual([]);
});
