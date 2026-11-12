import { describe, expect, it, vi } from 'vitest';
import type { ImuSample } from '@mpu-movil/core';
import { DeviceMotionProvider } from './device-motion-provider';
import { GenericSensorProvider } from './generic-sensor-provider';
import { isDeviceMotionSupported, isGenericSensorSupported } from './support';

class FakeTarget {
  readonly listeners = new Map<string, Set<(e: unknown) => void>>();
  addEventListener(type: string, l: (e: unknown) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(l);
  }
  removeEventListener(type: string, l: (e: unknown) => void) {
    this.listeners.get(type)?.delete(l);
  }
  emit(type: string, event: unknown) {
    this.listeners.get(type)?.forEach((l) => l(event));
  }
  count(type: string) {
    return this.listeners.get(type)?.size ?? 0;
  }
}

describe('DeviceMotionProvider', () => {
  const motion = (over: Record<string, unknown> = {}) => ({
    accelerationIncludingGravity: { x: 1, y: 2, z: 9.8 },
    rotationRate: { alpha: 180, beta: 90, gamma: 45 },
    timeStamp: 1234,
    ...over,
  });

  it('maps W3C device-frame values to an ImuSample (deg/s -> rad/s, alpha->z, beta->x, gamma->y)', async () => {
    const target = new FakeTarget();
    const provider = new DeviceMotionProvider({ target });
    const samples: ImuSample[] = [];
    provider.onSample((s) => samples.push(s));
    await provider.start();
    target.emit('devicemotion', motion());
    expect(samples).toHaveLength(1);
    const s = samples[0]!;
    expect(s.t).toBe(1234);
    expect(s.accel).toEqual({ x: 1, y: 2, z: 9.8 });
    expect(s.gyro.z).toBeCloseTo(Math.PI, 9);
    expect(s.gyro.x).toBeCloseTo(Math.PI / 2, 9);
    expect(s.gyro.y).toBeCloseTo(Math.PI / 4, 9);
  });

  it('falls back to the injected clock when the event has no timeStamp', async () => {
    const target = new FakeTarget();
    const provider = new DeviceMotionProvider({ target, now: () => 777 });
    const samples: ImuSample[] = [];
    provider.onSample((s) => samples.push(s));
    await provider.start();
    target.emit('devicemotion', motion({ timeStamp: undefined }));
    expect(samples[0]!.t).toBe(777);
  });

  it('skips events without usable acceleration or rotation data', async () => {
    const target = new FakeTarget();
    const provider = new DeviceMotionProvider({ target });
    const cb = vi.fn();
    provider.onSample(cb);
    await provider.start();
    target.emit('devicemotion', motion({ accelerationIncludingGravity: null }));
    target.emit('devicemotion', motion({ rotationRate: null }));
    target.emit('devicemotion', motion({ rotationRate: { alpha: null, beta: 1, gamma: 1 } }));
    expect(cb).not.toHaveBeenCalled();
  });

  it('stop() removes the listener and unsubscribe works', async () => {
    const target = new FakeTarget();
    const provider = new DeviceMotionProvider({ target });
    const cb = vi.fn();
    const off = provider.onSample(cb);
    await provider.start();
    expect(target.count('devicemotion')).toBe(1);
    off();
    target.emit('devicemotion', motion());
    expect(cb).not.toHaveBeenCalled();
    provider.stop();
    expect(target.count('devicemotion')).toBe(0);
  });

  it('start() twice does not double-subscribe', async () => {
    const target = new FakeTarget();
    const provider = new DeviceMotionProvider({ target });
    await provider.start();
    await provider.start();
    expect(target.count('devicemotion')).toBe(1);
  });

  describe('requestPermission', () => {
    it('returns false when DeviceMotionEvent is unsupported', async () => {
      const provider = new DeviceMotionProvider({ target: new FakeTarget(), motionEvent: undefined });
      expect(await provider.requestPermission()).toBe(false);
    });

    it('returns true when the API exists without a permission prompt', async () => {
      const provider = new DeviceMotionProvider({ target: new FakeTarget(), motionEvent: {} });
      expect(await provider.requestPermission()).toBe(true);
    });

    it('uses the iOS requestPermission flow', async () => {
      const granted = new DeviceMotionProvider({
        target: new FakeTarget(),
        motionEvent: { requestPermission: async () => 'granted' as const },
      });
      expect(await granted.requestPermission()).toBe(true);
      const denied = new DeviceMotionProvider({
        target: new FakeTarget(),
        motionEvent: { requestPermission: async () => 'denied' as const },
      });
      expect(await denied.requestPermission()).toBe(false);
      const throws = new DeviceMotionProvider({
        target: new FakeTarget(),
        motionEvent: {
          requestPermission: async () => {
            throw new Error('nope');
          },
        },
      });
      expect(await throws.requestPermission()).toBe(false);
    });
  });
});

class FakeSensor {
  static instances: FakeSensor[] = [];
  x: number | null = null;
  y: number | null = null;
  z: number | null = null;
  timestamp: number | null = null;
  started = false;
  readonly listeners = new Map<string, Set<(e?: unknown) => void>>();
  constructor(public readonly options: { frequency?: number } = {}) {
    FakeSensor.instances.push(this);
  }
  addEventListener(type: string, l: (e?: unknown) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(l);
  }
  removeEventListener(type: string, l: (e?: unknown) => void) {
    this.listeners.get(type)?.delete(l);
  }
  start() {
    this.started = true;
  }
  stop() {
    this.started = false;
  }
  reading(x: number, y: number, z: number, timestamp: number) {
    Object.assign(this, { x, y, z, timestamp });
    this.listeners.get('reading')?.forEach((l) => l());
  }
  fail(error: unknown) {
    this.listeners.get('error')?.forEach((l) => l({ error }));
  }
}
class FakeAccelerometer extends FakeSensor {}
class FakeGyroscope extends FakeSensor {}
class FakeMagnetometer extends FakeSensor {}

describe('GenericSensorProvider', () => {
  const setup = (extra: Record<string, unknown> = {}) => {
    FakeSensor.instances = [];
    const provider = new GenericSensorProvider({
      frequency: 50,
      accelerometer: FakeAccelerometer,
      gyroscope: FakeGyroscope,
      ...extra,
    });
    const accel = () => FakeSensor.instances.find((s) => s instanceof FakeAccelerometer)!;
    const gyro = () => FakeSensor.instances.find((s) => s instanceof FakeGyroscope)!;
    return { provider, accel, gyro };
  };

  it('starts both sensors with the requested frequency', async () => {
    const { provider, accel, gyro } = setup();
    await provider.start();
    expect(accel().options.frequency).toBe(50);
    expect(gyro().options.frequency).toBe(50);
    expect(accel().started && gyro().started).toBe(true);
    provider.stop();
    expect(accel().started || gyro().started).toBe(false);
  });

  it('emits a combined sample only once both sensors have readings', async () => {
    const { provider, accel, gyro } = setup();
    const samples: ImuSample[] = [];
    provider.onSample((s) => samples.push(s));
    await provider.start();
    accel().reading(0, 0, 9.8, 100);
    expect(samples).toHaveLength(0);
    gyro().reading(0.1, 0.2, 0.3, 101);
    accel().reading(0, 1, 9.8, 110);
    expect(samples).toHaveLength(1);
    expect(samples[0]).toEqual({ t: 110, accel: { x: 0, y: 1, z: 9.8 }, gyro: { x: 0.1, y: 0.2, z: 0.3 } });
  });

  it('requestPermission is false when sensors are unsupported or a permission is denied', async () => {
    expect(await new GenericSensorProvider({ accelerometer: undefined, gyroscope: undefined }).requestPermission()).toBe(false);
    const denied = setup({ permissions: { query: async ({ name }: { name: string }) => ({ state: name === 'gyroscope' ? 'denied' : 'granted' }) } });
    expect(await denied.provider.requestPermission()).toBe(false);
    const ok = setup({ permissions: { query: async () => ({ state: 'granted' }) } });
    expect(await ok.provider.requestPermission()).toBe(true);
    const noApi = setup({ permissions: undefined });
    expect(await noApi.provider.requestPermission()).toBe(true);
  });

  it('reports sensor errors through onError', async () => {
    const onError = vi.fn();
    const { provider, accel } = setup({ onError });
    await provider.start();
    const err = new Error('blocked');
    accel().fail(err);
    expect(onError).toHaveBeenCalledWith(err);
  });

  it('start() rejects when the sensors are unsupported', async () => {
    const provider = new GenericSensorProvider({ accelerometer: undefined, gyroscope: undefined });
    await expect(provider.start()).rejects.toThrow(/not supported/i);
  });
});

describe('GenericSensorProvider magnetometer', () => {
  const setup = (extra: Record<string, unknown> = {}) => {
    FakeSensor.instances = [];
    const provider = new GenericSensorProvider({
      accelerometer: FakeAccelerometer,
      gyroscope: FakeGyroscope,
      magnetometer: FakeMagnetometer,
      ...extra,
    });
    const samples: ImuSample[] = [];
    provider.onSample((s) => samples.push(s));
    const find = <T extends FakeSensor>(C: new (...a: never[]) => T) =>
      FakeSensor.instances.find((s) => s instanceof C)!;
    return {
      provider,
      samples,
      accel: () => find(FakeAccelerometer),
      gyro: () => find(FakeGyroscope),
      mag: () => find(FakeMagnetometer),
    };
  };
  const tick = (h: ReturnType<typeof setup>, t: number) => {
    h.gyro().reading(0.1, 0.2, 0.3, t);
    h.accel().reading(0, 0, 9.8, t);
  };

  it('starts the magnetometer with the frequency and attaches the latest reading (microtesla) to samples', async () => {
    const h = setup({ frequency: 40 });
    await h.provider.start();
    expect(h.mag().options.frequency).toBe(40);
    expect(h.mag().started).toBe(true);
    h.mag().reading(10, -20, 30, 99);
    tick(h, 100);
    expect(h.samples[0]).toEqual({
      t: 100,
      accel: { x: 0, y: 0, z: 9.8 },
      gyro: { x: 0.1, y: 0.2, z: 0.3 },
      mag: { x: 10, y: -20, z: 30 },
    });
    h.mag().reading(1, 2, 3, 109);
    tick(h, 110);
    expect(h.samples[1]!.mag).toEqual({ x: 1, y: 2, z: 3 });
    h.provider.stop();
    expect(h.mag().started).toBe(false);
  });

  it('omits a stale magnetometer reading (older than 500 ms by default) and keeps a fresh one', async () => {
    const h = setup();
    await h.provider.start();
    h.mag().reading(10, -20, 30, 100);
    tick(h, 600); // exactly 500 ms old: still fresh
    expect(h.samples[0]!.mag).toEqual({ x: 10, y: -20, z: 30 });
    tick(h, 601); // 501 ms old: stale
    expect('mag' in h.samples[1]!).toBe(false);
    h.mag().reading(1, 2, 3, 650);
    tick(h, 660);
    expect(h.samples[2]!.mag).toEqual({ x: 1, y: 2, z: 3 });
  });

  it('respects a custom magnetometerMaxAgeMs', async () => {
    const h = setup({ magnetometerMaxAgeMs: 50 });
    await h.provider.start();
    h.mag().reading(1, 2, 3, 100);
    tick(h, 150);
    expect(h.samples[0]!.mag).toEqual({ x: 1, y: 2, z: 3 });
    tick(h, 151);
    expect('mag' in h.samples[1]!).toBe(false);
  });

  it('never expires readings when magnetometerMaxAgeMs is Infinity', async () => {
    const h = setup({ magnetometerMaxAgeMs: Infinity });
    await h.provider.start();
    h.mag().reading(1, 2, 3, 100);
    tick(h, 1_000_000);
    expect(h.samples[0]!.mag).toEqual({ x: 1, y: 2, z: 3 });
  });

  it('stamps a magnetometer reading with the fallback clock when it has no timestamp', async () => {
    let clock = 100;
    const h = setup({ now: () => clock });
    await h.provider.start();
    h.mag().reading(1, 2, 3, null as unknown as number);
    clock = 400;
    tick(h, 450); // reading stamped at 100 by now(); 300 ms old in the fallback clock
    expect(h.samples[0]!.mag).toEqual({ x: 1, y: 2, z: 3 });
    clock = 700;
    tick(h, 750); // 600 ms old
    expect('mag' in h.samples[1]!).toBe(false);
  });

  describe('magnetometerMaxAgeMs validation', () => {
    const make = (v: unknown) => () =>
      new GenericSensorProvider({
        accelerometer: FakeAccelerometer,
        gyroscope: FakeGyroscope,
        magnetometerMaxAgeMs: v as number,
      });
    it.each([NaN, -1, -Infinity, '500', null])('rejects %s with a RangeError', (v) => {
      expect(make(v)).toThrow(RangeError);
      expect(make(v)).toThrow(/magnetometerMaxAgeMs/);
    });
    it.each([0, 1, 500, Infinity])('accepts %s', (v) => {
      expect(make(v)).not.toThrow();
    });
    it('keeps the 500 ms default when undefined', () => {
      expect(make(undefined)).not.toThrow();
    });
    it('0 only keeps a reading with the exact same time', async () => {
      const h = setup({ magnetometerMaxAgeMs: 0 });
      await h.provider.start();
      h.mag().reading(1, 2, 3, 100);
      tick(h, 100);
      expect(h.samples[0]!.mag).toEqual({ x: 1, y: 2, z: 3 });
      tick(h, 101);
      expect('mag' in h.samples[1]!).toBe(false);
    });
  });

  describe('single clock for the age check', () => {
    it('accel has a sensor timestamp but mag does not: age comes from now() on both sides', async () => {
      let clock = 100;
      const h = setup({ now: () => clock });
      await h.provider.start();
      h.mag().reading(1, 2, 3, null as unknown as number); // read at now() = 100
      clock = 300;
      tick(h, 1_000_000); // sensor clock is unrelated to now(); 200 ms old
      expect(h.samples[0]!.t).toBe(1_000_000);
      expect(h.samples[0]!.mag).toEqual({ x: 1, y: 2, z: 3 });
      clock = 700;
      tick(h, 1_000_001); // 600 ms old
      expect('mag' in h.samples[1]!).toBe(false);
    });

    it('mag has a sensor timestamp but accel does not: age comes from now() on both sides', async () => {
      let clock = 100;
      const h = setup({ now: () => clock });
      await h.provider.start();
      h.mag().reading(1, 2, 3, 1_000_000); // read at now() = 100
      clock = 300;
      h.gyro().reading(0.1, 0.2, 0.3, 0);
      h.accel().reading(0, 0, 9.8, null as unknown as number);
      expect(h.samples[0]!.t).toBe(300);
      expect(h.samples[0]!.mag).toEqual({ x: 1, y: 2, z: 3 });
      clock = 700;
      h.accel().reading(0, 0, 9.8, null as unknown as number);
      expect('mag' in h.samples[1]!).toBe(false);
    });
  });

  it('does not wait for the magnetometer: samples omit mag until it has a reading', async () => {
    const h = setup();
    await h.provider.start();
    tick(h, 100);
    expect(h.samples).toHaveLength(1);
    expect('mag' in h.samples[0]!).toBe(false);
  });

  it('works when no Magnetometer class exists', async () => {
    const h = setup({ magnetometer: undefined });
    await h.provider.start();
    tick(h, 100);
    expect(h.samples).toHaveLength(1);
    expect('mag' in h.samples[0]!).toBe(false);
  });

  it('can be disabled even when the class exists', async () => {
    const h = setup({ magnetometer: false });
    await h.provider.start();
    expect(FakeSensor.instances.some((s) => s instanceof FakeMagnetometer)).toBe(false);
    tick(h, 100);
    expect(h.samples).toHaveLength(1);
  });

  it('keeps tracking when the Magnetometer constructor throws (permission or feature policy)', async () => {
    const onError = vi.fn();
    const Throwing = class {
      constructor() {
        throw new Error('SecurityError');
      }
    };
    const h = setup({ magnetometer: Throwing, onError });
    await h.provider.start();
    tick(h, 100);
    expect(h.samples).toHaveLength(1);
    expect('mag' in h.samples[0]!).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('keeps tracking and drops mag after a magnetometer error event', async () => {
    const onError = vi.fn();
    const h = setup({ onError });
    await h.provider.start();
    h.mag().reading(10, 20, 30, 99);
    tick(h, 100);
    expect(h.samples[0]!.mag).toBeDefined();
    const err = new Error('NotAllowedError');
    h.mag().fail(err);
    expect(onError).toHaveBeenCalledWith(err);
    tick(h, 110);
    expect(h.samples).toHaveLength(2);
    expect('mag' in h.samples[1]!).toBe(false);
  });

  it('keeps tracking when starting the magnetometer throws', async () => {
    const onError = vi.fn();
    class FailingStart extends FakeMagnetometer {
      override start(): void {
        throw new Error('NotReadableError');
      }
    }
    const h = setup({ magnetometer: FailingStart, onError });
    await h.provider.start();
    tick(h, 100);
    expect(h.samples).toHaveLength(1);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('ignores a magnetometer reading with null axes', async () => {
    const h = setup();
    await h.provider.start();
    h.mag().reading(1, 2, 3, 99);
    Object.assign(h.mag(), { x: null });
    h.mag().listeners.get('reading')?.forEach((l) => l());
    tick(h, 100);
    expect('mag' in h.samples[0]!).toBe(false);
  });
});

describe('support helpers', () => {
  it('detect APIs on the given global', () => {
    expect(isDeviceMotionSupported({})).toBe(false);
    expect(isDeviceMotionSupported({ DeviceMotionEvent: class {} })).toBe(true);
    expect(isGenericSensorSupported({ Accelerometer: class {} })).toBe(false);
    expect(isGenericSensorSupported({ Accelerometer: class {}, Gyroscope: class {} })).toBe(true);
  });
});
