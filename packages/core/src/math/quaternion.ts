import type { EulerAngles, Quaternion } from '../domain/quaternion';
import type { Vector3 } from '../domain/vector3';
import { cross, normalize as normalizeVector, scale, add } from './vector3';

const HALF_PI = Math.PI / 2;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const identity = (): Quaternion => ({ x: 0, y: 0, z: 0, w: 1 });

export const conjugate = (q: Quaternion): Quaternion => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

/** Hamilton product a * b. Applies `b` first, then `a`. */
export const multiply = (a: Quaternion, b: Quaternion): Quaternion => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});

/** Scales to unit length; a zero quaternion becomes the identity. */
export const normalize = (q: Quaternion): Quaternion => {
  const n = Math.hypot(q.x, q.y, q.z, q.w);
  return n === 0 ? identity() : { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
};

/** Multiplicative inverse; equals the conjugate for unit quaternions. */
export const inverse = (q: Quaternion): Quaternion => {
  const n2 = q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w;
  if (n2 === 0) return identity();
  return { x: -q.x / n2, y: -q.y / n2, z: -q.z / n2, w: q.w / n2 };
};

/** Rotation of `angle` radians about `axis` (right-handed). The axis need not be unit length. */
export const fromAxisAngle = (axis: Vector3, angle: number): Quaternion => {
  const a = normalizeVector(axis);
  const s = Math.sin(angle / 2);
  return { x: a.x * s, y: a.y * s, z: a.z * s, w: Math.cos(angle / 2) };
};

/** Builds q = qz(yaw) * qy(pitch) * qx(roll). See `EulerAngles` for the convention. */
export const fromEuler = ({ yaw, pitch, roll }: EulerAngles): Quaternion => {
  const cy = Math.cos(yaw / 2);
  const sy = Math.sin(yaw / 2);
  const cp = Math.cos(pitch / 2);
  const sp = Math.sin(pitch / 2);
  const cr = Math.cos(roll / 2);
  const sr = Math.sin(roll / 2);
  return {
    x: sr * cp * cy - cr * sp * sy,
    y: cr * sp * cy + sr * cp * sy,
    z: cr * cp * sy - sr * sp * cy,
    w: cr * cp * cy + sr * sp * sy,
  };
};

/**
 * Extracts yaw/pitch/roll (radians) from a quaternion. Pitch is clamped to [-PI/2, PI/2].
 * At gimbal lock (pitch = +/-90 degrees) roll is set to 0 and the whole remaining
 * rotation is reported as yaw, so `fromEuler(toEuler(q))` still reproduces `q`.
 */
export const toEuler = (q: Quaternion): EulerAngles => {
  const sinp = 2 * (q.w * q.y - q.z * q.x);
  if (sinp >= 1 - 1e-9 || sinp <= -1 + 1e-9) {
    const r11 = 1 - 2 * (q.x * q.x + q.z * q.z);
    const r12 = 2 * (q.y * q.z - q.w * q.x);
    const up = sinp > 0;
    return { yaw: Math.atan2(up ? r12 : -r12, r11), pitch: up ? HALF_PI : -HALF_PI, roll: 0 };
  }
  return {
    yaw: Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z)),
    pitch: Math.asin(clamp(sinp, -1, 1)),
    roll: Math.atan2(2 * (q.w * q.x + q.y * q.z), 1 - 2 * (q.x * q.x + q.y * q.y)),
  };
};

/** Rotates vector `v` by unit quaternion `q`. */
export const rotateVector = (q: Quaternion, v: Vector3): Vector3 => {
  const u: Vector3 = { x: q.x, y: q.y, z: q.z };
  const t = scale(cross(u, v), 2);
  return add(add(v, scale(t, q.w)), cross(u, t));
};

/** Spherical linear interpolation along the shortest path. `t` is typically in [0, 1]. */
export const slerp = (a: Quaternion, b: Quaternion, t: number): Quaternion => {
  let d = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  const sign = d < 0 ? -1 : 1;
  d *= sign;
  const bx = b.x * sign;
  const by = b.y * sign;
  const bz = b.z * sign;
  const bw = b.w * sign;
  if (d > 0.9995) {
    // Nearly parallel: linear interpolation avoids dividing by a tiny sine.
    return normalize({
      x: a.x + (bx - a.x) * t,
      y: a.y + (by - a.y) * t,
      z: a.z + (bz - a.z) * t,
      w: a.w + (bw - a.w) * t,
    });
  }
  const theta = Math.acos(clamp(d, -1, 1));
  const sinTheta = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sinTheta;
  const wb = Math.sin(t * theta) / sinTheta;
  return { x: a.x * wa + bx * wb, y: a.y * wa + by * wb, z: a.z * wa + bz * wb, w: a.w * wa + bw * wb };
};

/** Smallest rotation angle (radians, in [0, PI]) between two unit quaternions. */
export const angleBetween = (a: Quaternion, b: Quaternion): number => {
  const d = Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w);
  return 2 * Math.acos(clamp(d, 0, 1));
};

/** Rotation that takes `from` to `to`: inverse(from) * to. */
export const relative = (from: Quaternion, to: Quaternion): Quaternion => multiply(inverse(from), to);
