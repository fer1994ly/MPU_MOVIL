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
  /**
   * How the browser lays out `devicemotion` values. `'auto'` (default) picks `'ios'` on iPhone/iPad
   * (every iOS browser is WebKit) and `'w3c'` elsewhere. Override if a future iOS release changes.
   */
  convention?: DeviceMotionConvention;
  /** Navigator used by `'auto'` detection. Default `globalThis.navigator`. */
  navigator?: NavigatorLike;
}

/**
 * - `'w3c'`: the spec (Android Chrome, Firefox). Gravity reads +9.81 on z with the phone flat screen-up;
 *   `rotationRate.alpha/beta/gamma` are the rates about device Z/X/Y.
 * - `'ios'`: WebKit on iOS forwards CoreMotion unchanged, so acceleration has the opposite sign and
 *   `rotationRate.alpha/beta/gamma` are the rates about device X/Y/Z.
 */
export type DeviceMotionConvention = 'auto' | 'w3c' | 'ios';

export interface NavigatorLike {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
}

/** True on iPhone, iPod and iPad (including iPadOS, which reports a desktop Mac user agent). */
export function isAppleMobile(nav: NavigatorLike | undefined): boolean {
  if (!nav) return false;
  const ua = nav.userAgent ?? '';
  if (/iPhone|iPad|iPod/.test(ua)) return true;
  const mac = /Macintosh/.test(ua) || nav.platform === 'MacIntel';
  return mac && (nav.maxTouchPoints ?? 0) > 1;
}

const DEG_TO_RAD = Math.PI / 180;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Sensor provider backed by the W3C `devicemotion` event.
 *
 * Samples are always normalised to the W3C device frame (x right, y up the screen, z out of it),
 * accel including gravity in m/s^2 (+z when flat screen-up), gyro in rad/s:
 * - `'w3c'`: accel as-is; alpha -> z, beta -> x, gamma -> y.
 * - `'ios'`: accel negated; alpha -> x, beta -> y, gamma -> z.
 * - Events lacking either reading (common on desktops) are skipped.
 * - `t` is `event.timeStamp` (ms) or the fallback clock.
 */
export class DeviceMotionProvider implements SensorProvider {
  private readonly target: MotionEventTarget;
  private readonly motionEvent: DeviceMotionEventLike | undefined;
  private readonly now: () => number;
  /** Resolved axis convention (`'auto'` already decided). */
  readonly convention: 'w3c' | 'ios';
  private readonly callbacks = new Set<(sample: ImuSample) => void>();
  private listening = false;

  constructor(options: DeviceMotionProviderOptions = {}) {
    this.target = options.target ?? (globalThis as unknown as MotionEventTarget);
    this.motionEvent =
      'motionEvent' in options
        ? options.motionEvent
        : ((globalThis as { DeviceMotionEvent?: DeviceMotionEventLike }).DeviceMotionEvent);
    this.now = options.now ?? (() => performance.now());
    const nav = 'navigator' in options ? options.navigator : (globalThis as { navigator?: NavigatorLike }).navigator;
    const choice = options.convention ?? 'auto';
    this.convention = choice === 'auto' ? (isAppleMobile(nav) ? 'ios' : 'w3c') : choice;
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
    const t = isNum(event.timeStamp) ? event.timeStamp : this.now();
    const sample: ImuSample =
      this.convention === 'ios'
        ? {
            t,
            accel: { x: -a.x, y: -a.y, z: -a.z },
            gyro: { x: r.alpha * DEG_TO_RAD, y: r.beta * DEG_TO_RAD, z: r.gamma * DEG_TO_RAD },
          }
        : {
            t,
            accel: { x: a.x, y: a.y, z: a.z },
            gyro: { x: r.beta * DEG_TO_RAD, y: r.gamma * DEG_TO_RAD, z: r.alpha * DEG_TO_RAD },
          };
    for (const cb of [...this.callbacks]) cb(sample);
  };
}
