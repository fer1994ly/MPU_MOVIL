import { afterEach, describe, expect, it } from 'vitest';
import { BinaryCodec, JsonCodec, type FrameCodec } from '@mpu-movil/core';
import { MadgwickFilter, PoseTracker, PoseViewer, type ViewerPose } from '@mpu-movil/client';
import { PoseServer, type Pose } from '@mpu-movil/server';
import { FakeSensorProvider } from '../../client/src/testing/fakes';
import { SupabaseClientTransport } from './supabase-client-transport';
import { SupabaseServerTransport } from './supabase-server-transport';
import { FakeRealtime } from './testing/fake-realtime';

const ROOM = 'pose-room';
const G = 9.81;
const DT_MS = 10;
const yawRateDegPerSec = 90;
const yawRateRad = (yawRateDegPerSec * Math.PI) / 180;

/** Phone lying flat, screen up, rotating about the vertical axis at a constant rate. */
function feed(provider: FakeSensorProvider, count: number): void {
  for (let i = 0; i < count; i++) {
    provider.push({ t: 1000 + i * DT_MS, gyro: { x: 0, y: 0, z: yawRateRad }, accel: { x: 0, y: 0, z: G } });
  }
}

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function setup(codec: FrameCodec) {
  const broker = new FakeRealtime();
  const server = new PoseServer({
    transport: new SupabaseServerTransport({ client: broker.createClient(), channel: ROOM }),
    codec: 'auto',
  });
  const poses: Pose[] = [];
  const errors: unknown[] = [];
  const disconnects: string[] = [];
  server.on('pose', (p) => poses.push(p));
  server.on('error', (e) => errors.push(e));
  server.on('disconnect', (id) => disconnects.push(id));
  await server.start();
  cleanups.push(() => server.stop());

  const viewer = new PoseViewer({
    transport: new SupabaseClientTransport({ client: broker.createClient(), channel: ROOM, clientId: 'pc' }),
  });
  const seen: ViewerPose[] = [];
  const gone: string[] = [];
  viewer.on('pose', (p) => seen.push(p));
  viewer.on('disconnect', (id) => gone.push(id));
  await viewer.start();
  cleanups.push(() => viewer.stop());

  const phone = broker.createClient();
  const provider = new FakeSensorProvider();
  let now = 0;
  const tracker = new PoseTracker({
    provider,
    filter: new MadgwickFilter(),
    codec,
    transport: new SupabaseClientTransport({ client: phone, channel: ROOM, clientId: 'phone' }),
    deviceId: 'phone-1',
    sendRateHz: 1000,
    clock: () => (now += DT_MS), // deterministic: never throttles at 1000 Hz
  });
  await tracker.start();
  cleanups.push(() => tracker.stop());
  return { broker, phone, provider, tracker, poses, errors, disconnects, seen, gone };
}

describe('tracker -> server -> viewer over Supabase Realtime (fake broker)', () => {
  it.each([
    ['JSON', new JsonCodec()],
    ['binary', new BinaryCodec()],
  ])('relays every %s frame as a pose to the server and the viewer', async (_, codec) => {
    const { broker, provider, poses, errors, seen } = await setup(codec);
    feed(provider, 101);
    expect(errors).toEqual([]);
    expect(poses).toHaveLength(101);
    const last = poses.at(-1)!;
    expect(last.euler.yaw).toBeCloseTo((yawRateDegPerSec * (last.t - poses[0]!.t)) / 1000, 0);
    expect(seen).toHaveLength(101);
    expect(seen.at(-1)!.euler.yaw).toBeCloseTo(last.euler.yaw, 9);
    expect(seen.at(-1)!.seq).toBe(last.seq);
    const frames = broker.sentEvents('c2s').filter((s) => (s.payload as { from: string }).from === 'phone');
    expect(frames).toHaveLength(101);
    expect(frames.every((s) => ('bytes' in (s.payload as object)) === (codec instanceof BinaryCodec))).toBe(true);
  });

  it('tells the viewer when the tracker stops', async () => {
    const { provider, tracker, gone, disconnects } = await setup(new JsonCodec());
    feed(provider, 3);
    await tracker.stop();
    expect(disconnects).toEqual(['phone-1']);
    expect(gone).toEqual(['phone-1']);
  });

  it('tells the viewer when the phone drops off the network without saying bye', async () => {
    const { broker, phone, provider, gone } = await setup(new JsonCodec());
    feed(provider, 3);
    phone.drop();
    expect(broker.sentEvents('bye')).toEqual([]);
    expect(gone).toEqual(['phone-1']);
  });
});
