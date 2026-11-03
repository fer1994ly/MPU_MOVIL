import { describe, expect, it } from 'vitest';
import type { Quaternion, Vector3 } from '../domain';
import {
  angleBetween,
  conjugate,
  fromAxisAngle,
  fromEuler,
  identity,
  inverse,
  multiply,
  normalize,
  relative,
  rotateVector,
  slerp,
  toEuler,
} from './quaternion';

const H = Math.PI / 2;
const close = (a: Vector3, b: Vector3, d = 6) => {
  expect(a.x).toBeCloseTo(b.x, d);
  expect(a.y).toBeCloseTo(b.y, d);
  expect(a.z).toBeCloseTo(b.z, d);
};
const sameRotation = (a: Quaternion, b: Quaternion) => {
  const s = Math.sign(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w) || 1;
  expect(a.x).toBeCloseTo(s * b.x, 6);
  expect(a.y).toBeCloseTo(s * b.y, 6);
  expect(a.z).toBeCloseTo(s * b.z, 6);
  expect(a.w).toBeCloseTo(s * b.w, 6);
};

describe('quaternion basics', () => {
  it('identity does not rotate', () => {
    close(rotateVector(identity(), { x: 1, y: 2, z: 3 }), { x: 1, y: 2, z: 3 });
  });

  it('normalize yields unit length and falls back to identity for zero', () => {
    expect(normalize({ x: 0, y: 0, z: 0, w: 2 })).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(normalize({ x: 0, y: 0, z: 0, w: 0 })).toEqual(identity());
  });

  it('conjugate negates the vector part; inverse undoes a rotation', () => {
    const q = fromAxisAngle({ x: 0, y: 0, z: 1 }, 0.7);
    expect(conjugate(q)).toEqual({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
    sameRotation(multiply(q, inverse(q)), identity());
  });

  it('inverse works for non-unit quaternions', () => {
    const q = { x: 0, y: 0, z: 2, w: 2 };
    const p = multiply(q, inverse(q));
    expect(p.w).toBeCloseTo(1);
    expect(p.z).toBeCloseTo(0);
  });
});

describe('fromAxisAngle / rotateVector (90 degrees)', () => {
  it('about X maps Y to Z', () => {
    close(rotateVector(fromAxisAngle({ x: 1, y: 0, z: 0 }, H), { x: 0, y: 1, z: 0 }), { x: 0, y: 0, z: 1 });
  });
  it('about Y maps Z to X', () => {
    close(rotateVector(fromAxisAngle({ x: 0, y: 1, z: 0 }, H), { x: 0, y: 0, z: 1 }), { x: 1, y: 0, z: 0 });
  });
  it('about Z maps X to Y', () => {
    close(rotateVector(fromAxisAngle({ x: 0, y: 0, z: 1 }, H), { x: 1, y: 0, z: 0 }), { x: 0, y: 1, z: 0 });
  });
  it('normalizes a non-unit axis', () => {
    close(rotateVector(fromAxisAngle({ x: 0, y: 0, z: 5 }, H), { x: 1, y: 0, z: 0 }), { x: 0, y: 1, z: 0 });
  });
});

describe('multiply', () => {
  it('composes right-to-left (applies the right operand first)', () => {
    const rx = fromAxisAngle({ x: 1, y: 0, z: 0 }, H);
    const rz = fromAxisAngle({ x: 0, y: 0, z: 1 }, H);
    // Y --rx--> Z --rz--> Z
    close(rotateVector(multiply(rz, rx), { x: 0, y: 1, z: 0 }), { x: 0, y: 0, z: 1 });
    // X --rz--> Y --rx--> Z
    close(rotateVector(multiply(rx, rz), { x: 1, y: 0, z: 0 }), { x: 0, y: 0, z: 1 });
  });
});

describe('euler conversion', () => {
  it('fromEuler for a single axis matches axis-angle', () => {
    sameRotation(fromEuler({ yaw: H, pitch: 0, roll: 0 }), fromAxisAngle({ x: 0, y: 0, z: 1 }, H));
    sameRotation(fromEuler({ yaw: 0, pitch: H / 2, roll: 0 }), fromAxisAngle({ x: 0, y: 1, z: 0 }, H / 2));
    sameRotation(fromEuler({ yaw: 0, pitch: 0, roll: H }), fromAxisAngle({ x: 1, y: 0, z: 0 }, H));
  });

  it('is intrinsic Z-Y-X: q = qz * qy * qx', () => {
    const e = { yaw: 0.3, pitch: -0.4, roll: 0.5 };
    const expected = multiply(
      multiply(fromAxisAngle({ x: 0, y: 0, z: 1 }, e.yaw), fromAxisAngle({ x: 0, y: 1, z: 0 }, e.pitch)),
      fromAxisAngle({ x: 1, y: 0, z: 0 }, e.roll),
    );
    sameRotation(fromEuler(e), expected);
  });

  it('round-trips fromEuler -> toEuler', () => {
    for (const yaw of [-3, -1, 0, 0.5, 2.9]) {
      for (const pitch of [-1.4, -0.5, 0, 0.7, 1.4]) {
        for (const roll of [-3, -0.2, 0, 1.1, 3]) {
          const e = toEuler(fromEuler({ yaw, pitch, roll }));
          expect(e.yaw).toBeCloseTo(yaw, 6);
          expect(e.pitch).toBeCloseTo(pitch, 6);
          expect(e.roll).toBeCloseTo(roll, 6);
        }
      }
    }
  });

  it('clamps pitch to +/-90 degrees without NaN near gimbal lock', () => {
    for (const pitch of [H, -H]) {
      const e = toEuler(fromEuler({ yaw: 0.4, pitch, roll: 0.2 }));
      expect(Number.isNaN(e.pitch)).toBe(false);
      expect(e.pitch).toBeCloseTo(pitch, 6);
      expect(Math.abs(e.pitch)).toBeLessThanOrEqual(H);
    }
    // a slightly non-unit quaternion can push asin's argument past 1; must not produce NaN
    const q = { x: 0, y: 0.7071068, z: 0, w: 0.7071068 };
    expect(Number.isNaN(toEuler(q).pitch)).toBe(false);
  });

  it('keeps the rotation consistent at gimbal lock', () => {
    const q = fromEuler({ yaw: 0.4, pitch: H, roll: 0.2 });
    sameRotation(fromEuler(toEuler(q)), q);
  });
});

describe('slerp', () => {
  const a = fromAxisAngle({ x: 0, y: 0, z: 1 }, 0);
  const b = fromAxisAngle({ x: 0, y: 0, z: 1 }, H);

  it('returns the endpoints at t=0 and t=1', () => {
    sameRotation(slerp(a, b, 0), a);
    sameRotation(slerp(a, b, 1), b);
  });

  it('returns the midpoint at t=0.5', () => {
    sameRotation(slerp(a, b, 0.5), fromAxisAngle({ x: 0, y: 0, z: 1 }, H / 2));
  });

  it('takes the shortest path when the dot product is negative', () => {
    const nb = { x: -b.x, y: -b.y, z: -b.z, w: -b.w };
    sameRotation(slerp(a, nb, 0.5), fromAxisAngle({ x: 0, y: 0, z: 1 }, H / 2));
  });

  it('handles identical quaternions', () => {
    sameRotation(slerp(a, a, 0.5), a);
  });
});

describe('angleBetween / relative', () => {
  it('measures the angle between rotations', () => {
    const a = fromAxisAngle({ x: 1, y: 0, z: 0 }, 0.2);
    const b = fromAxisAngle({ x: 1, y: 0, z: 0 }, 0.2 + H);
    expect(angleBetween(a, b)).toBeCloseTo(H, 6);
    expect(angleBetween(a, a)).toBeCloseTo(0, 6);
  });

  it('is shortest-path and sign independent', () => {
    const b = fromAxisAngle({ x: 0, y: 0, z: 1 }, H);
    const nb = { x: -b.x, y: -b.y, z: -b.z, w: -b.w };
    expect(angleBetween(identity(), nb)).toBeCloseTo(H, 6);
  });

  it('relative(from,to) = inverse(from) * to', () => {
    const from = fromEuler({ yaw: 0.5, pitch: 0.2, roll: -0.3 });
    const to = fromEuler({ yaw: 1.5, pitch: -0.1, roll: 0.4 });
    sameRotation(multiply(from, relative(from, to)), to);
    sameRotation(relative(from, from), identity());
  });
});
