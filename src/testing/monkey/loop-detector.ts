export interface ExplorationStep {
  from: string;
  to: string;
  action: string;
  gain: boolean;
  failed?: boolean;
  pressure?: boolean;
}

export class LoopDetector {
  private readonly recent: ExplorationStep[] = [];
  private withoutGain = 0;
  private escapesWithoutGain = 0;
  private lastEscape = -Infinity;
  private count = 0;

  record(step: ExplorationStep) {
    this.count++;
    if (!step.pressure || step.gain) {
      this.recent.push(step);
      if (this.recent.length > 128) this.recent.shift();
    }
    if (step.gain) {
      const escaped = this.escapesWithoutGain > 0 && this.count - this.lastEscape <= 12;
      this.withoutGain = this.escapesWithoutGain = 0;
      return escaped;
    }
    if (!step.pressure) this.withoutGain++;
    return false;
  }

  detect(isCovered?: (state: string) => boolean) {
    if (this.withoutGain >= 60 || this.escapesWithoutGain >= 3) return 'escape-limit';
    if (this.count - this.lastEscape < 3) return;
    const last = this.recent.at(-1);
    if (!last || last.gain || !this.withoutGain) return;
    const stagnation = this.recent.slice(-this.withoutGain);
    const recent = this.recent.slice(-3);
    if (
      recent.length === 3 &&
      recent.every((step) => !step.gain && step.failed && step.action === last.action)
    )
      return 'unavailable';
    const same = (a: ExplorationStep, b: ExplorationStep) =>
      a.from === b.from && a.to === b.to && a.action === b.action;
    if (stagnation.length >= 3 && stagnation.slice(-3).every((step) => !step.pressure && same(step, last)))
      return 'single-control';
    const tail = (length: number) => stagnation.slice(-length);
    if (
      stagnation.length >= 8 &&
      tail(8).every((step) => !step.pressure && step.from === last.from && step.to === last.from)
    )
      return 'single-page';
    if (
      stagnation.length >= 8 &&
      isCovered &&
      tail(8).every(({ from, to }) => isCovered(from) && isCovered(to))
    )
      return 'covered-region';
    for (let period = 2; period <= Math.min(42, Math.floor(stagnation.length / 3)); period++) {
      const window = tail(period * 3);
      if (window[0].from !== last.to || new Set(window.map(({ from }) => from)).size < 2) continue;
      if (window.every((step, index) => !step.pressure && same(step, window[index % period])))
        return period <= 12 ? 'navigation-cycle' : 'long-flow';
    }
    if (stagnation.length >= 30 && new Set(tail(30).map(({ from }) => from)).size <= 8) return 'local-region';
  }

  escape() {
    this.lastEscape = this.count;
    this.escapesWithoutGain++;
  }

  region() {
    return new Set(
      this.withoutGain ? this.recent.slice(-Math.min(30, this.withoutGain)).map(({ from }) => from) : [],
    );
  }
}
