import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { BinaryCodec, JsonCodec, type PoseFrame } from '@mpu-movil/core';
import { createPoseServer } from './factory';
import type { Pose } from '@mpu-movil/server';

const frame: PoseFrame = {
  v: 2,
  deviceId: 'phone',
  seq: 0,
  t: 0,
  q: [0, 0, 0, 1],
};

const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (stops.length) await stops.pop()!();
});

describe('createPoseServer', () => {
  it('serves poses over WebSocket for both JSON and binary clients', async () => {
    const server = createPoseServer({ port: 0, path: '/pose' });
    stops.push(() => server.stop());
    const poses: Pose[] = [];
    server.on('pose', (p) => poses.push(p));
    await server.start();
    const port = server.port;
    expect(port).toBeGreaterThan(0);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/pose`);
    await new Promise<void>((r) => ws.once('open', () => r()));
    ws.send(new JsonCodec().encode(frame) as string);
    ws.send(Buffer.from(new BinaryCodec().encode({ ...frame, seq: 1 }) as Uint8Array));
    const start = Date.now();
    while (poses.length < 2 && Date.now() - start < 3000) await new Promise((r) => setTimeout(r, 5));
    ws.close();
    expect(poses.map((p) => p.seq)).toEqual([0, 1]);
  });
});
