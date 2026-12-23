import type { WsConnection, WsMessage } from '../ws/model';
import {
  browserWsHistoryFile,
  WsHistoryStore,
  type WsHistoryScope,
  type WsHistorySettings,
} from '../ws/storage';

type Observation = {
  message: WsMessage & WsHistoryScope;
  connection: WsConnection & WsHistoryScope;
};

/** Write captured browser traffic without waiting on disk in the Worker or the test observer. */
export class BrowserWsHistory {
  readonly store: WsHistoryStore;
  omitted = 0;
  private pending: Observation[] = [];
  private buffered = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private writing = Promise.resolve();

  constructor(
    storage: string,
    settings: WsHistorySettings,
    private warn: (message: string) => void,
  ) {
    this.store = new WsHistoryStore(storage, settings, browserWsHistoryFile);
  }

  record({ message, connection }: Observation) {
    if (this.buffered >= 100) {
      this.omit(1);
      return;
    }
    this.buffered++;
    // A saved connection is a snapshot from its last recorded frame, never a live handle.
    this.pending.push({ message, connection: { ...connection, status: 'disconnected' } });
    this.timer ??= setTimeout(() => void this.flush(), 35);
    if (this.pending.length >= 12) void this.flush();
  }

  private omit(count: number) {
    const first = !this.omitted;
    this.omitted += count;
    if (first) this.warn('浏览器 WS 历史队列或存储不可用，部分消息未保存。');
  }

  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    const batch = this.pending.splice(0);
    if (batch.length)
      this.writing = this.writing
        .then(() => this.store.putObservations(batch))
        .catch(() => this.omit(batch.length))
        .finally(() => {
          this.buffered -= batch.length;
        });
    return this.writing;
  }

  async dispose() {
    await this.flush();
    await this.store.close();
  }
}
