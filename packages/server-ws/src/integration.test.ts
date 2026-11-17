import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { BinaryCodec, JsonCodec, type FrameCodec, type ClientTransport } from '@mpu-movil/core';
import {
  MadgwickFilter,
  PoseTracker,
  PoseViewer,
  type ViewerPose,
  WebSocketClientTransport,
  type WebSocketConstructor,
} from '@mpu-movil/client';
import { FakeSensorProvider } from '../../client/src/testing/fakes';
import { InMemoryTransportHub, PoseServer, type Pose } from '@mpu-movil/server';
import { WsServerTransport } from './ws-server-transport';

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

  it('keeps yaw near zero while the phone is still', async () => {
    const { provider, poses } = await setup(new JsonCodec());
    feed(provider, 150, false);
    expect(Math.abs(poses.at(-1)!.euler.yaw)).toBeLessThan(1);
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

describe('tracker -> server -> viewer integration', () => {
  it('mirrors the phone pose on a viewer in memory', async () => {
    const hub = new InMemoryTransportHub();
    const server = new PoseServer({ transport: hub.server, codec: 'auto' });
    const poses: Pose[] = [];
    server.on('pose', (p) => poses.push(p));
    await server.start();
    const viewer = new PoseViewer({ transport: hub.createClientTransport() });
    const seen: ViewerPose[] = [];
    const gone: string[] = [];
    viewer.on('pose', (p) => seen.push(p));
    viewer.on('disconnect', (id) => gone.push(id));
    await viewer.start();
    const provider = new FakeSensorProvider();
    const tracker = makeTracker(hub.createClientTransport(), new JsonCodec(), provider);
    await tracker.start();

    feed(provider, 101, true);
    expect(seen).toHaveLength(101);
    expect(seen.at(-1)!.euler.yaw).toBeCloseTo(poses.at(-1)!.euler.yaw, 9);
    expect(viewer.getDevice('phone-1')?.seq).toBe(poses.at(-1)!.seq);
    tracker.stop();
    expect(gone).toEqual(['phone-1']);
    viewer.stop();
  });

  it('mirrors the phone pose on a viewer over real WebSockets (binary phone, JSON viewer)', async () => {
    const transport = new WsServerTransport({ port: 0, path: '/pose' });
    const server = new PoseServer({ transport, codec: 'auto' });
    const poses: Pose[] = [];
    server.on('pose', (p) => poses.push(p));
    await server.start();
    cleanups.push(() => server.stop());
    const url = `ws://127.0.0.1:${transport.port}/pose`;
    const ws = WebSocket as unknown as WebSocketConstructor;

    const viewer = new PoseViewer({ transport: new WebSocketClientTransport({ url, webSocket: ws, reconnect: false }) });
    const seen: ViewerPose[] = [];
    viewer.on('pose', (p) => seen.push(p));
    let viewerOpen = false;
    viewer.on('status', (s) => (viewerOpen = s === 'open'));
    await viewer.start();
    cleanups.push(() => viewer.stop());
    await until(() => viewerOpen);

    const client = new WebSocketClientTransport({ url, webSocket: ws, reconnect: false });
    let open = false;
    client.onStatus((status) => (open = status === 'open'));
    const provider = new FakeSensorProvider();
    const tracker = makeTracker(client, new BinaryCodec(), provider);
    await tracker.start();
    cleanups.push(() => tracker.stop());
    await until(() => open);
    await new Promise((r) => setTimeout(r, 20)); // let the server register the viewer's subscribe

    feed(provider, 101, true);
    await until(() => seen.length === 101);
    expect(seen.at(-1)!.euler.yaw).toBeCloseTo(poses.at(-1)!.euler.yaw, 9);
  });
});
