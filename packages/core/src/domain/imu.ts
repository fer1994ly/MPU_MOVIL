import type { Vector3 } from './vector3';

/** One raw inertial measurement. Timestamps are in milliseconds. */
export interface ImuSample {
  /** Timestamp in milliseconds (monotonic or epoch; only differences matter to filters). */
  t: number;
  /** Angular velocity in rad/s, in the device frame. */
  gyro: Vector3;
  /** Acceleration in m/s^2 in the device frame, including gravity. Used only as the gravity reference for orientation filters. */
  accel: Vector3;
  /** Optional magnetic field reading (any consistent unit). */
  mag?: Vector3;
}
