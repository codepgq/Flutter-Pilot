import { setTimeout as delay } from 'node:timers/promises';

export type Foreground = 'active' | 'transient' | 'background' | 'lost' | 'unknown';

export function flutterForeground(lifecycle: unknown): Foreground {
  switch (lifecycle) {
    case 'resumed':
      return 'active';
    case 'inactive':
      return 'transient';
    case 'hidden':
    case 'paused':
    case 'detached':
      return 'background';
    default:
      return 'unknown';
  }
}

export interface BoundaryAdapter {
  foreground?(signal: AbortSignal): Promise<Foreground>;
  restoreForeground?(signal: AbortSignal): Promise<boolean>;
}

/** A transient lifecycle or overlay is neither a confirmed exit nor a safe dispatch boundary. */
export async function confirmForeground(
  adapter: BoundaryAdapter,
  signal: AbortSignal,
  allowRestore: boolean,
) {
  if (!adapter.foreground) return { ready: true, external: false };
  const until = AbortSignal.any([signal, AbortSignal.timeout(1200)]);
  let background = false;
  let active = 0;
  while (!until.aborted) {
    let current: Foreground;
    try {
      current = await adapter.foreground(until);
    } catch (error) {
      signal.throwIfAborted();
      if (!until.aborted) throw error;
      break;
    }
    signal.throwIfAborted();
    if (until.aborted) break;
    if (current === 'lost') return { ready: false, external: background };
    if (current === 'background') background = true;
    active = current === 'active' || (!background && current === 'unknown') ? active + 1 : 0;
    if (active >= (background ? 2 : 1)) return { ready: true, external: background };
    await delay(100, undefined, { signal: until }).catch(() => {});
  }
  signal.throwIfAborted();
  if (background && allowRestore && adapter.restoreForeground) {
    const restored = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
    try {
      if (await adapter.restoreForeground(restored)) {
        const verified = await confirmForeground(adapter, restored, false);
        if (verified.ready) return { ready: true, external: true };
      }
    } catch {
      signal.throwIfAborted();
    }
  }
  return { ready: false, external: background };
}
