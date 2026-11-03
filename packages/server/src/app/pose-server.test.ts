import { describe, expect, it } from 'vitest';
import { BinaryCodec, JsonCodec, fromAxisAngle, type PoseFrame } from '@mpu-movil/core';
import { InMemoryTransportHub } from '../adapters/in-memory';
import type { Pose } from '../domain/pose';
import { PoseServer } from './pose-server';

const Z = { x: 0, y: 0, z: 1 };
const deg = (d: number) => (d * Math.PI) / 180;
const frame = (deviceId: string, seq: number, yawDeg: number): PoseFrame => {
  const q = fromAxisAngle(Z, deg(yawDeg));
  return {
    v: 1,
    deviceId,
    seq,
    t: seq * 10,
    q: [q.x, q.y, q.z, q.w],
    linAcc: [0, 0, 0],
    vel: [0, 0, 0],
    disp: [0, 0, 0],
    stationary: true,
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
});
