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
  it('wires provider -> filter -> codec -> websocket', async () => {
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

describe('resolveProvider', () => {
  it('auto prefers the Generic Sensor API, then DeviceMotion', () => {
    const both = { Accelerometer: class {}, Gyroscope: class {}, DeviceMotionEvent: class {} };
    expect(resolveProvider('auto', undefined, both)).toBeInstanceOf(GenericSensorProvider);
    expect(resolveProvider('auto', undefined, { DeviceMotionEvent: class {} })).toBeInstanceOf(DeviceMotionProvider);
  });

  it('auto throws when nothing is supported', () => {
    expect(() => resolveProvider('auto', undefined, {})).toThrow(/no supported sensor api/i);
  });

  it('forwards the DeviceMotion axis convention (default auto -> w3c off iOS)', () => {
    const scope = { DeviceMotionEvent: class {} };
    expect((resolveProvider('auto', undefined, scope) as DeviceMotionProvider).convention).toBe('w3c');
    expect((resolveProvider('auto', undefined, scope, 'ios') as DeviceMotionProvider).convention).toBe('ios');
    expect((resolveProvider('devicemotion', undefined, {}, 'ios') as DeviceMotionProvider).convention).toBe('ios');
  });

  it('honours explicit choices and forwards the frequency', () => {
    expect(resolveProvider('devicemotion', undefined, {})).toBeInstanceOf(DeviceMotionProvider);
    expect(resolveProvider('generic', 30, {})).toBeInstanceOf(GenericSensorProvider);
  });
});
