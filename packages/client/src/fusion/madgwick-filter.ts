import {
  fromAxisAngle,
  identity,
  multiply,
  normalize,
  rotateVector,
  type ImuSample,
  type OrientationFilter,
  type Quaternion,
  type Vector3,
} from '@mpu-movil/core';
import { MAX_DT_SECONDS, orientationFromAccel } from './gravity';

export interface MadgwickOptions {
  /** Filter gain (accelerometer and magnetometer correction strength). Default 0.1. */
  beta?: number;
  /** Initial device->world orientation. When given, the first sample does not re-initialise from gravity. */
  initial?: Quaternion;
}

const MIN_NORM = 1e-9;

/** Unit vector, or null when the reading has no usable direction (zero, non-finite or tiny). */
function unit(v: Vector3): Vector3 | null {
  const n = Math.hypot(v.x, v.y, v.z);
  if (!(n > MIN_NORM) || !Number.isFinite(n)) return null;
  return { x: v.x / n, y: v.y / n, z: v.z / n };
}

/** True when the sample carries a magnetometer vector Madgwick can use (present, finite, non-zero). */
export function hasUsableMagnetometer(sample: { mag?: Vector3 }): boolean {
  return sample.mag !== undefined && unit(sample.mag) !== null;
}

/**
 * Rotates `q` about world Z so the horizontal part of the measured field (unit `mag`, device frame)
 * points to world +Y (magnetic north). Tilt is untouched. No-op when the field is vertical.
 */
function alignHeadingToNorth(q: Quaternion, mag: Vector3): Quaternion {
  const h = rotateVector(q, mag);
  if (!(Math.hypot(h.x, h.y) > MIN_NORM)) return q;
  return normalize(multiply(fromAxisAngle({ x: 0, y: 0, z: 1 }, Math.atan2(h.x, h.y)), q));
}

/**
 * Madgwick gradient-descent orientation filter.
 *
 * - MARG (gyro + accelerometer + magnetometer) when the sample carries a non-zero `mag`: gravity
 *   fixes tilt and the magnetic field fixes yaw, so heading does not drift. The magnetometer unit
 *   does not matter (only its direction is used).
 * - IMU (gyro + accelerometer) otherwise: yaw is relative to the starting heading and drifts slowly.
 *
 * Frames: the returned quaternion rotates device-frame vectors into a world frame with Z up. With a
 * magnetometer the world +Y axis points to magnetic north (identity = phone top edge towards north,
 * i.e. ENU axes: X east, Y north, Z up). Without one, yaw 0 is wherever the phone started.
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

    const mag = sample.mag ? unit(sample.mag) : null;

    if (!this.initialised || (dt !== undefined && dt > MAX_DT_SECONDS)) {
      const o = orientationFromAccel(accel);
      if (o) {
        this.q = mag ? alignHeadingToNorth(o, mag) : o;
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
    if (an > MIN_NORM) {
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

      if (mag) {
        // Magnetic objective: the measured field rotated into the world should lie in the Y-Z plane
        // (north + down). b = (0, by, bz) is re-estimated from the current orientation each step.
        const { x: mx, y: my, z: mz } = mag;
        const hx = 2 * mx * (0.5 - q2 * q2 - q3 * q3) + 2 * my * (q1 * q2 - q0 * q3) + 2 * mz * (q1 * q3 + q0 * q2);
        const hy = 2 * mx * (q1 * q2 + q0 * q3) + 2 * my * (0.5 - q1 * q1 - q3 * q3) + 2 * mz * (q2 * q3 - q0 * q1);
        const hz = 2 * mx * (q1 * q3 - q0 * q2) + 2 * my * (q2 * q3 + q0 * q1) + 2 * mz * (0.5 - q1 * q1 - q2 * q2);
        const by = Math.hypot(hx, hy);
        const bz = hz;
        const g1 = 2 * by * (q1 * q2 + q0 * q3) + 2 * bz * (q1 * q3 - q0 * q2) - mx;
        const g2 = by * (1 - 2 * q1 * q1 - 2 * q3 * q3) + 2 * bz * (q2 * q3 + q0 * q1) - my;
        const g3 = 2 * by * (q2 * q3 - q0 * q1) + bz * (1 - 2 * q1 * q1 - 2 * q2 * q2) - mz;
        s0 += (2 * by * q3 - 2 * bz * q2) * g1 + 2 * bz * q1 * g2 - 2 * by * q1 * g3;
        s1 += (2 * by * q2 + 2 * bz * q3) * g1 + (-4 * by * q1 + 2 * bz * q0) * g2 + (-2 * by * q0 - 4 * bz * q1) * g3;
        s2 += (2 * by * q1 - 2 * bz * q0) * g1 + 2 * bz * q3 * g2 + (2 * by * q3 - 4 * bz * q2) * g3;
        s3 += (2 * by * q0 + 2 * bz * q1) * g1 + (-4 * by * q3 + 2 * bz * q2) * g2 + 2 * by * q2 * g3;
      }

      const sn = Math.hypot(s0, s1, s2, s3);
      if (sn > 0 && Number.isFinite(sn)) {
        d0 -= this.beta * (s0 / sn);
        d1 -= this.beta * (s1 / sn);
        d2 -= this.beta * (s2 / sn);
        d3 -= this.beta * (s3 / sn);
      }
    }

    this.q = normalize({ w: q0 + d0 * dt, x: q1 + d1 * dt, y: q2 + d2 * dt, z: q3 + d3 * dt });
    return this.output();
  }

  private output(): Quaternion {
    return this.q;
  }
}
