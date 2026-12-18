import type { WsMessage } from '../ws/model';
/** Only accept complete outbound frames observed after the caller's baseline. */
export function matchingOutboundPeers(
  messages: readonly Pick<WsMessage, 'connectionId' | 'direction' | 'kind' | 'truncated' | 'original'>[],
  pattern: string,
) {
  return new Set(
    messages
      .filter(
        (m) =>
          m.direction === 'outbound' &&
          m.kind === 'text' &&
          !m.truncated &&
          typeof m.original === 'string' &&
          m.original.includes(pattern),
      )
      .map((m) => m.connectionId),
  );
}
