/** One resource per occurrence. The caller owns the shared process and report. */
export interface IsolatedCaseAdapter<Case, Resource, Result> {
  open(item: Case, signal: AbortSignal): Promise<Resource>;
  execute(resource: Resource, item: Case, signal: AbortSignal): Promise<Result>;
  close(resource: Resource): Promise<void>;
}

/** A business failure is a result. An infrastructure exception stops dispatch. */
export async function runIsolatedBatch<Case, Resource, Result>(
  cases: readonly Case[],
  adapter: IsolatedCaseAdapter<Case, Resource, Result>,
  signal: AbortSignal,
  publish: (result: Result, index: number) => Promise<void>,
): Promise<void> {
  if (!cases.length) throw new Error('An isolated batch requires at least one case.');
  const queue = [...cases];
  for (const [index, item] of queue.entries()) {
    signal.throwIfAborted();
    const resource = await adapter.open(item, signal);
    let result: Result;
    try {
      signal.throwIfAborted();
      result = await adapter.execute(resource, item, signal);
    } catch (executionError) {
      try {
        await adapter.close(resource);
      } catch (cleanupError) {
        throw new AggregateError([executionError, cleanupError], 'Execution and cleanup failed.');
      }
      throw executionError;
    }
    await adapter.close(resource);
    signal.throwIfAborted();
    await publish(result, index);
  }
}

/** Claim work in input order and drain all in-flight cleanups before returning. */
export async function runBoundedBatch<Case, Resource, Result>(
  cases: readonly Case[],
  adapter: IsolatedCaseAdapter<Case, Resource, Result>,
  signal: AbortSignal,
  publish: (result: Result, index: number) => Promise<void>,
  concurrency: number,
) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4)
    throw new RangeError('Invalid Web concurrency');
  if (concurrency === 1 || cases.length < 2) return runIsolatedBatch(cases, adapter, signal, publish);
  const queue = [...cases];
  let cursor = 0;
  const stop = new AbortController();
  const combined = AbortSignal.any([stop.signal, signal]);
  async function lane() {
    while (!combined.aborted && cursor < queue.length) {
      const index = cursor++;
      try {
        await runIsolatedBatch([queue[index]], adapter, combined, (result) => publish(result, index));
      } catch (error) {
        stop.abort(error);
        throw error;
      }
    }
  }
  await Promise.allSettled(Array.from({ length: Math.min(queue.length, concurrency) }, lane));
  combined.throwIfAborted();
}
