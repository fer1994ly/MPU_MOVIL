import type { ImuSample, SensorProvider } from '@mpu-movil/core';

/** Minimal event-target surface (a `window`, or a fake in tests). */
export interface MotionEventTarget {
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
}

/** Minimal shape of the `DeviceMotionEvent` constructor (iOS adds a static `requestPermission`). */
export interface DeviceMotionEventLike {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

export interface DeviceMotionProviderOptions {
  /** Where `devicemotion` events are dispatched. Default `globalThis`. */
  target?: MotionEventTarget;
  /** The `DeviceMotionEvent` constructor, used for permission handling. Default `globalThis.DeviceMotionEvent`. */
  motionEvent?: DeviceMotionEventLike;
  /** Fallback clock in ms when an event carries no `timeStamp`. Default `performance.now()`. */
  now?: () => number;
}

const DEG_TO_RAD = Math.PI / 180;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Sensor provider backed by the W3C `devicemotion` event.
 *
 * - `accelerationIncludingGravity` (m/s^2) maps directly to `accel` in the W3C device frame
 *   (x right, y up the screen, z out of the screen).
 * - `rotationRate` is in deg/s and converted to rad/s with: alpha -> z, beta -> x, gamma -> y.
 * - Events lacking either reading (common on desktops) are skipped.
 * - There is no magnetometer here: `DeviceMotionEvent` exposes none, so samples never carry `mag` and
 *   orientation falls back to 6DOF (yaw drifts). Use `GenericSensorProvider` for magnetic heading.
 * - `t` is `event.timeStamp` (ms) or the fallback clock.
 */
export class DeviceMotionProvider implements SensorProvider {
  private readonly target: MotionEventTarget;
  private readonly motionEvent: DeviceMotionEventLike | undefined;
  private readonly now: () => number;
  private readonly callbacks = new Set<(sample: ImuSample) => void>();
  private listening = false;

  constructor(options: DeviceMotionProviderOptions = {}) {
    this.target = options.target ?? (globalThis as unknown as MotionEventTarget);
    this.motionEvent =
      'motionEvent' in options
        ? options.motionEvent
        : ((globalThis as { DeviceMotionEvent?: DeviceMotionEventLike }).DeviceMotionEvent);
    this.now = options.now ?? (() => performance.now());
  }

  async requestPermission(): Promise<boolean> {
    if (!this.motionEvent) return false;
    if (typeof this.motionEvent.requestPermission !== 'function') return true;
    try {
      return (await this.motionEvent.requestPermission()) === 'granted';
    } catch {
      return false;
    }
  }

  async start(): Promise<void> {
    if (this.listening) return;
    this.target.addEventListener('devicemotion', this.handler);
    this.listening = true;
  }

  stop(): void {
    if (!this.listening) return;
    this.target.removeEventListener('devicemotion', this.handler);
    this.listening = false;
  }

  onSample(callback: (sample: ImuSample) => void): () => void {
    this.callbacks.add(callback);
    return () => {
      this.callbacks.delete(callback);
    };
  }

  private readonly handler = (event: {
    accelerationIncludingGravity?: { x: unknown; y: unknown; z: unknown } | null;
    rotationRate?: { alpha: unknown; beta: unknown; gamma: unknown } | null;
    timeStamp?: number;
  }): void => {
    const a = event.accelerationIncludingGravity;
    const r = event.rotationRate;
    if (!a || !r || !isNum(a.x) || !isNum(a.y) || !isNum(a.z) || !isNum(r.alpha) || !isNum(r.beta) || !isNum(r.gamma)) {
      return;
    }
    const sample: ImuSample = {
      t: isNum(event.timeStamp) ? event.timeStamp : this.now(),
      accel: { x: a.x, y: a.y, z: a.z },
      gyro: { x: r.beta * DEG_TO_RAD, y: r.gamma * DEG_TO_RAD, z: r.alpha * DEG_TO_RAD },
    };
    for (const cb of [...this.callbacks]) cb(sample);
  };
}
