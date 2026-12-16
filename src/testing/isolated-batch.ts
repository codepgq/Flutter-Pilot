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
