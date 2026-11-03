import { describe, expect, it, vi } from 'vitest';
import { BinaryCodec, JsonCodec } from '@mpu-movil/core';
import { createBrowserTracker, resolveProvider } from './factory';
import { DeviceMotionProvider, GenericSensorProvider } from './providers';
import { FakeSensorProvider } from './testing/fakes';

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  binaryType = '';
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: (() => void) | null = null;
  constructor(public readonly url: string) {
    FakeWebSocket.instances.push(this);
  }
  send(d: unknown) {
    this.sent.push(d);
  }
  close() {}
}

describe('createBrowserTracker', () => {
  it('wires provider -> filter -> estimator -> codec -> websocket', async () => {
    FakeWebSocket.instances = [];
    const provider = new FakeSensorProvider();
    const tracker = createBrowserTracker({
      url: 'ws://localhost:8080',
      deviceId: 'phone-1',
      provider,
      codec: 'json',
      sendRateHz: 1000,
      webSocket: FakeWebSocket as never,
    });
    const started = tracker.start();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws = FakeWebSocket.instances[0]!;
    ws.readyState = 1;
    ws.onopen?.();
    await started;
    expect(ws.url).toBe('ws://localhost:8080');
    for (let i = 0; i < 3; i++) {
      provider.push({ t: i * 10, gyro: { x: 0, y: 0, z: 0 }, accel: { x: 0, y: 0, z: 9.80665 } });
    }
    expect(ws.sent.length).toBeGreaterThan(0);
    const frame = new JsonCodec().decode(ws.sent[0] as string);
    expect(frame.deviceId).toBe('phone-1');
    expect(frame.q[3]).toBeCloseTo(1, 6); // flat phone -> identity
  });

  it('supports the binary codec and the complementary filter', async () => {
    FakeWebSocket.instances = [];
    const provider = new FakeSensorProvider();
    const tracker = createBrowserTracker({
      url: 'ws://x',
      provider,
      codec: 'binary',
      filter: 'complementary',
      sendRateHz: 1000,
      webSocket: FakeWebSocket as never,
    });
    const started = tracker.start();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws = FakeWebSocket.instances[0]!;
    ws.readyState = 1;
    ws.onopen?.();
    await started;
    provider.push({ t: 0, gyro: { x: 0, y: 0, z: 0 }, accel: { x: 0, y: 0, z: 9.80665 } });
    expect(ws.sent[0]).toBeInstanceOf(Uint8Array);
    const frame = new BinaryCodec().decode(ws.sent[0] as Uint8Array);
    expect(frame.deviceId.length).toBeGreaterThan(0); // generated default id
  });
});

describe('createBrowserTracker motion option', () => {
  const startWith = async (motion: Parameters<typeof createBrowserTracker>[0]['motion']) => {
    FakeWebSocket.instances = [];
    const provider = new FakeSensorProvider();
    const tracker = createBrowserTracker({
      url: 'ws://x',
      provider,
      sendRateHz: 1000,
      webSocket: FakeWebSocket as never,
      ...(motion ? { motion } : {}),
    });
    const started = tracker.start();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws = FakeWebSocket.instances[0]!;
    ws.readyState = 1;
    ws.onopen?.();
    await started;
    return { provider, ws };
  };

  it('uses a custom MotionEstimator instance', async () => {
    const estimator = {
      update: () => ({
        linearAcceleration: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        displacement: { x: 1, y: 2, z: 3 },
        stationary: false,
      }),
      reset: () => {},
    };
    const { provider, ws } = await startWith(estimator);
    provider.push({ t: 0, gyro: { x: 0, y: 0, z: 0 }, accel: { x: 0, y: 0, z: 9.80665 } });
    expect(new JsonCodec().decode(ws.sent[0] as string).disp).toEqual([1, 2, 3]);
  });

  it('forwards ZUPT options to the default estimator', async () => {
    // A 1 m/s² push along device X for 200 ms, then rest: with an immediate reset the
    // displacement must be back to zero once the phone is stationary long enough.
    const { provider, ws } = await startWith({ resetDisplacementAfterMs: 0 });
    let t = 0;
    for (; t < 200; t += 10) provider.push({ t, gyro: { x: 0, y: 0, z: 0 }, accel: { x: 1, y: 0, z: 9.80665 } });
    for (; t < 600; t += 10) provider.push({ t, gyro: { x: 0, y: 0, z: 0 }, accel: { x: 0, y: 0, z: 9.80665 } });
    // The tracker throttles on the wall clock: let it elapse so the final sample is actually sent.
    await new Promise((resolve) => setTimeout(resolve, 5));
    provider.push({ t, gyro: { x: 0, y: 0, z: 0 }, accel: { x: 0, y: 0, z: 9.80665 } });
    const last = new JsonCodec().decode(ws.sent.at(-1) as string);
    expect(last.stationary).toBe(true);
    expect(last.disp).toEqual([0, 0, 0]);
  });
});

describe('resolveProvider', () => {
  it('auto prefers the Generic Sensor API, then DeviceMotion', () => {
    const both = { Accelerometer: class {}, Gyroscope: class {}, DeviceMotionEvent: class {} };
    expect(resolveProvider('auto', undefined, both)).toBeInstanceOf(GenericSensorProvider);
    expect(resolveProvider('auto', undefined, { DeviceMotionEvent: class {} })).toBeInstanceOf(DeviceMotionProvider);
  });

  it('auto throws when nothing is supported', () => {
    expect(() => resolveProvider('auto', undefined, {})).toThrow(/no supported sensor api/i);
  });

  it('honours explicit choices and forwards the frequency', () => {
    expect(resolveProvider('devicemotion', undefined, {})).toBeInstanceOf(DeviceMotionProvider);
    expect(resolveProvider('generic', 30, {})).toBeInstanceOf(GenericSensorProvider);
  });
});
