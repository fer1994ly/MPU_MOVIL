import {
  identity,
  normalize,
  type ImuSample,
  type OrientationFilter,
  type Quaternion,
} from '@mpu-movil/core';
import { MAX_DT_SECONDS, orientationFromAccel } from './gravity';

export interface MadgwickOptions {
  /** Filter gain (accelerometer correction strength). Default 0.1. */
  beta?: number;
  /** Initial device->world orientation. When given, the first sample does not re-initialise from gravity. */
  initial?: Quaternion;
}

/**
 * Madgwick gradient-descent orientation filter (IMU variant: gyro + accelerometer).
 * The magnetometer, if present in a sample, is ignored (yaw is relative, gyro-driven).
 *
 * Frames: the returned quaternion rotates device-frame vectors into a world frame with Z up.
 * Timestamps are in milliseconds; gyro in rad/s.
 */
export class MadgwickFilter implements OrientationFilter {
  private readonly beta: number;
  /** device->world quaternion (Madgwick's q, where gravity in the device frame is q* (x) z (x) q). */
  private q: Quaternion = identity();
  private lastT: number | undefined;
  private initialised = false;

  constructor(options: MadgwickOptions = {}) {
    this.beta = options.beta ?? 0.1;
    if (options.initial) this.reset(options.initial);
  }

  reset(initial?: Quaternion): void {
    this.lastT = undefined;
    if (initial) {
      this.q = normalize(initial);
      this.initialised = true;
    } else {
      this.q = identity();
      this.initialised = false;
    }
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
      return this.output();
    }
    if (dt === undefined) {
      this.lastT = sample.t;
      return this.output();
    }
    if (!(dt > 0)) return this.output(); // non-positive dt: ignore the sample

    this.lastT = sample.t;
    const { w: q0, x: q1, y: q2, z: q3 } = this.q;

    // Rate of change from gyroscope: 0.5 * q (x) (0, gx, gy, gz).
    let d0 = 0.5 * (-q1 * gyro.x - q2 * gyro.y - q3 * gyro.z);
    let d1 = 0.5 * (q0 * gyro.x + q2 * gyro.z - q3 * gyro.y);
    let d2 = 0.5 * (q0 * gyro.y - q1 * gyro.z + q3 * gyro.x);
    let d3 = 0.5 * (q0 * gyro.z + q1 * gyro.y - q2 * gyro.x);

    const an = Math.hypot(accel.x, accel.y, accel.z);
    if (an > 1e-9) {
      const ax = accel.x / an;
      const ay = accel.y / an;
      const az = accel.z / an;
      // Objective function (gravity) and gradient step J^T f.
      const f1 = 2 * (q1 * q3 - q0 * q2) - ax;
      const f2 = 2 * (q0 * q1 + q2 * q3) - ay;
      const f3 = 2 * (0.5 - q1 * q1 - q2 * q2) - az;
      let s0 = -2 * q2 * f1 + 2 * q1 * f2;
      let s1 = 2 * q3 * f1 + 2 * q0 * f2 - 4 * q1 * f3;
      let s2 = -2 * q0 * f1 + 2 * q3 * f2 - 4 * q2 * f3;
      let s3 = 2 * q1 * f1 + 2 * q2 * f2;
      const sn = Math.hypot(s0, s1, s2, s3);
      if (sn > 0) {
        s0 /= sn;
        s1 /= sn;
        s2 /= sn;
        s3 /= sn;
        d0 -= this.beta * s0;
        d1 -= this.beta * s1;
        d2 -= this.beta * s2;
        d3 -= this.beta * s3;
      }
    }

    this.q = normalize({ w: q0 + d0 * dt, x: q1 + d1 * dt, y: q2 + d2 * dt, z: q3 + d3 * dt });
    return this.output();
  }

  private output(): Quaternion {
    return this.q;
  }
}
