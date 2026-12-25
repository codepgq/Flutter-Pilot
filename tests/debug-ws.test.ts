import { createServer } from 'node:http';
import { once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, type ClientOptions } from 'ws';
import { StrictHttp } from '../src/testing/strict-http';
import type { WsRule } from '../src/ws/model';

const url = 'wss://api.example.test/orders';
const disposals: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(disposals.splice(0).map((dispose) => dispose()));
});

async function fixture(endpoints = [url], rules: WsRule[] = [], replies: string[] = []) {
  const bridge = new StrictHttp();
  const failure = vi.fn();
  disposals.push(() => bridge.close());
  const port = await bridge.start();
  const plan = () => {
    bridge.plan('case', [], 0, failure);
    bridge.ws.plan(bridge.token!, endpoints, rules, failure, bridge.sequence, replies);
    return bridge.token!;
  };
  plan();
  const connect = (original = url, token = bridge.token!, extra?: ClientOptions) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/fixture-ws`, {
      handshakeTimeout: 1000,
      headers: { authorization: `Bearer ${token}`, 'x-pilot-original-url': original },
      ...extra,
    });
    socket.on('error', () => {});
    return socket;
  };
  return { bridge, port, failure, plan, connect };
}

const rule: WsRule = {
  id: 'subscribe',
  name: 'subscription',
  enabled: true,
  priority: 1,
  match: { url, direction: 'outbound', contains: 'subscribe' },
  action: { type: 'drop' },
};

const abort = () => AbortSignal.timeout(1000);

describe('strict Debug websocket peer', () => {
  it('routes only to the keyed peer and fails closed for absent, duplicate or unspecified keys', async () => {
    const { bridge, connect } = await fixture();
    const keyed = () =>
      connect(url, bridge.token!, {
        headers: {
          authorization: `Bearer ${bridge.token}`,
          'x-pilot-original-url': url,
          'x-pilot-connection-key': 'private',
        },
      });
    const a = connect();
    const b = keyed();
    const other = vi.fn();
    a.on('message', other);
    await Promise.all([once(a, 'open'), once(b, 'open')]);
    const push = (key?: string) => bridge.ws.inject(url, 'push', abort(), key);
    await expect(push()).rejects.toMatchObject({ code: 'WS_TARGET' });
    await expect(push('missing')).rejects.toMatchObject({ code: 'WS_TARGET' });
    const message = once(b, 'message');
    const receipt = await push('private');
    expect(String((await message)[0])).toBe('push');
    const duplicate = keyed();
    await once(duplicate, 'open');
    await expect(push('private')).rejects.toMatchObject({ code: 'WS_TARGET' });
    expect(bridge.ws.records()).toMatchObject([{ ...receipt, url }]);
    expect(other).not.toHaveBeenCalled();
    bridge.ws.rotate('next');
    const single = connect(url, 'next');
    await once(single, 'open');
    await expect(push('private')).rejects.toMatchObject({ code: 'WS_TARGET' });
  });

  it('captures before readers attach, applies Scene rules, and delivers only the explicitly injected push', async () => {
    const { bridge, connect, failure } = await fixture([url], [rule]);
    const socket = connect();
    await once(socket, 'open');
    socket.send('{"action":"subscribe"}');
    await vi.waitFor(() => expect(bridge.ws.records()).toHaveLength(1));
    expect(bridge.ws.records()[0]).toMatchObject({ generation: 1, outcome: 'dropped', ruleId: rule.id, url });
    const frame = once(socket, 'message');
    const receipt = await bridge.ws.inject(url, '{"order":"run-1"}', abort());
    expect(String((await frame)[0])).toBe('{"order":"run-1"}');
    expect(bridge.ws.records()[1]).toMatchObject({ ...receipt, outcome: 'synthetic', direction: 'inbound' });
    expect(failure).not.toHaveBeenCalled();
  });

  it('rolls full Monkey frames while keeping each local mock receipt and rejecting unmatched frames', async () => {
    const { bridge, connect, failure } = await fixture([url], [rule]);
    const receipt = vi.fn();
    bridge.ws.rollingEvidence(receipt);
    const socket = connect();
    await once(socket, 'open');
    for (let i = 0; i < 280; ++i) socket.send('subscribe ' + i);
    await vi.waitFor(() => expect(receipt).toHaveBeenCalledTimes(280));
    expect(bridge.ws.records()).toHaveLength(256);
    expect(bridge.ws.records().at(-1)).toMatchObject({ outcome: 'dropped', ruleId: rule.id });
    expect(failure).not.toHaveBeenCalled();
    socket.send('unmatched');
    await vi.waitFor(() =>
      expect(failure).toHaveBeenCalledWith(expect.objectContaining({ code: 'missing_mock' })),
    );
  });

  it('replies on the sending socket when public and private clients use the same URL', async () => {
    const connected = 'CONNECTED\nversion:1.2\n\n\0';
    const connectRule: WsRule = {
      ...rule,
      id: 'stomp-connect',
      match: { url, direction: 'outbound', contains: 'CONNECT\n' },
      action: { type: 'replace', text: connected },
    };
    const { bridge, connect, failure } = await fixture([url], [connectRule, rule], [connectRule.id]);
    const a = connect();
    const b = connect();
    const other = vi.fn();
    b.on('message', other);
    await Promise.all([once(a, 'open'), once(b, 'open')]);
    const reply = once(a, 'message');
    a.send('CONNECT\n\n\0');
    expect(String((await reply)[0])).toBe(connected);
    a.send('subscribe');
    await vi.waitFor(() => expect(bridge.ws.records()).toHaveLength(3));
    const [request, response, subscribe] = bridge.ws.records();
    expect(response).toMatchObject({
      direction: 'inbound',
      connectionId: request.connectionId,
      generation: request.generation,
      effective: connected,
    });
    expect(subscribe.outcome).toBe('dropped');
    expect(other).not.toHaveBeenCalled();
    expect(failure).not.toHaveBeenCalled();
  });

  it('matches an exact heartbeat without treating unknown multiline frames as heartbeats', async () => {
    const heartbeat: WsRule = {
      ...rule,
      id: 'heartbeat',
      match: { url, direction: 'outbound', textEquals: '\n' },
      action: { type: 'replace', text: '\n' },
    };
    const { connect, failure } = await fixture([url], [heartbeat], [heartbeat.id]);
    const peer = connect();
    await once(peer, 'open');
    const reply = once(peer, 'message');
    peer.send('\n');
    expect(String((await reply)[0])).toBe('\n');
    peer.send('UNKNOWN\n\n\0');
    await once(peer, 'close');
    expect(failure).toHaveBeenCalledWith(expect.objectContaining({ code: 'missing_mock' }));
  });

  it('rejects a malformed or ambiguous reply rule and preserves ordinary outbound tracing', async () => {
    const { bridge, failure } = await fixture([url], [rule]);
    expect(() => bridge.ws.plan(bridge.token!, [url], [rule], failure, bridge.sequence, [rule.id])).toThrow(
      'WS 应答必须引用唯一',
    );
  });

  it('invalidates old tokens and sockets at restart, and drops old evidence at a new case', async () => {
    const { bridge, connect, plan, failure } = await fixture();
    const token = bridge.token!;
    const old = connect();
    const closed = once(old, 'close');
    await once(old, 'open');
    const oldId = (await bridge.ws.inject(url, 'early', abort())).connectionId;
    bridge.rotate();
    await closed;
    await expect(once(connect(url, token), 'open')).rejects.toThrow('403');
    await expect(bridge.ws.inject(url, 'late', abort())).rejects.toMatchObject({ code: 'WS_TARGET' });
    const current = connect();
    await once(current, 'open');
    await bridge.ws.inject(url, 'new', abort());
    expect(bridge.ws.records().map(({ generation }) => generation)).toEqual([1, 2]);
    expect(bridge.ws.records()[1].connectionId).not.toBe(oldId);
    plan();
    expect(bridge.ws.records()).toEqual([]);
    expect(bridge.ws.opened).toBe(0);
    expect(failure).not.toHaveBeenCalled();
  });

  it('refuses ambiguous targets, records missing Mock first, and does not connect to an independent canary', async () => {
    const canary = createServer();
    const connected = vi.fn();
    canary.on('connection', connected);
    canary.listen(0, '127.0.0.1');
    disposals.push(() => new Promise((resolve) => canary.close(() => resolve())));
    await once(canary, 'listening');
    const address = canary.address();
    if (!address || typeof address === 'string') throw new Error('canary unavailable');
    const origin = `ws://127.0.0.1:${address.port}/canary`;
    const { bridge, connect, failure } = await fixture([origin]);
    const a = connect(origin),
      b = connect(origin);
    await Promise.all([once(a, 'open'), once(b, 'open')]);
    await expect(bridge.ws.inject(origin, 'no', abort())).rejects.toMatchObject({ code: 'WS_TARGET' });
    a.send('unmocked');
    await once(a, 'close');
    expect(failure.mock.calls[0][0]).toMatchObject({ code: 'missing_mock' });
    expect(connected).not.toHaveBeenCalled();
  });

  it('blocks an unknown endpoint and reports oversize evidence without recording partial messages', async () => {
    const { bridge, connect, failure } = await fixture();
    await expect(once(connect('wss://api.example.test/unknown'), 'open')).rejects.toThrow('403');
    expect(failure.mock.calls[0][0]).toMatchObject({ code: 'missing_mock' });
    failure.mockClear();
    const socket = connect();
    await once(socket, 'open');
    socket.send('x'.repeat(256 * 1024 + 1));
    await vi.waitFor(() => expect(failure.mock.calls[0][0]).toMatchObject({ code: 'CAPTURE_LOST' }));
    expect(bridge.ws.records()).toHaveLength(0);
  });
});

it('requires extra-channel loopback proof using only current generation credentials', async () => {
  const { bridge, port } = await fixture();
  bridge.plan('verified', [], 0, vi.fn(), ['lazy-dio']);
  const token = bridge.token!;
  const probe = (id: string, bearer = bridge.token!) =>
    fetch(`http://127.0.0.1:${port}/fixture-channel`, {
      method: 'HEAD',
      headers: { authorization: `Bearer ${bearer}`, 'x-pilot-channel': id },
    });
  expect(bridge.channelVerified('lazy-dio')).toBe(false);
  expect((await probe('unknown')).status).toBe(403);
  expect((await probe('lazy-dio')).status).toBe(204);
  expect(bridge.channelVerified('lazy-dio')).toBe(true);
  expect(bridge.records()).toHaveLength(0);
  bridge.rotate();
  expect(bridge.channelVerified('lazy-dio')).toBe(false);
  expect((await probe('lazy-dio', token)).status).toBe(403);
});
