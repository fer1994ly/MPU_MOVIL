import { describe, expect, it } from 'vitest';
import {
  BinaryCodec,
  JsonCodec,
  VIEWER_PROTOCOL_VERSION,
  decodeViewerMessage,
  encodeViewerMessage,
  fromAxisAngle,
  type PoseFrame,
  type ViewerMessage,
  type WireData,
} from '@mpu-movil/core';
import { InMemoryTransportHub } from '../adapters/in-memory';
import type { Pose } from '../domain/pose';
import { PoseServer } from './pose-server';

const Z = { x: 0, y: 0, z: 1 };
const deg = (d: number) => (d * Math.PI) / 180;
const frame = (deviceId: string, seq: number, yawDeg: number): PoseFrame => {
  const q = fromAxisAngle(Z, deg(yawDeg));
  return {
    v: 2,
    deviceId,
    seq,
    t: seq * 10,
    q: [q.x, q.y, q.z, q.w],
  };
};
const json = new JsonCodec();
const bin = new BinaryCodec();

async function setup(codec: 'auto' | JsonCodec | BinaryCodec = 'auto', smoothing?: number) {
  const hub = new InMemoryTransportHub();
  const server = new PoseServer({ transport: hub.server, codec, ...(smoothing !== undefined ? { smoothing } : {}) });
  await server.start();
  const client = hub.createClientTransport();
  await client.connect();
  return { hub, server, client };
}

describe('PoseServer', () => {
  it('emits connect on the first frame of a device and then pose events', async () => {
    const { server, client } = await setup();
    const events: string[] = [];
    const poses: Pose[] = [];
    server.on('connect', (id) => events.push(`connect:${id}`));
    server.on('pose', (pose, session) => {
      poses.push(pose);
      expect(session.deviceId).toBe('d1');
    });
    client.send(json.encode(frame('d1', 0, 10)));
    client.send(json.encode(frame('d1', 1, 20)));
    expect(events).toEqual(['connect:d1']);
    expect(poses).toHaveLength(2);
    expect(poses[1]!.euler.yaw).toBeCloseTo(20, 6);
    expect(server.getSession('d1')?.last).toBe(poses[1]);
    expect(server.sessions().map((s) => s.deviceId)).toEqual(['d1']);
  });

  it("'auto' codec decodes text as JSON and bytes as binary", async () => {
    const { server, client } = await setup('auto');
    const ids: number[] = [];
    server.on('pose', (p) => ids.push(p.seq));
    client.send(json.encode(frame('d1', 0, 10)));
    client.send(bin.encode(frame('d1', 1, 10)));
    expect(ids).toEqual([0, 1]);
  });

  it('uses a fixed codec when given one', async () => {
    const { server, client } = await setup(bin);
    const errors: unknown[] = [];
    const seqs: number[] = [];
    server.on('error', (e) => errors.push(e));
    server.on('pose', (p) => seqs.push(p.seq));
    client.send(bin.encode(frame('d1', 0, 10)));
    client.send(json.encode(frame('d1', 1, 10)));
    expect(seqs).toEqual([0]);
    expect(errors).toHaveLength(1);
  });

  it('reports invalid frames via error and keeps the connection usable', async () => {
    const { server, client } = await setup();
    const errors: Array<{ error: unknown; connectionId: string }> = [];
    const poses: Pose[] = [];
    server.on('error', (error, connectionId) => errors.push({ error, connectionId }));
    server.on('pose', (p) => poses.push(p));
    client.send('{not json');
    client.send(new Uint8Array([1, 2, 3]));
    client.send(json.encode(frame('d1', 0, 10)));
    expect(errors).toHaveLength(2);
    expect(errors[0]!.connectionId).toEqual(expect.any(String));
    expect(poses).toHaveLength(1);
  });

  it('rejects a frame whose deviceId differs from the one bound to the connection', async () => {
    const { server, client } = await setup();
    const errors: unknown[] = [];
    const ids: string[] = [];
    server.on('error', (e) => errors.push(e));
    server.on('pose', (p) => ids.push(p.deviceId));
    client.send(json.encode(frame('d1', 0, 10)));
    client.send(json.encode(frame('d2', 0, 10)));
    expect(ids).toEqual(['d1']);
    expect(errors).toHaveLength(1);
    expect(server.getSession('d2')).toBeUndefined();
  });

  it('drops out-of-order frames without emitting a pose', async () => {
    const { server, client } = await setup();
    const seqs: number[] = [];
    server.on('pose', (p) => seqs.push(p.seq));
    client.send(json.encode(frame('d1', 3, 10)));
    client.send(json.encode(frame('d1', 2, 10)));
    client.send(json.encode(frame('d1', 4, 10)));
    expect(seqs).toEqual([3, 4]);
  });

  it('emits disconnect when the bound connection closes and keeps the session', async () => {
    const { server, client } = await setup();
    const out: string[] = [];
    server.on('disconnect', (id) => out.push(id));
    client.send(json.encode(frame('d1', 0, 10)));
    client.close();
    expect(out).toEqual(['d1']);
    expect(server.getSession('d1')).toBeDefined();
  });

  it('does not emit disconnect for a connection that never sent a valid frame', async () => {
    const { server, client } = await setup();
    const out: string[] = [];
    server.on('disconnect', (id) => out.push(id));
    client.close();
    expect(out).toEqual([]);
  });

  it('accepts a restarted sequence when the same device reconnects', async () => {
    const { server, hub, client } = await setup();
    const seqs: number[] = [];
    server.on('pose', (p) => seqs.push(p.seq));
    client.send(json.encode(frame('d1', 40, 10)));
    client.close();
    const again = hub.createClientTransport();
    await again.connect();
    again.send(json.encode(frame('d1', 0, 10)));
    expect(seqs).toEqual([40, 0]);
  });

  it('applies the configured smoothing to sessions', async () => {
    const { server, client } = await setup('auto', 0.5);
    const yaws: number[] = [];
    server.on('pose', (p) => yaws.push(p.euler.yaw));
    client.send(json.encode(frame('d1', 0, 0)));
    client.send(json.encode(frame('d1', 1, 40)));
    expect(yaws[1]).toBeCloseTo(20, 4);
  });

  it('isolates listener exceptions into the error event and supports unsubscribe', async () => {
    const { server, client } = await setup();
    const errors: unknown[] = [];
    server.on('error', (e) => errors.push(e));
    const off = server.on('pose', () => {
      throw new Error('boom');
    });
    client.send(json.encode(frame('d1', 0, 10)));
    expect(errors).toHaveLength(1);
    off();
    client.send(json.encode(frame('d1', 1, 10)));
    expect(errors).toHaveLength(1);
  });

  it('stop() closes the transport', async () => {
    const { server, client } = await setup();
    const out: string[] = [];
    server.on('disconnect', (id) => out.push(id));
    client.send(json.encode(frame('d1', 0, 10)));
    await server.stop();
    expect(out).toEqual(['d1']);
  });

  describe('viewer relay', () => {
    const subscribe = encodeViewerMessage({ v: VIEWER_PROTOCOL_VERSION, type: 'subscribe' });

    async function withViewer() {
      const ctx = await setup();
      const viewer = ctx.hub.createClientTransport();
      const received: ViewerMessage[] = [];
      viewer.onMessage((d: WireData) => received.push(decodeViewerMessage(d)));
      await viewer.connect();
      viewer.send(subscribe);
      return { ...ctx, viewer, received };
    }

    it('relays every processed pose to subscribed viewers', async () => {
      const { server, client, received } = await withViewer();
      const poses: Pose[] = [];
      server.on('pose', (p) => poses.push(p));
      client.send(json.encode(frame('d1', 0, 0)));
      client.send(bin.encode(frame('d1', 1, 30)));
      expect(received).toHaveLength(2);
      const last = received[1]!;
      expect(last).toMatchObject({ v: VIEWER_PROTOCOL_VERSION, type: 'pose', deviceId: 'd1', seq: 1, t: 10 });
      if (last.type !== 'pose') throw new Error('expected pose');
      const { x, y, z, w } = poses[1]!.quaternion;
      expect(last.q).toEqual([x, y, z, w]);
      expect(last.euler.yaw).toBeCloseTo(poses[1]!.euler.yaw, 9);
    });

    it('tells viewers when a device disconnects', async () => {
      const { client, received } = await withViewer();
      client.send(json.encode(frame('d1', 0, 0)));
      client.close();
      expect(received.at(-1)).toEqual({ v: VIEWER_PROTOCOL_VERSION, type: 'disconnect', deviceId: 'd1' });
    });

    it('stops relaying to a viewer whose connection closed, and never treats it as a device', async () => {
      const { server, client, viewer, received } = await withViewer();
      const connects: string[] = [];
      server.on('connect', (id) => connects.push(id));
      viewer.close();
      client.send(json.encode(frame('d1', 0, 0)));
      expect(received).toHaveLength(0);
      expect(connects).toEqual(['d1']);
    });

    it('does not relay to connections that never subscribed', async () => {
      const { hub, client } = await setup();
      const other = hub.createClientTransport();
      const got: WireData[] = [];
      other.onMessage((d) => got.push(d));
      await other.connect();
      client.send(json.encode(frame('d1', 0, 0)));
      expect(got).toEqual([]);
    });

    it('reports a pose frame sent by a viewer and a subscribe sent by a device as errors', async () => {
      const { server, client, viewer } = await withViewer();
      const errors: Array<[unknown, string]> = [];
      const poses: Pose[] = [];
      server.on('error', (e, id) => errors.push([e, id]));
      server.on('pose', (p) => poses.push(p));
      viewer.send(json.encode(frame('v1', 0, 0)));
      client.send(json.encode(frame('d1', 0, 0)));
      client.send(subscribe);
      expect(poses.map((p) => p.deviceId)).toEqual(['d1']);
      expect(errors).toHaveLength(2);
      expect(String(errors[0]![0])).toMatch(/viewer/i);
      expect(String(errors[1]![0])).toMatch(/device "d1"/);
    });

    it('reports malformed viewer messages as errors', async () => {
      const { server, client } = await setup();
      const errors: unknown[] = [];
      server.on('error', (e) => errors.push(e));
      client.send(JSON.stringify({ v: 99, type: 'subscribe' }));
      expect(errors).toHaveLength(1);
      expect((errors[0] as Error).name).toBe('InvalidViewerMessageError');
    });

    it('emits subscribe when a connection becomes a viewer', async () => {
      const { hub, server } = await setup();
      const subs: string[] = [];
      server.on('subscribe', (id) => subs.push(id));
      const viewer = hub.createClientTransport();
      await viewer.connect();
      viewer.send(subscribe);
      expect(subs).toEqual(['mem-2']);
    });

    it('lets the embedder refuse viewers', async () => {
      const hub = new InMemoryTransportHub();
      const asked: string[] = [];
      const server = new PoseServer({
        transport: hub.server,
        codec: 'auto',
        viewers: (connection) => {
          asked.push(connection.id);
          return false;
        },
      });
      const errors: unknown[] = [];
      server.on('error', (e) => errors.push(e));
      await server.start();
      const client = hub.createClientTransport();
      await client.connect();
      const viewer = hub.createClientTransport();
      const got: WireData[] = [];
      viewer.onMessage((d) => got.push(d));
      await viewer.connect();
      viewer.send(subscribe);
      client.send(json.encode(frame('d1', 0, 0)));
      expect(asked).toEqual(['mem-2']);
      expect(got).toEqual([]);
      expect(String(errors[0])).toMatch(/refused/);
    });

    it('disables the relay entirely with viewers: false', async () => {
      const hub = new InMemoryTransportHub();
      const server = new PoseServer({ transport: hub.server, codec: 'auto', viewers: false });
      const errors: unknown[] = [];
      const subs: string[] = [];
      server.on('error', (e) => errors.push(e));
      server.on('subscribe', (id) => subs.push(id));
      await server.start();
      const viewer = hub.createClientTransport();
      const got: WireData[] = [];
      viewer.onMessage((d) => got.push(d));
      await viewer.connect();
      viewer.send(subscribe);
      const device = hub.createClientTransport();
      await device.connect();
      device.send(json.encode(frame('d1', 0, 0)));
      expect(errors).toHaveLength(1);
      expect(subs).toEqual([]);
      expect(got).toEqual([]);
    });

    it('fails closed when the viewers predicate throws', async () => {
      const hub = new InMemoryTransportHub();
      const boom = new Error('policy broke');
      const server = new PoseServer({
        transport: hub.server,
        codec: 'auto',
        viewers: () => {
          throw boom;
        },
      });
      const errors: unknown[] = [];
      server.on('error', (e) => errors.push(e));
      await server.start();
      const viewer = hub.createClientTransport();
      const got: WireData[] = [];
      viewer.onMessage((d) => got.push(d));
      await viewer.connect();
      viewer.send(subscribe);
      const device = hub.createClientTransport();
      await device.connect();
      device.send(json.encode(frame('d1', 0, 0)));
      expect(errors[0]).toBe(boom); // the predicate's own error, then the refusal
      expect(String(errors[1])).toMatch(/refused/);
      expect(got).toEqual([]);
    });
  });
});
