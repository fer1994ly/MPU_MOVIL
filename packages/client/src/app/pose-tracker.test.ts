import { describe, expect, it } from 'vitest';
import {
  JsonCodec,
  angleBetween,
  fromEuler,
  identity,
  type ImuSample,
  type OrientationFilter,
  type PoseFrame,
  type Quaternion,
} from '@mpu-movil/core';
import { FakeClientTransport, FakeSensorProvider } from '../testing/fakes';
import { PermissionDeniedError, PoseTracker } from './pose-tracker';

class ScriptedFilter implements OrientationFilter {
  q: Quaternion = identity();
  update(): Quaternion {
    return this.q;
  }
  reset(): void {
    this.q = identity();
  }
}

const sample = (t: number): ImuSample => ({
  t,
  gyro: { x: 0, y: 0, z: 0 },
  accel: { x: 0, y: 0, z: 9.8 },
});

const setup = (over: { sendRateHz?: number } = {}) => {
  const provider = new FakeSensorProvider();
  const transport = new FakeClientTransport();
  const filter = new ScriptedFilter();
  let now = 0;
  const codec = new JsonCodec();
  const tracker = new PoseTracker({
    provider,
    filter,
    codec,
    transport,
    deviceId: 'dev-1',
    clock: () => now,
    ...over,
  });
  const advance = (ms: number) => {
    now += ms;
  };
  const frames = () => transport.sent.map((d) => codec.decode(d));
  return { provider, transport, filter, tracker, advance, frames };
};

describe('PoseTracker', () => {
  it('start() requests permission, connects the transport and starts the provider', async () => {
    const { tracker, provider, transport } = setup();
    await tracker.start();
    expect(transport.connectCalls).toBe(1);
    expect(provider.started).toBe(true);
  });

  it('throws PermissionDeniedError when permission is refused, without connecting', async () => {
    const { tracker, provider, transport } = setup();
    provider.permission = false;
    await expect(tracker.start()).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(transport.connectCalls).toBe(0);
    expect(provider.started).toBe(false);
  });

  it('sends frames with incrementing seq, the device id and the sample timestamp', async () => {
    const { tracker, provider, advance, frames } = setup({ sendRateHz: 1000 });
    await tracker.start();
    for (let i = 0; i < 3; i++) {
      advance(10);
      provider.push(sample(1000 + i));
    }
    const f = frames();
    expect(f.map((x: PoseFrame) => x.seq)).toEqual([0, 1, 2]);
    expect(f[0]!.deviceId).toBe('dev-1');
    expect(f[2]!.t).toBe(1002);
    expect(Object.keys(f[0]!).sort()).toEqual(['deviceId', 'q', 'seq', 't', 'v']);
  });

  it('throttles sending to sendRateHz', async () => {
    const { tracker, provider, advance, frames } = setup({ sendRateHz: 10 }); // every 100 ms
    await tracker.start();
    for (let i = 0; i < 100; i++) {
      advance(10); // 100 Hz samples for 1 s
      provider.push(sample(i * 10));
    }
    expect(frames().length).toBe(10);
  });

  it('defaults to 30 Hz', async () => {
    const { tracker, provider, advance, frames } = setup();
    await tracker.start();
    for (let i = 0; i < 200; i++) {
      advance(10);
      provider.push(sample(i * 10));
    }
    const n = frames().length;
    // 2 s of 100 Hz samples at 30 Hz: 33.3 ms is not a multiple of 10 ms -> one frame every 40 ms
    expect(n).toBeGreaterThanOrEqual(49);
    expect(n).toBeLessThanOrEqual(51);
  });

  it('drops frames while the transport is not open and keeps seq contiguous', async () => {
    const { tracker, provider, transport, advance, frames } = setup({ sendRateHz: 1000 });
    await tracker.start();
    advance(10);
    provider.push(sample(0));
    transport.setStatus('closed');
    for (let i = 1; i <= 5; i++) {
      advance(10);
      provider.push(sample(i));
    }
    expect(frames().length).toBe(1);
    transport.setStatus('open');
    advance(10);
    provider.push(sample(6));
    expect(frames().map((f) => f.seq)).toEqual([0, 1]);
  });

  it('calibrate() makes the following orientation relative to the reference', async () => {
    const { tracker, provider, filter, advance, frames } = setup({ sendRateHz: 1000 });
    await tracker.start();
    filter.q = fromEuler({ yaw: 1, pitch: 0.2, roll: 0 });
    advance(10);
    provider.push(sample(0));
    const before = frames()[0]!.q;
    expect(angleBetween({ x: before[0], y: before[1], z: before[2], w: before[3] }, identity())).toBeGreaterThan(0.5);

    expect(tracker.calibrate()).toBe(true);
    advance(10);
    provider.push(sample(10));
    const after = frames()[1]!.q;
    expect(angleBetween({ x: after[0], y: after[1], z: after[2], w: after[3] }, identity())).toBeLessThan(1e-6);

    // Rotating further is reported relative to the reference.
    filter.q = fromEuler({ yaw: 1.5, pitch: 0.2, roll: 0 });
    advance(10);
    provider.push(sample(20));
    const rel = frames()[2]!.q;
    expect(angleBetween({ x: rel[0], y: rel[1], z: rel[2], w: rel[3] }, identity())).toBeCloseTo(0.5, 2);
  });

  it('calibrate() returns false before any sample was seen', async () => {
    const { tracker } = setup();
    await tracker.start();
    expect(tracker.calibrate()).toBe(false);
  });

  it('notifies local pose and status listeners and supports unsubscribe', async () => {
    const { tracker, provider, transport, advance } = setup();
    const poses: unknown[] = [];
    const statuses: string[] = [];
    const offPose = tracker.on('pose', (p) => poses.push(p));
    tracker.on('status', (s) => statuses.push(s));
    await tracker.start();
    advance(10);
    provider.push(sample(0));
    expect(poses).toHaveLength(1);
    expect(statuses).toContain('open');
    offPose();
    provider.push(sample(1));
    expect(poses).toHaveLength(1);
    transport.setStatus('error');
    expect(statuses.at(-1)).toBe('error');
  });

  it('stop() unsubscribes from the provider, stops it and closes the transport', async () => {
    const { tracker, provider, transport, advance, frames } = setup({ sendRateHz: 1000 });
    await tracker.start();
    await tracker.stop();
    expect(provider.started).toBe(false);
    expect(transport.closeCalls).toBe(1);
    advance(10);
    provider.push(sample(0));
    expect(frames()).toHaveLength(0);
  });

  it('reports encode/transport failures through the error listener instead of throwing', async () => {
    const { tracker, provider, transport, advance } = setup({ sendRateHz: 1000 });
    const errors: unknown[] = [];
    tracker.on('error', (e) => errors.push(e));
    await tracker.start();
    transport.send = () => {
      throw new Error('boom');
    };
    advance(10);
    expect(() => provider.push(sample(0))).not.toThrow();
    expect(errors).toHaveLength(1);
  });

  describe('magnetometer flag', () => {
    const run = async (s: ImuSample) => {
      const { tracker, provider } = setup();
      const poses: Array<{ magnetometer: boolean }> = [];
      tracker.on('pose', (p) => poses.push(p));
      await tracker.start();
      provider.push(s);
      return poses;
    };

    it('is true when the sample carries a usable mag vector', async () => {
      expect(await run({ ...sample(1), mag: { x: 20, y: 0, z: -40 } })).toEqual([
        expect.objectContaining({ magnetometer: true }),
      ]);
    });

    it('is false when mag is absent, zero or non-finite', async () => {
      expect((await run(sample(1)))[0]!.magnetometer).toBe(false);
      expect((await run({ ...sample(1), mag: { x: 0, y: 0, z: 0 } }))[0]!.magnetometer).toBe(false);
      expect((await run({ ...sample(1), mag: { x: NaN, y: 1, z: 0 } }))[0]!.magnetometer).toBe(false);
    });
  });
});
