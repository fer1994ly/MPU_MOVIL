import type { ImuSample, SensorProvider, Vector3 } from '@mpu-movil/core';

/** Minimal Generic Sensor API surface. */
export interface SensorLike {
  x: number | null | undefined;
  y: number | null | undefined;
  z: number | null | undefined;
  timestamp?: number | null;
  start(): void;
  stop(): void;
  addEventListener(type: string, listener: (event?: any) => void): void;
  removeEventListener(type: string, listener: (event?: any) => void): void;
}

export type SensorConstructor = new (options?: { frequency?: number }) => SensorLike;

export interface PermissionsLike {
  query(descriptor: { name: string }): Promise<{ state: string }>;
}

export interface GenericSensorProviderOptions {
  /** Sampling frequency in Hz. Default 60. */
  frequency?: number;
  /** `Accelerometer` constructor (includes gravity). Default `globalThis.Accelerometer`. */
  accelerometer?: SensorConstructor;
  /** `Gyroscope` constructor (rad/s). Default `globalThis.Gyroscope`. */
  gyroscope?: SensorConstructor;
  /**
   * `Magnetometer` constructor (microtesla), used as an optional magnetic-north yaw reference.
   * Default `globalThis.Magnetometer`, which Chrome only exposes behind the
   * `#enable-generic-sensor-extra-classes` flag. Pass `false` to disable it. When it is missing,
   * denied or fails, tracking continues and samples simply omit `mag`.
   */
  magnetometer?: SensorConstructor | false;
  /**
   * Maximum age in ms of the last magnetometer reading that may still be attached to a sample as
   * `mag`; older readings are omitted so a stalled sensor cannot keep pulling yaw toward a stale
   * heading. Age is measured in one clock domain: the sensor `timestamp`s when both the
   * accelerometer and magnetometer readings carry one, otherwise `now()` sampled when each reading
   * arrives (so clock domains are never mixed). Must be a number >= 0 or `Infinity`; anything else
   * throws a `RangeError`. Default 500: at the typical 10-60 Hz rate that
   * tolerates several dropped readings and brief throttling (a phone turns well under a few
   * degrees of heading error in that time), yet cuts off a real stall within half a second.
   * Pass `Infinity` to never expire readings.
   */
  magnetometerMaxAgeMs?: number;
  /** Permissions API used by `requestPermission`. Default `navigator.permissions` when present. */
  permissions?: PermissionsLike;
  /** Fallback clock in ms when a sensor has no timestamp. Default `performance.now()`. */
  now?: () => number;
  /** Receives sensor errors (permission denied, hardware fault, ...). */
  onError?: (error: unknown) => void;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const readVector = (s: SensorLike): Vector3 | null =>
  isNum(s.x) && isNum(s.y) && isNum(s.z) ? { x: s.x, y: s.y, z: s.z } : null;

/**
 * Sensor provider backed by the Generic Sensor API (`Accelerometer` + `Gyroscope`, plus an
 * optional `Magnetometer`).
 * Frames follow the device frame of the API (x right, y up the screen, z out of it);
 * accelerometer values include gravity (m/s^2) and gyroscope values are rad/s.
 * A combined sample is emitted on each accelerometer reading once the gyroscope
 * has also produced a reading. When the magnetometer has produced a valid reading, the latest one
 * is attached as `mag` (microtesla); the magnetometer never gates or breaks sample delivery.
 */
export class GenericSensorProvider implements SensorProvider {
  private readonly frequency: number;
  private readonly Accelerometer: SensorConstructor | undefined;
  private readonly Gyroscope: SensorConstructor | undefined;
  private readonly Magnetometer: SensorConstructor | undefined;
  private readonly permissions: PermissionsLike | undefined;
  private readonly now: () => number;
  private readonly magnetometerMaxAgeMs: number;
  private readonly onError: ((error: unknown) => void) | undefined;
  private readonly callbacks = new Set<(sample: ImuSample) => void>();
  private active: { sensor: SensorLike; type: string; listener: (e?: any) => void }[] = [];
  private lastGyro: Vector3 | null = null;
  private lastMag: Vector3 | null = null;
  /** Sensor `timestamp` of `lastMag`, or null when the reading had none. */
  private lastMagSensorT: number | null = null;
  /** `now()` when `lastMag` arrived; the fallback clock for the age check. */
  private lastMagNow = 0;

  constructor(options: GenericSensorProviderOptions = {}) {
    const g = globalThis as {
      Accelerometer?: SensorConstructor;
      Gyroscope?: SensorConstructor;
      Magnetometer?: SensorConstructor;
      navigator?: { permissions?: PermissionsLike };
    };
    this.frequency = options.frequency ?? 60;
    this.Accelerometer = 'accelerometer' in options ? options.accelerometer : g.Accelerometer;
    this.Gyroscope = 'gyroscope' in options ? options.gyroscope : g.Gyroscope;
    this.Magnetometer =
      options.magnetometer === false ? undefined : 'magnetometer' in options ? options.magnetometer : g.Magnetometer;
    this.permissions = 'permissions' in options ? options.permissions : g.navigator?.permissions;
    this.now = options.now ?? (() => performance.now());
    const maxAge = options.magnetometerMaxAgeMs === undefined ? 500 : options.magnetometerMaxAgeMs;
    if (typeof maxAge !== 'number' || Number.isNaN(maxAge) || maxAge < 0) {
      throw new RangeError(`magnetometerMaxAgeMs must be a number >= 0 or Infinity, got ${String(maxAge)}`);
    }
    this.magnetometerMaxAgeMs = maxAge;
    this.onError = options.onError;
  }

  async requestPermission(): Promise<boolean> {
    if (!this.Accelerometer || !this.Gyroscope) return false;
    if (!this.permissions) return true;
    try {
      for (const name of ['accelerometer', 'gyroscope']) {
        if ((await this.permissions.query({ name })).state === 'denied') return false;
      }
      return true;
    } catch {
      return true; // the Permissions API may not know these names; let start() surface real errors
    }
  }

  async start(): Promise<void> {
    if (this.active.length > 0) return;
    if (!this.Accelerometer || !this.Gyroscope) {
      throw new Error('Generic Sensor API (Accelerometer/Gyroscope) is not supported');
    }
    const accel = new this.Accelerometer({ frequency: this.frequency });
    const gyro = new this.Gyroscope({ frequency: this.frequency });
    this.lastGyro = null;
    this.lastMag = null;

    const onGyro = () => {
      this.lastGyro = readVector(gyro);
    };
    const onAccel = () => {
      const a = readVector(accel);
      if (!a || !this.lastGyro) return;
      const t = isNum(accel.timestamp) ? accel.timestamp : this.now();
      // Single clock domain for the age check: sensor timestamps only when both sides have one,
      // otherwise now() at reading time on both sides. Sample `t` keeps its own semantics.
      const magAge =
        isNum(accel.timestamp) && this.lastMagSensorT !== null
          ? accel.timestamp - this.lastMagSensorT
          : this.now() - this.lastMagNow;
      const magFresh = this.lastMag !== null && magAge <= this.magnetometerMaxAgeMs;
      const sample: ImuSample = {
        t,
        accel: a,
        gyro: this.lastGyro,
        ...(magFresh && this.lastMag ? { mag: this.lastMag } : {}),
      };
      for (const cb of [...this.callbacks]) cb(sample);
    };
    const onError = (event?: { error?: unknown }) => this.onError?.(event?.error ?? event);

    this.active = [
      { sensor: gyro, type: 'reading', listener: onGyro },
      { sensor: accel, type: 'reading', listener: onAccel },
      { sensor: gyro, type: 'error', listener: onError },
      { sensor: accel, type: 'error', listener: onError },
    ];
    for (const { sensor, type, listener } of this.active) sensor.addEventListener(type, listener);
    this.startMagnetometer(onError);
    gyro.start();
    accel.start();
  }

  /** Best effort: any failure is reported through `onError` and leaves tracking untouched. */
  private startMagnetometer(onError: (event?: { error?: unknown }) => void): void {
    if (!this.Magnetometer) return;
    let mag: SensorLike | undefined;
    const listeners: typeof this.active = [];
    try {
      const sensor = new this.Magnetometer({ frequency: this.frequency });
      mag = sensor;
      listeners.push(
        {
          sensor,
          type: 'reading',
          listener: () => {
            this.lastMag = readVector(sensor);
            this.lastMagSensorT = isNum(sensor.timestamp) ? sensor.timestamp : null;
            this.lastMagNow = this.now();
          },
        },
        {
          sensor,
          type: 'error',
          listener: (event?: { error?: unknown }) => {
            this.lastMag = null;
            onError(event);
          },
        },
      );
      for (const { type, listener } of listeners) sensor.addEventListener(type, listener);
      this.active.push(...listeners);
      sensor.start();
    } catch (error) {
      this.lastMag = null;
      this.onError?.(error);
      if (mag) {
        for (const { type, listener } of listeners) mag.removeEventListener(type, listener);
        this.active = this.active.filter((a) => a.sensor !== mag);
      }
    }
  }

  stop(): void {
    const seen = new Set<SensorLike>();
    for (const { sensor, type, listener } of this.active) {
      sensor.removeEventListener(type, listener);
      if (!seen.has(sensor)) {
        seen.add(sensor);
        sensor.stop();
      }
    }
    this.active = [];
    this.lastGyro = null;
    this.lastMag = null;
  }

  onSample(callback: (sample: ImuSample) => void): () => void {
    this.callbacks.add(callback);
    return () => {
      this.callbacks.delete(callback);
    };
  }
}
