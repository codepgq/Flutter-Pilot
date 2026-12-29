import { setTimeout as delay } from 'node:timers/promises';
import { AutomationError } from '../../automation/model';
import type { NativeSession } from '../../automation/native';
import type { UiResult } from '../../vm/ui';
import { TestError } from '../model';
import type { Observation } from './model';

type Orientation = NonNullable<Observation['orientation']>;
export function deviceLifecycle(
  session: NativeSession,
  pid: number,
  ownsProcess: (signal: AbortSignal) => Promise<boolean>,
  backState: (signal: AbortSignal) => Promise<{ canPop: boolean; route?: string }>,
  layout: (signal: AbortSignal) => Promise<Orientation | undefined>,
) {
  const initial = session.orientationToRestore;
  if (initial !== 'PORTRAIT' && initial !== 'LANDSCAPE')
    throw new TestError('NATIVE_ORIENTATION_UNAVAILABLE', '设备未报告可验证的初始方向。');
  let orientation: Orientation = initial;
  let rotated = false;
  const foreground = async (signal: AbortSignal) =>
    (await ownsProcess(signal)) && (await session.foreground(signal, pid));
  async function observe(test: () => Promise<boolean>, signal: AbortSignal) {
    while (true) {
      signal.throwIfAborted();
      if (await test()) return;
      await delay(150, undefined, { signal });
    }
  }
  return {
    get orientation() {
      return orientation;
    },
    async foregroundStatus(signal: AbortSignal) {
      if (!(await ownsProcess(signal))) return 'lost' as const;
      return (await session.foreground(signal, pid)) ? ('active' as const) : ('background' as const);
    },
    async restoreForeground(signal: AbortSignal) {
      if (!(await ownsProcess(signal))) return false;
      const app = session.binding.appId;
      await session.execute(
        'mobile: activateApp',
        session.binding.platform === 'android' ? { appId: app } : { bundleId: app },
        signal,
      );
      await observe(() => foreground(signal), signal);
      return foreground(signal);
    },
    async perform(tool: string, requested: unknown, signal: AbortSignal): Promise<UiResult> {
      signal.throwIfAborted();
      if (!(await foreground(signal)))
        throw new TestError('APP_NOT_FOREGROUND', '当前前台已不是独立测试 App，不派发原生操作。');
      try {
        await session.assertNoOverlay(signal);
      } catch (error) {
        if (error instanceof AutomationError && error.code === 'NATIVE_OVERLAY_PRESENT')
          return { ok: false, code: 'NOT_ACTIONABLE', dispatched: false };
        throw error;
      }
      const before = tool === 'back' ? await backState(signal) : undefined;
      if (before && (!before.canPop || !before.route))
        return { ok: false, code: 'HISTORY_BOUNDARY', dispatched: false };
      signal.throwIfAborted();
      const verify = () => AbortSignal.any([signal, AbortSignal.timeout(3000)]);
      let dispatched = false;
      try {
        if (tool === 'back') {
          dispatched = true;
          await session.call('POST', '/back', {}, signal);
          const popped = verify();
          await observe(async () => {
            if (!(await foreground(popped))) return false;
            const after = await backState(popped);
            return !!after.route && after.route !== before?.route;
          }, popped);
        } else if (tool === 'cycle_background') {
          dispatched = true;
          if (session.binding.platform === 'android')
            await session.call('POST', '/appium/device/press_keycode', { keycode: 3 }, signal);
          else await session.execute('mobile: pressButton', { name: 'home' }, signal);
          const background = verify();
          await observe(async () => !(await session.foreground(background, pid)), background);
          // This is the second half of one transition, not another launcher run.
          if (!(await ownsProcess(signal)))
            throw new TestError('APP_OWNERSHIP_LOST', '后台进程已变化，不重新启动 App。', true);
          await session.execute(
            'mobile: activateApp',
            session.binding.platform === 'android'
              ? { appId: session.binding.appId }
              : { bundleId: session.binding.appId },
            signal,
          );
          const active = verify();
          await observe(() => foreground(active), active);
        } else if (tool === 'rotate_device') {
          if (requested !== 'LANDSCAPE' && requested !== 'PORTRAIT')
            return { ok: false, code: 'NOT_ACTIONABLE', dispatched: false };
          const current = await session.call('GET', '/orientation', undefined, signal);
          if (current !== orientation)
            throw new TestError('NATIVE_ORIENTATION_CHANGED', '设备方向已变化，不重放旋转。');
          rotated = true;
          dispatched = true;
          await session.call('POST', '/orientation', { orientation: requested }, signal);
          const oriented = verify();
          await observe(
            async () =>
              (await session.call('GET', '/orientation', undefined, oriented)) === requested &&
              (await layout(oriented)) === requested,
            oriented,
          );
          orientation = requested;
        } else return { ok: false, code: 'NOT_ACTIONABLE', dispatched: false };
        return { ok: true, backend: 'device', verified: true, dispatched: true };
      } catch (error) {
        if (dispatched)
          return { ok: false, code: 'NATIVE_RESULT_UNCONFIRMED', uncertain: true, dispatched: true };
        throw error;
      }
    },
    async restoreOrientation(signal: AbortSignal) {
      if (!rotated) return;
      if (!(await foreground(signal))) throw new Error('Cannot safely restore device orientation');
      if ((await session.call('GET', '/orientation', undefined, signal)) === initial) return;
      await session.call('POST', '/orientation', { orientation: initial }, signal);
      await observe(
        async () => (await session.call('GET', '/orientation', undefined, signal)) === initial,
        signal,
      );
    },
  };
}
