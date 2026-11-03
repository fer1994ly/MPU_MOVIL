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
 * Sensor provider backed by the Generic Sensor API (`Accelerometer` + `Gyroscope`).
 * Frames follow the device frame of the API (x right, y up the screen, z out of it);
 * accelerometer values include gravity (m/s^2) and gyroscope values are rad/s.
 * A combined sample is emitted on each accelerometer reading once the gyroscope
 * has also produced a reading.
 */
export class GenericSensorProvider implements SensorProvider {
  private readonly frequency: number;
  private readonly Accelerometer: SensorConstructor | undefined;
  private readonly Gyroscope: SensorConstructor | undefined;
  private readonly permissions: PermissionsLike | undefined;
  private readonly now: () => number;
  private readonly onError: ((error: unknown) => void) | undefined;
  private readonly callbacks = new Set<(sample: ImuSample) => void>();
  private active: { sensor: SensorLike; type: string; listener: (e?: any) => void }[] = [];
  private lastGyro: Vector3 | null = null;

  constructor(options: GenericSensorProviderOptions = {}) {
    const g = globalThis as {
      Accelerometer?: SensorConstructor;
      Gyroscope?: SensorConstructor;
      navigator?: { permissions?: PermissionsLike };
    };
    this.frequency = options.frequency ?? 60;
    this.Accelerometer = 'accelerometer' in options ? options.accelerometer : g.Accelerometer;
    this.Gyroscope = 'gyroscope' in options ? options.gyroscope : g.Gyroscope;
    this.permissions = 'permissions' in options ? options.permissions : g.navigator?.permissions;
    this.now = options.now ?? (() => performance.now());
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

    const onGyro = () => {
      this.lastGyro = readVector(gyro);
    };
    const onAccel = () => {
      const a = readVector(accel);
      if (!a || !this.lastGyro) return;
      const sample: ImuSample = {
        t: isNum(accel.timestamp) ? accel.timestamp : this.now(),
        accel: a,
        gyro: this.lastGyro,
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
    gyro.start();
    accel.start();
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
  }

  onSample(callback: (sample: ImuSample) => void): () => void {
    this.callbacks.add(callback);
    return () => {
      this.callbacks.delete(callback);
    };
  }
}
