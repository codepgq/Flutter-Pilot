import { it, expect } from 'vitest';
import { matchingOutboundPeers } from '../src/testing/ws-selector';
it('does not route to a peer from inbound echoes or incomplete outbound frames', () => {
  const sub = {
    connectionId: 'b',
    original: 'SUBSCRIBE\ndestination:/private',
    direction: 'outbound',
    kind: 'text',
    truncated: false,
  } as const;
  expect([
    ...matchingOutboundPeers(
      [
        { ...sub, connectionId: 'a', direction: 'inbound' },
        { ...sub, connectionId: 'c', truncated: true },
        sub,
        sub,
      ],
      '/private',
    ),
  ]).toEqual(['b']);
  expect(matchingOutboundPeers([sub, { ...sub, connectionId: 'a' }], '/private').size).toBe(2);
  expect(matchingOutboundPeers([sub], '/other').size).toBe(0);
});
