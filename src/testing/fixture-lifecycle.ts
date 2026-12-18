import { TestError } from './model';
export type FixtureCall = (
  method: string,
  params: Record<string, string>,
  signal: AbortSignal,
) => Promise<Record<string, unknown>>;
/** A single lease per case. Never carry readiness across isolates or retries. */
export class FixtureLease {
  private state: 'new' | 'checking' | 'pending' | 'ready' | 'closed' = 'new';
  constructor(
    private readonly call: FixtureCall,
    readonly fixture: string,
    readonly runId: string,
  ) {}
  private async invoke(action: 'list' | 'prepare' | 'inspect' | 'reset', signal: AbortSignal) {
    signal.throwIfAborted();
    const result = await this.call(
      'ext.flutterPilot.fixture.' + action,
      { fixture: this.fixture, runId: this.runId },
      signal,
    );
    signal.throwIfAborted();
    if (result.version !== 1 || result.runId !== this.runId || result.ok !== true)
      throw new TestError('FIXTURE_UNCONFIRMED', '测试夹具响应未确认。');
    return result;
  }
  async prepare(signal: AbortSignal) {
    if (this.state !== 'new') throw new TestError('FIXTURE_REPLAY', '禁止重复准备同一夹具。');
    this.state = 'checking';
    const info = await this.invoke('list', signal);
    if (!Array.isArray(info.fixtures) || !info.fixtures.includes(this.fixture))
      throw new TestError('FIXTURE_UNSUPPORTED', '宿主未注册目标测试夹具。');
    if (info.active !== null) throw new TestError('FIXTURE_BUSY', '检测到未释放的测试夹具。');
    this.state = 'pending';
    await this.invoke('prepare', signal);
    const result = await this.invoke('inspect', signal);
    if (result.active !== this.fixture || result.ready !== true)
      throw new TestError('FIXTURE_NOT_READY', '宿主未确认目标夹具就绪。');
    this.state = 'ready';
  }
  async close(signal: AbortSignal) {
    if (this.state === 'checking' || this.state === 'closed' || this.state === 'new') return;
    const result = await this.invoke('reset', signal);
    if (result.active !== null) throw new TestError('TEARDOWN_UNCONFIRMED', '夹具未释放，停止批次。', true);
    this.state = 'closed';
  }
}
