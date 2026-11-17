import { describe, expect, it, vi } from 'vitest';
import type { ImuSample } from '@mpu-movil/core';
import { DeviceMotionProvider, isAppleMobile } from './device-motion-provider';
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

  it('maps iOS WebKit values (alpha/beta/gamma = X/Y/Z, inverted accel) to the W3C device frame', async () => {
    const target = new FakeTarget();
    const provider = new DeviceMotionProvider({ target, convention: 'ios' });
    const samples: ImuSample[] = [];
    provider.onSample((s) => samples.push(s));
    await provider.start();
    target.emit('devicemotion', motion({ accelerationIncludingGravity: { x: 1, y: 2, z: -9.8 } }));
    const s = samples[0]!;
    expect(s.accel).toEqual({ x: -1, y: -2, z: 9.8 });
    expect(s.gyro.x).toBeCloseTo(Math.PI, 9);
    expect(s.gyro.y).toBeCloseTo(Math.PI / 2, 9);
    expect(s.gyro.z).toBeCloseTo(Math.PI / 4, 9);
  });

  it('auto-detects the iOS convention from the navigator', () => {
    const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15' };
    const android = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0.0.0 Mobile Safari/537.36' };
    expect(new DeviceMotionProvider({ target: new FakeTarget(), navigator: iphone }).convention).toBe('ios');
    expect(new DeviceMotionProvider({ target: new FakeTarget(), navigator: android }).convention).toBe('w3c');
    expect(new DeviceMotionProvider({ target: new FakeTarget(), navigator: undefined }).convention).toBe('w3c');
    expect(new DeviceMotionProvider({ target: new FakeTarget(), navigator: iphone, convention: 'w3c' }).convention).toBe('w3c');
  });

  it('isAppleMobile recognises iPhone, iPad and iPadOS desktop-mode, but not a Mac', () => {
    expect(isAppleMobile({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' })).toBe(true);
    expect(isAppleMobile({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 })).toBe(true);
    expect(isAppleMobile({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 })).toBe(false);
    expect(isAppleMobile(undefined)).toBe(false);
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

describe('support helpers', () => {
  it('detect APIs on the given global', () => {
    expect(isDeviceMotionSupported({})).toBe(false);
    expect(isDeviceMotionSupported({ DeviceMotionEvent: class {} })).toBe(true);
    expect(isGenericSensorSupported({ Accelerometer: class {} })).toBe(false);
    expect(isGenericSensorSupported({ Accelerometer: class {}, Gyroscope: class {} })).toBe(true);
  });
});
