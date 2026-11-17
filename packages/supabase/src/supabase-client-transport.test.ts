import { afterEach, describe, expect, it } from 'vitest';
import type { TransportStatus, WireData } from '@mpu-movil/core';
import { SupabaseClientTransport } from './supabase-client-transport';
import { FakeRealtime, type FakeRealtimeChannel } from './testing/fake-realtime';

const ROOM = 'room-1';
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function setup(clientId = 'phone-a') {
  const broker = new FakeRealtime();
  const supabase = broker.createClient();
  const transport = new SupabaseClientTransport({ client: supabase, channel: ROOM, clientId });
  const statuses: TransportStatus[] = [];
  const received: WireData[] = [];
  transport.onStatus((s) => statuses.push(s));
  transport.onMessage((d) => received.push(d));
  // A raw peer on the same room, standing in for the server.
  const peer = broker.createClient().channel(ROOM, { config: { broadcast: { self: false } } });
  const fromClient: unknown[] = [];
  const byes: unknown[] = [];
  peer.on('broadcast', { event: 'c2s' }, (m) => fromClient.push(m.payload));
  peer.on('broadcast', { event: 'bye' }, (m) => byes.push(m.payload));
  peer.subscribe();
  const channel = () => supabase.channels()[0] as FakeRealtimeChannel;
  return { broker, supabase, transport, statuses, received, peer, fromClient, byes, channel };
}

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

describe('SupabaseClientTransport', () => {
  it('emits connecting then open, joins the named channel and tracks its client id', async () => {
    const { transport, statuses, channel } = setup();
    cleanup = () => transport.close();
    const connected = transport.connect();
    expect(statuses).toEqual(['connecting']);
    await connected;
    expect(statuses).toEqual(['connecting', 'open']);
    expect(channel().name).toBe(ROOM);
    expect(channel().options).toEqual({ config: { broadcast: { self: false }, presence: { key: 'phone-a' } } });
    expect(channel().presenceState).toMatchObject({ clientId: 'phone-a' });
  });

  it('generates a client id when none is given', async () => {
    const broker = new FakeRealtime();
    const supabase = broker.createClient();
    const a = new SupabaseClientTransport({ client: supabase, channel: 'r1' });
    const b = new SupabaseClientTransport({ client: broker.createClient(), channel: 'r1' });
    expect(a.clientId).toMatch(/\S{8,}/);
    expect(a.clientId).not.toBe(b.clientId);
  });

  it('sends text in `text` and bytes as base64 on the c2s event', async () => {
    const { transport, fromClient } = setup();
    cleanup = () => transport.close();
    await transport.connect();
    transport.send('{"x":1}');
    transport.send(new Uint8Array([0, 1, 254, 255]));
    expect(fromClient).toEqual([
      { from: 'phone-a', text: '{"x":1}' },
      { from: 'phone-a', bytes: 'AAH+/w==' },
    ]);
  });

  it('drops data sent while not open', async () => {
    const { transport, broker } = setup();
    transport.send('before');
    const connecting = transport.connect();
    transport.send('connecting');
    await connecting;
    transport.close();
    transport.send('after');
    expect(broker.sentEvents('c2s')).toEqual([]);
  });

  it('delivers only s2c envelopes addressed to its client id, decoding bytes', async () => {
    const { transport, received, peer } = setup();
    cleanup = () => transport.close();
    await transport.connect();
    await peer.send({ type: 'broadcast', event: 's2c', payload: { from: 'srv', to: 'phone-a', text: 'mine' } });
    await peer.send({ type: 'broadcast', event: 's2c', payload: { from: 'srv', to: 'phone-b', text: 'theirs' } });
    await peer.send({ type: 'broadcast', event: 's2c', payload: { from: 'srv', text: 'no recipient' } });
    await peer.send({ type: 'broadcast', event: 'c2s', payload: { from: 'x', to: 'phone-a', text: 'wrong event' } });
    await peer.send({ type: 'broadcast', event: 's2c', payload: { from: 'srv', to: 'phone-a', bytes: 'AQID' } });
    expect(received).toEqual(['mine', new Uint8Array([1, 2, 3])]);
  });

  it('ignores malformed envelopes', async () => {
    const { transport, received, broker } = setup();
    cleanup = () => transport.close();
    await transport.connect();
    broker.inject(ROOM, 's2c', 'garbage');
    broker.inject(ROOM, 's2c', { to: 'phone-a', text: 'no from' });
    broker.inject(ROOM, 's2c', { from: 'srv', to: 'phone-a', bytes: '%%%' });
    broker.inject(ROOM, 's2c', { from: 'srv', to: 'phone-a', text: 'ok' });
    expect(received).toEqual(['ok']);
  });

  it('reports error when the channel fails and open again when supabase-js rejoins', async () => {
    const { transport, statuses, channel, fromClient } = setup();
    cleanup = () => transport.close();
    await transport.connect();
    channel().setStatus('CHANNEL_ERROR');
    transport.send('lost');
    channel().setStatus('TIMED_OUT');
    channel().setStatus('SUBSCRIBED');
    transport.send('back');
    expect(statuses).toEqual(['connecting', 'open', 'error', 'open']);
    expect(fromClient).toEqual([{ from: 'phone-a', text: 'back' }]);
    expect(channel().presenceState).toMatchObject({ clientId: 'phone-a' }); // re-tracked after rejoin
  });

  it('resolves connect() without rejecting when the first subscribe fails', async () => {
    const { transport, statuses, broker } = setup();
    cleanup = () => transport.close();
    broker.failNextSubscribe('TIMED_OUT');
    await expect(transport.connect()).resolves.toBeUndefined();
    expect(statuses).toEqual(['connecting', 'error']);
  });

  it('emits closed when the channel is closed by the server, and can connect again', async () => {
    const { transport, statuses, channel, supabase } = setup();
    cleanup = () => transport.close();
    await transport.connect();
    const first = channel();
    first.setStatus('CLOSED');
    expect(statuses).toEqual(['connecting', 'open', 'closed']);
    expect(first.removed).toBe(true);
    await transport.connect();
    expect(statuses).toEqual(['connecting', 'open', 'closed', 'connecting', 'open']);
    expect(supabase.channels()).toEqual([expect.not.objectContaining({ removed: true })]);
  });

  it('on close() sends bye, untracks, removes the channel and emits closed once', async () => {
    const { transport, statuses, supabase, byes, broker } = setup();
    await transport.connect();
    const channel = supabase.channels()[0]!;
    transport.close();
    transport.close();
    await flush();
    expect(byes).toEqual([{ from: 'phone-a' }]);
    expect(channel.tracked).toBe(false);
    expect(channel.removed).toBe(true);
    expect(supabase.channels()).toEqual([]);
    expect(broker.channelsNamed(ROOM)).toHaveLength(1); // only the peer is left
    expect(statuses).toEqual(['connecting', 'open', 'closed']);
  });

  it('can connect again after close()', async () => {
    const { transport, statuses, fromClient } = setup();
    await transport.connect();
    transport.close();
    await transport.connect();
    cleanup = () => transport.close();
    transport.send('again');
    expect(statuses).toEqual(['connecting', 'open', 'closed', 'connecting', 'open']);
    expect(fromClient).toEqual([{ from: 'phone-a', text: 'again' }]);
  });

  it('a second connect() while connecting or open is a no-op', async () => {
    const { transport, statuses, supabase } = setup();
    cleanup = () => transport.close();
    const first = transport.connect();
    await transport.connect();
    await first;
    await transport.connect();
    expect(statuses).toEqual(['connecting', 'open']);
    expect(supabase.channels()).toHaveLength(1);
  });

  it('close() while connecting settles connect() and ignores the late subscribe result', async () => {
    const { transport, statuses } = setup();
    const connecting = transport.connect();
    transport.close();
    await connecting;
    await flush();
    expect(statuses).toEqual(['connecting', 'closed']);
  });

  it('unsubscribes status and message listeners', async () => {
    const { transport, broker } = setup();
    cleanup = () => transport.close();
    const statuses: TransportStatus[] = [];
    const received: WireData[] = [];
    transport.onStatus((s) => statuses.push(s))();
    transport.onMessage((d) => received.push(d))();
    await transport.connect();
    broker.inject(ROOM, 's2c', { from: 'srv', to: 'phone-a', text: 'x' });
    expect(statuses).toEqual([]);
    expect(received).toEqual([]);
  });

  it('does not remove a channel shared with another transport on the same client when its subscribe throws', async () => {
    const { supabase, transport, received, peer } = setup('phone-a');
    cleanup = () => transport.close();
    await transport.connect();
    const second = new SupabaseClientTransport({ client: supabase, channel: ROOM, clientId: 'phone-b' });
    const statuses: TransportStatus[] = [];
    second.onStatus((s) => statuses.push(s));
    await second.connect(); // supabase-js hands back the live channel, whose subscribe() throws
    expect(statuses).toEqual(['connecting', 'error']);
    peer.send({ type: 'broadcast', event: 's2c', payload: { from: 'server', to: 'phone-a', text: 'still here' } });
    expect(received).toEqual(['still here']);
  });
});
