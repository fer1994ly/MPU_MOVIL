import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { BinaryCodec, JsonCodec, type FrameCodec, type ClientTransport } from '@mpu-movil/core';
import {
  MadgwickFilter,
  PoseTracker,
  WebSocketClientTransport,
  ZuptMotionEstimator,
  type WebSocketConstructor,
} from '../../client/src';
import { FakeSensorProvider } from '../../client/src/testing/fakes';
import { InMemoryTransportHub } from './adapters/in-memory';
import { WsServerTransport } from './adapters/ws-server-transport';
import { PoseServer } from './app/pose-server';
import type { Pose } from './domain/pose';

const G = 9.81;
const DT_MS = 10;
const yawRateDegPerSec = 90;
const yawRateRad = (yawRateDegPerSec * Math.PI) / 180;

/** Phone lying flat, screen up, rotating about the vertical axis at a constant rate. */
const flatSample = (i: number, rotating: boolean) => ({
  t: 1000 + i * DT_MS,
  gyro: { x: 0, y: 0, z: rotating ? yawRateRad : 0 },
  accel: { x: 0, y: 0, z: G },
});

function feed(provider: FakeSensorProvider, count: number, rotating: boolean, from = 0): void {
  for (let i = from; i < from + count; i++) provider.push(flatSample(i, rotating));
}

async function until(cond: () => boolean, ms = 3000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('timed out waiting for frames');
    await new Promise((r) => setTimeout(r, 5));
  }
}

function makeTracker(transport: ClientTransport, codec: FrameCodec, provider: FakeSensorProvider) {
  let now = 0;
  return new PoseTracker({
    provider,
    filter: new MadgwickFilter(),
    estimator: new ZuptMotionEstimator(),
    codec,
    transport,
    deviceId: 'phone-1',
    sendRateHz: 1000,
    clock: () => (now += DT_MS), // deterministic: advances 10 ms per call, never throttles at 1000 Hz
  });
}

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

function expectYawRotation(poses: Pose[]): void {
  const first = poses[0]!;
  const last = poses.at(-1)!;
  const expectedYaw = (yawRateDegPerSec * (last.t - first.t)) / 1000;
  expect(expectedYaw).toBeGreaterThan(80); // sanity: the script actually rotates ~90 deg
  expect(last.euler.yaw).toBeCloseTo(expectedYaw, 0);
  expect(Math.abs(last.euler.pitch)).toBeLessThan(1);
  expect(Math.abs(last.euler.roll)).toBeLessThan(1);
  // Device +Y rotated counter-clockwise by yaw about world Z.
  const rad = (last.euler.yaw * Math.PI) / 180;
  expect(last.forward.x).toBeCloseTo(-Math.sin(rad), 2);
  expect(last.forward.y).toBeCloseTo(Math.cos(rad), 2);
  expect(last.up.z).toBeCloseTo(1, 2);
  expect(last.angularVelocityDegPerSec).toBeCloseTo(yawRateDegPerSec, 0);
}

describe('client -> server integration (in memory)', () => {
  async function setup(codec: FrameCodec) {
    const hub = new InMemoryTransportHub();
    const server = new PoseServer({ transport: hub.server, codec: 'auto' });
    const poses: Pose[] = [];
    server.on('pose', (p) => poses.push(p));
    await server.start();
    const provider = new FakeSensorProvider();
    const tracker = makeTracker(hub.createClientTransport(), codec, provider);
    await tracker.start();
    cleanups.push(() => tracker.stop());
    return { server, provider, poses };
  }

  it('delivers the scripted yaw rotation and forward vector to the server (JSON)', async () => {
    const { provider, poses } = await setup(new JsonCodec());
    feed(provider, 101, true);
    expect(poses.length).toBe(101);
    expectYawRotation(poses);
  });

  it('delivers the same pose over the binary codec', async () => {
    const { provider, poses } = await setup(new BinaryCodec());
    feed(provider, 101, true);
    expectYawRotation(poses);
  });

  it('reports stationary when the phone is still and not stationary while rotating', async () => {
    const { provider, poses } = await setup(new JsonCodec());
    feed(provider, 150, false);
    expect(poses.at(-1)!.stationary).toBe(true);
    expect(Math.abs(poses.at(-1)!.euler.yaw)).toBeLessThan(1);
    feed(provider, 60, true, 150);
    expect(poses.at(-1)!.stationary).toBe(false);
  });

  it('applies server-side calibration to subsequent poses', async () => {
    const { server, provider, poses } = await setup(new JsonCodec());
    feed(provider, 51, true);
    const session = server.getSession('phone-1')!;
    const before = poses.at(-1)!.euler.yaw;
    expect(before).toBeGreaterThan(40);
    session.setReference();
    feed(provider, 1, true, 51);
    expect(Math.abs(poses.at(-1)!.euler.yaw)).toBeLessThan(2);
  });
});

describe('client -> server integration (real WebSocket, binary codec)', () => {
  it('streams poses from a WebSocketClientTransport into the PoseServer', async () => {
    const transport = new WsServerTransport({ port: 0, path: '/pose' });
    const server = new PoseServer({ transport, codec: 'auto' });
    const poses: Pose[] = [];
    server.on('pose', (p) => poses.push(p));
    const errors: unknown[] = [];
    server.on('error', (e) => errors.push(e));
    await server.start();
    cleanups.push(() => server.stop());

    const client = new WebSocketClientTransport({
      url: `ws://127.0.0.1:${transport.port}/pose`,
      webSocket: WebSocket as unknown as WebSocketConstructor,
      reconnect: false,
    });
    const provider = new FakeSensorProvider();
    let open = false;
    client.onStatus((status) => (open = status === 'open'));
    const tracker = makeTracker(client, new BinaryCodec(), provider);
    await tracker.start();
    cleanups.push(() => tracker.stop());
    await until(() => open);

    feed(provider, 101, true);
    await until(() => poses.length === 101);
    expect(errors).toEqual([]);
    expectYawRotation(poses);
  });
});
