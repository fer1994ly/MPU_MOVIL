/** A rotation quaternion. Functions in `math` expect (and return) unit quaternions. */
export interface Quaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

/**
 * Euler angles in radians.
 *
 * Convention: intrinsic Z-Y'-X'' (yaw-pitch-roll), right-handed.
 * - yaw:   rotation about Z (applied first)
 * - pitch: rotation about the new Y' axis
 * - roll:  rotation about the new X'' axis (applied last)
 * Composition is q = qz(yaw) * qy(pitch) * qx(roll). Pitch is in [-PI/2, PI/2].
 */
export interface EulerAngles {
  yaw: number;
  pitch: number;
  roll: number;
}
