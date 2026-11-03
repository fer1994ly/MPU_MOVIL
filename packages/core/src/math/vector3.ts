import type { Vector3 } from '../domain/vector3';

export const add = (a: Vector3, b: Vector3): Vector3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });

export const sub = (a: Vector3, b: Vector3): Vector3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });

export const scale = (a: Vector3, s: number): Vector3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });

export const dot = (a: Vector3, b: Vector3): number => a.x * b.x + a.y * b.y + a.z * b.z;

export const cross = (a: Vector3, b: Vector3): Vector3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});

export const length = (a: Vector3): number => Math.hypot(a.x, a.y, a.z);

/** Returns a unit vector, or the zero vector when the input has zero length. */
export const normalize = (a: Vector3): Vector3 => {
  const len = length(a);
  return len === 0 ? { x: 0, y: 0, z: 0 } : scale(a, 1 / len);
};
