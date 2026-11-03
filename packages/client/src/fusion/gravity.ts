import { normalize, vector3, type Quaternion, type Vector3 } from '@mpu-movil/core';

/** Standard gravity in m/s^2. */
export const GRAVITY = 9.80665;

/** Gaps between samples larger than this (seconds) make filters re-initialise from the accelerometer. */
export const MAX_DT_SECONDS = 0.5;

/**
 * Device->world rotation (world Z up) that maps the measured gravity direction `accel`
 * (device frame, includes gravity) onto world +Z, using the shortest arc (yaw = 0).
 * Returns null when the reading has no usable direction.
 */
export function orientationFromAccel(accel: Vector3): Quaternion | null {
  const len = vector3.length(accel);
  if (!(len > 1e-9)) return null;
  return shortestArc(vector3.scale(accel, 1 / len), { x: 0, y: 0, z: 1 });
}

/** Shortest-arc rotation taking unit vector `from` to unit vector `to`. */
export function shortestArc(from: Vector3, to: Vector3): Quaternion {
  const d = vector3.dot(from, to);
  if (d < -1 + 1e-9) {
    // Opposite vectors: 180 degrees about any axis perpendicular to `from`.
    const axis = Math.abs(from.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    const p = vector3.normalize(vector3.cross(from, axis));
    return { x: p.x, y: p.y, z: p.z, w: 0 };
  }
  const c = vector3.cross(from, to);
  return normalize({ x: c.x, y: c.y, z: c.z, w: 1 + d });
}
