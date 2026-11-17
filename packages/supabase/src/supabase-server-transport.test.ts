import { afterEach, describe, expect, it } from 'vitest';
import type { ServerConnection, WireData } from '@mpu-movil/core';
import { SupabaseServerTransport } from './supabase-server-transport';
import { FakeRealtime, type FakeRealtimeChannel } from './testing/fake-realtime';

const ROOM = 'room-1';

interface Peer {
  channel: FakeRealtimeChannel;
  received: unknown[];
  say(payload: unknown, event?: string): void;
}

async function setup() {
  const broker = new FakeRealtime();
  const supabase = broker.createClient();
  const server = new SupabaseServerTransport({ client: supabase, channel: ROOM });
  const connections: ServerConnection[] = [];
  const messages = new Map<string, WireData[]>();
  const closed: string[] = [];
  server.onConnection((c) => {
    connections.push(c);
    messages.set(c.id, []);
    c.onMessage((d) => messages.get(c.id)!.push(d));
    c.onClose(() => closed.push(c.id));
  });

  /** A raw client on the room that tracks presence under `id`. */
  async function peer(id: string): Promise<Peer> {
    const channel = broker
      .createClient()
      .channel(ROOM, { config: { broadcast: { self: false }, presence: { key: id } } });
    const received: unknown[] = [];
    channel.on('broadcast', { event: 's2c' }, (m) => received.push(m.payload));
    channel.subscribe();
    await Promise.resolve();
    await channel.track({ clientId: id });
    return {
      channel,
      received,
      say: (payload, event = 'c2s') => void channel.send({ type: 'broadcast', event, payload }),
    };
  }
  return { broker, supabase, server, connections, messages, closed, peer };
}

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

describe('SupabaseServerTransport', () => {
  it('listen() subscribes to the named channel and resolves on SUBSCRIBED', async () => {
    const { server, supabase } = await setup();
    cleanup = () => server.close();
    await server.listen();
    const [channel] = supabase.channels();
    expect(channel?.name).toBe(ROOM);
    expect(channel?.joined).toBe(true);
    expect(channel?.options?.config.broadcast).toEqual({ self: false });
  });

  it.each(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'] as const)(
    'listen() rejects naming %s, cleans up and can be retried',
    async (status) => {
      const { server, supabase, broker } = await setup();
      cleanup = () => server.close();
      broker.failNextSubscribe(status);
      await expect(server.listen()).rejects.toThrow(status);
      expect(supabase.channels()).toEqual([]);
      await server.listen();
      expect(supabase.channels()).toHaveLength(1);
    },
  );

  it('creates a connection lazily on the first c2s from an unknown peer and delivers in order', async () => {
    const { server, connections, messages, peer } = await setup();
    cleanup = () => server.close();
    await server.listen();
    const a = await peer('a');
    expect(connections).toEqual([]);
    a.say({ from: 'a', text: 'one' });
    a.say({ from: 'a', bytes: 'AQID' });
    a.say({ from: 'a', text: 'three' });
    const b = await peer('b');
    b.say({ from: 'b', text: 'hi' });
    expect(connections.map((c) => c.id)).toEqual(['sb-a', 'sb-b']);
    expect(messages.get('sb-a')).toEqual(['one', new Uint8Array([1, 2, 3]), 'three']);
    expect(messages.get('sb-b')).toEqual(['hi']);
  });

  it('ignores malformed envelopes without creating connections', async () => {
    const { server, connections, broker } = await setup();
    cleanup = () => server.close();
    await server.listen();
    broker.inject(ROOM, 'c2s', 42);
    broker.inject(ROOM, 'c2s', { from: 'a' });
    broker.inject(ROOM, 'c2s', { from: 'a', bytes: '!!' });
    expect(connections).toEqual([]);
  });

  it('send() addresses the peer with `to` on s2c, encoding bytes as base64', async () => {
    const { server, connections, peer } = await setup();
    cleanup = () => server.close();
    await server.listen();
    const a = await peer('a');
    a.say({ from: 'a', text: 'hello' });
    connections[0]!.send('welcome');
    connections[0]!.send(new Uint8Array([255]));
    expect(a.received).toEqual([
      expect.objectContaining({ to: 'a', text: 'welcome' }),
      expect.objectContaining({ to: 'a', bytes: '/w==' }),
    ]);
    expect(typeof (a.received[0] as { from: unknown }).from).toBe('string');
  });

  it('closes a connection on bye from its peer, and a later c2s opens a new one', async () => {
    const { server, connections, closed, messages, peer } = await setup();
    cleanup = () => server.close();
    await server.listen();
    const a = await peer('a');
    a.say({ from: 'a', text: '1' });
    a.say({ from: 'b' }, 'bye'); // someone else's bye: ignored
    expect(closed).toEqual([]);
    a.say({ from: 'a' }, 'bye');
    expect(closed).toEqual(['sb-a']);
    connections[0]!.send('too late');
    expect(a.received).toEqual([]);
    a.say({ from: 'a', text: '2' });
    expect(connections).toHaveLength(2);
    expect(connections[1]!.id).toBe('sb-a');
    expect(connections[1]).not.toBe(connections[0]);
    expect(messages.get('sb-a')).toEqual(['2']);
  });

  it('closes a connection when its peer drops without bye (presence leave)', async () => {
    const { server, broker, closed, peer } = await setup();
    cleanup = () => server.close();
    await server.listen();
    const a = await peer('a');
    const b = await peer('b');
    a.say({ from: 'a', text: 'x' });
    b.say({ from: 'b', text: 'x' });
    a.channel.setStatus('CHANNEL_ERROR'); // network loss: presence leaves, no bye
    expect(broker.sentEvents('bye')).toEqual([]);
    expect(closed).toEqual(['sb-a']);
  });

  it('matches a presence leave by leftPresences[].clientId when the key differs', async () => {
    const { server, broker, closed, peer } = await setup();
    cleanup = () => server.close();
    await server.listen();
    const a = await peer('a');
    a.say({ from: 'a', text: 'x' });
    const [serverChannel] = broker.channelsNamed(ROOM).filter((c) => c.presenceKey.startsWith('server'));
    serverChannel!.deliver('presence', 'leave', {
      key: 'some-other-key',
      currentPresences: [],
      leftPresences: [{ clientId: 'a', presence_ref: 'r' }],
    });
    expect(closed).toEqual(['sb-a']);
  });

  it('keeps a connection whose key still has a current presence (another tab of the same id)', async () => {
    const { server, closed, peer } = await setup();
    cleanup = () => server.close();
    await server.listen();
    const a1 = await peer('a');
    await peer('a');
    a1.say({ from: 'a', text: 'x' });
    a1.channel.setStatus('CHANNEL_ERROR');
    expect(closed).toEqual([]);
  });

  it('close() closes every connection, removes the channel and makes send a no-op', async () => {
    const { server, supabase, connections, closed, peer } = await setup();
    await server.listen();
    const a = await peer('a');
    const b = await peer('b');
    a.say({ from: 'a', text: 'x' });
    b.say({ from: 'b', text: 'x' });
    await server.close();
    expect(closed.sort()).toEqual(['sb-a', 'sb-b']);
    expect(supabase.channels()).toEqual([]);
    connections[0]!.send('after close');
    expect(a.received).toEqual([]);
    a.say({ from: 'a', text: 'after close' });
    expect(connections).toHaveLength(2);
  });

  it('closes every connection when the channel is closed under it, and can listen again', async () => {
    const { server, supabase, connections, closed, peer } = await setup();
    cleanup = () => server.close();
    await server.listen();
    const a = await peer('a');
    a.say({ from: 'a', text: 'x' });
    supabase.channels()[0]!.setStatus('CLOSED');
    expect(closed).toEqual(['sb-a']);
    await server.listen();
    a.say({ from: 'a', text: 'y' });
    expect(connections).toHaveLength(2);
  });

  it('keeps connections across a channel error that supabase-js recovers from', async () => {
    const { server, supabase, connections, closed, messages, peer } = await setup();
    cleanup = () => server.close();
    await server.listen();
    const a = await peer('a');
    a.say({ from: 'a', text: 'x' });
    supabase.channels()[0]!.setStatus('CHANNEL_ERROR');
    supabase.channels()[0]!.setStatus('SUBSCRIBED');
    a.say({ from: 'a', text: 'y' });
    expect(closed).toEqual([]);
    expect(connections).toHaveLength(1);
    expect(messages.get('sb-a')).toEqual(['x', 'y']);
  });

  it('unsubscribes connection listeners', async () => {
    const { server, peer } = await setup();
    cleanup = () => server.close();
    const seen: string[] = [];
    server.onConnection((c) => seen.push(c.id))();
    await server.listen();
    const a = await peer('a');
    a.say({ from: 'a', text: 'x' });
    expect(seen).toEqual([]);
  });

  it('rejects a pending listen() when close() runs before the channel subscribes', async () => {
    const broker = new FakeRealtime();
    const server = new SupabaseServerTransport({ client: broker.createClient(), channel: ROOM });
    const listening = server.listen();
    await server.close();
    await expect(listening).rejects.toThrow(/closed before/);
  });
});
