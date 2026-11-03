import type { Vector3 } from './vector3';

/** One raw inertial measurement. Timestamps are in milliseconds. */
export interface ImuSample {
  /** Timestamp in milliseconds (monotonic or epoch; only differences matter to filters). */
  t: number;
  /** Angular velocity in rad/s, in the device frame. */
  gyro: Vector3;
  /** Acceleration in m/s^2 in the device frame, including gravity. */
  accel: Vector3;
  /** Optional magnetic field reading (any consistent unit). */
  mag?: Vector3;
}

/** Relative motion estimate. Position is deliberately absent: it cannot be trusted from an IMU alone. */
export interface MotionState {
  /** Acceleration with gravity removed, in m/s^2. */
  linearAcceleration: Vector3;
  /** Short-lived velocity estimate in m/s (reset while stationary). */
  velocity: Vector3;
  /** Displacement in metres since the last reset. Drifts quickly; treat as relative. */
  displacement: Vector3;
  /** True when the device is judged to be at rest. */
  stationary: boolean;
}
