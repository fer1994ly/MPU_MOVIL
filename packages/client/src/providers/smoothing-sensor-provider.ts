import type { ImuSample, SensorProvider, Vector3 } from '@mpu-movil/core';

export interface SensorSmoothingOptions {
  /** Low-pass time constant for the accelerometer while moving, ms. Default 80. */
  accelTimeConstantMs?: number;
  /** Low-pass time constant for the accelerometer while at rest (gravity does not change), ms. Default 1000. */
  restAccelTimeConstantMs?: number;
  /** Low-pass time constant for the gyroscope, ms. Default 25 (keeps rotation responsive). */
  gyroTimeConstantMs?: number;
  /** Rotation rate (after bias removal) below which the phone may be at rest, rad/s. Default 0.05 (~3°/s). */
  stillGyroThreshold?: number;
  /** Max deviation of |accel| from gravity while at rest, m/s^2. Default 0.4. */
  stillAccelTolerance?: number;
  /** How long both conditions must hold before the phone counts as at rest, ms. Default 250. */
  stillHoldMs?: number;
  /** Time constant for learning the gyro offset while at rest, ms. Default 1500. */
  biasTimeConstantMs?: number;
}

const G = 9.80665;
const DEFAULTS: Required<SensorSmoothingOptions> = {
  accelTimeConstantMs: 80,
  restAccelTimeConstantMs: 1000,
  gyroTimeConstantMs: 25,
  stillGyroThreshold: 0.05,
  stillAccelTolerance: 0.4,
  stillHoldMs: 250,
  biasTimeConstantMs: 1500,
};

const lerp = (from: Vector3, to: Vector3, k: number): Vector3 => ({
  x: from.x + (to.x - from.x) * k,
  y: from.y + (to.y - from.y) * k,
  z: from.z + (to.z - from.z) * k,
});
const sub = (a: Vector3, b: Vector3): Vector3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const norm = (v: Vector3): number => Math.hypot(v.x, v.y, v.z);
const ZERO: Vector3 = { x: 0, y: 0, z: 0 };

/**
 * Wraps a `SensorProvider` and smooths what it reads, so a phone at rest shows a still pose:
 *
 * - Low-pass filters accelerometer and gyroscope (exponential, time-constant based, so it does not
 *   depend on the sampling rate).
 * - Detects rest (small rotation rate and |accel| close to gravity for `stillHoldMs`). At rest it
 *   learns the gyro offset (bias), reports zero rotation and filters the accelerometer much harder,
 *   so the orientation neither jitters nor drifts. Any rotation above the threshold is passed through immediately, minus the learned bias.
 *
 * Trade-off: turns slower than `stillGyroThreshold` that start from rest are treated as rest.
 */
export class SmoothingSensorProvider implements SensorProvider {
  private readonly o: Required<SensorSmoothingOptions>;
  private readonly callbacks = new Set<(sample: ImuSample) => void>();
  private offInner: (() => void) | undefined;
  private last: { t: number; accel: Vector3; gyro: Vector3 } | undefined;
  private bias: Vector3 = ZERO;
  private stillSinceMs: number | undefined;

  constructor(
    private readonly inner: SensorProvider,
    options: SensorSmoothingOptions = {},
  ) {
    this.o = { ...DEFAULTS, ...options };
  }

  requestPermission(): Promise<boolean> {
    return this.inner.requestPermission();
  }

  async start(): Promise<void> {
    this.reset();
    this.offInner ??= this.inner.onSample((s) => this.handle(s));
    await this.inner.start();
  }

  stop(): void {
    this.inner.stop();
    this.offInner?.();
    this.offInner = undefined;
  }

  onSample(callback: (sample: ImuSample) => void): () => void {
    this.callbacks.add(callback);
    return () => {
      this.callbacks.delete(callback);
    };
  }

  private reset(): void {
    this.last = undefined;
    this.stillSinceMs = undefined;
  }

  private handle(sample: ImuSample): void {
    const prev = this.last;
    const dt = prev ? Math.max(0, sample.t - prev.t) : 0;
    const k = (tau: number) => (prev ? dt / (tau + dt) : 1);

    const unbiased = sub(sample.gyro, this.bias);
    const calm =
      norm(unbiased) < this.o.stillGyroThreshold && Math.abs(norm(sample.accel) - G) < this.o.stillAccelTolerance;
    if (!calm) this.stillSinceMs = undefined;
    else this.stillSinceMs ??= sample.t;
    const atRest = this.stillSinceMs !== undefined && sample.t - this.stillSinceMs >= this.o.stillHoldMs;

    const accelTau = atRest ? this.o.restAccelTimeConstantMs : this.o.accelTimeConstantMs;
    const accel = prev ? lerp(prev.accel, sample.accel, k(accelTau)) : sample.accel;
    const gyro = prev ? lerp(prev.gyro, unbiased, k(this.o.gyroTimeConstantMs)) : unbiased;
    this.last = { t: sample.t, accel, gyro };

    if (atRest) this.bias = lerp(this.bias, sample.gyro, k(this.o.biasTimeConstantMs));
    const out: ImuSample = { ...sample, accel, gyro: atRest ? ZERO : gyro };
    for (const cb of [...this.callbacks]) cb(out);
  }
}
