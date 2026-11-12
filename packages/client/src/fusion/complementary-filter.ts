import {
  fromAxisAngle,
  identity,
  multiply,
  normalize,
  rotateVector,
  slerp,
  vector3,
  type ImuSample,
  type OrientationFilter,
  type Quaternion,
} from '@mpu-movil/core';
import { MAX_DT_SECONDS, orientationFromAccel, shortestArc } from './gravity';

export interface ComplementaryOptions {
  /** Weight of the gyro-integrated estimate per sample, in [0, 1]. Default 0.98. */
  alpha?: number;
  /** Initial device->world orientation. When given, the first sample does not re-initialise from gravity. */
  initial?: Quaternion;
}

/**
 * Complementary orientation filter: integrates the gyroscope, then nudges the tilt
 * (never the yaw) towards the gravity direction measured by the accelerometer by
 * a fraction `1 - alpha` per sample. Frames and units match `MadgwickFilter`.
 * This filter is 6DOF only: a magnetometer reading in the sample is ignored, so yaw is relative to
 * the starting heading and drifts. Use `MadgwickFilter` for magnetically referenced heading.
 */
export class ComplementaryFilter implements OrientationFilter {
  private readonly alpha: number;
  private q: Quaternion = identity();
  private lastT: number | undefined;
  private initialised = false;

  constructor(options: ComplementaryOptions = {}) {
    this.alpha = Math.min(1, Math.max(0, options.alpha ?? 0.98));
    if (options.initial) this.reset(options.initial);
  }

  reset(initial?: Quaternion): void {
    this.lastT = undefined;
    this.q = initial ? normalize(initial) : identity();
    this.initialised = initial !== undefined;
  }

  update(sample: ImuSample): Quaternion {
    const { accel, gyro } = sample;
    const dt = this.lastT === undefined ? undefined : (sample.t - this.lastT) / 1000;

    if (!this.initialised || (dt !== undefined && dt > MAX_DT_SECONDS)) {
      const o = orientationFromAccel(accel);
      if (o) {
        this.q = o;
        this.initialised = true;
      }
      this.lastT = sample.t;
      return this.q;
    }
    if (dt === undefined) {
      this.lastT = sample.t;
      return this.q;
    }
    if (!(dt > 0)) return this.q;

    this.lastT = sample.t;
    const rate = vector3.length(gyro);
    if (rate > 1e-12) this.q = multiply(this.q, fromAxisAngle(gyro, rate * dt));

    const len = vector3.length(accel);
    if (len > 1e-9) {
      // Measured gravity direction expressed in the world frame by the current estimate.
      const measured = rotateVector(this.q, vector3.scale(accel, 1 / len));
      const correction = shortestArc(measured, { x: 0, y: 0, z: 1 });
      this.q = multiply(slerp(identity(), correction, 1 - this.alpha), this.q);
    }
    this.q = normalize(this.q);
    return this.q;
  }
}
