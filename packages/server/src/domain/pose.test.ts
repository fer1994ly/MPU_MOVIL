import { describe, expect, it } from 'vitest';
import { fromAxisAngle, fromEuler, identity, type Quaternion } from '@mpu-movil/core';
import { createPose, type PoseParts } from './pose';

const zero = { x: 0, y: 0, z: 0 };
const parts = (q: Quaternion, over: Partial<PoseParts> = {}): PoseParts => ({
  deviceId: 'd1',
  seq: 0,
  t: 0,
  quaternion: q,
  linearAcceleration: zero,
  velocity: zero,
  displacement: zero,
  stationary: true,
  ...over,
});
const deg = (d: number) => (d * Math.PI) / 180;
const Z = { x: 0, y: 0, z: 1 };

describe('createPose', () => {
  it('maps the identity quaternion to zero angles and the canonical axes', () => {
    const p = createPose(parts(identity()));
    expect(p.euler.yaw).toBeCloseTo(0);
    expect(p.euler.pitch).toBeCloseTo(0);
    expect(p.euler.roll).toBeCloseTo(0);
    expect(p.forward).toEqual({ x: 0, y: 1, z: 0 });
    expect(p.up).toEqual({ x: 0, y: 0, z: 1 });
    expect(p.right).toEqual({ x: 1, y: 0, z: 0 });
  });

  it('reports euler angles in degrees and radians', () => {
    const p = createPose(parts(fromEuler({ yaw: deg(90), pitch: deg(20), roll: deg(-30) })));
    expect(p.euler.yaw).toBeCloseTo(90, 6);
    expect(p.euler.pitch).toBeCloseTo(20, 6);
    expect(p.euler.roll).toBeCloseTo(-30, 6);
    expect(p.eulerRad.yaw).toBeCloseTo(Math.PI / 2, 9);
  });

  it('rotates forward/up/right into the world frame (yaw 90 deg turns +Y into -X)', () => {
    const p = createPose(parts(fromAxisAngle(Z, deg(90))));
    expect(p.forward.x).toBeCloseTo(-1);
    expect(p.forward.y).toBeCloseTo(0);
    expect(p.right.y).toBeCloseTo(1);
    expect(p.up.z).toBeCloseTo(1);
  });

  it('computes rotation delta and angular velocity against the previous pose', () => {
    const a = createPose(parts(identity(), { t: 0 }));
    const b = createPose(parts(fromAxisAngle(Z, deg(10)), { t: 100, seq: 1 }), a);
    expect(b.deltaRotationDeg).toBeCloseTo(10, 6);
    expect(b.angularVelocityDegPerSec).toBeCloseTo(100, 6);
  });

  it('has zero delta without a previous pose and zero velocity when dt <= 0', () => {
    const a = createPose(parts(fromAxisAngle(Z, deg(10))));
    expect(a.deltaRotationDeg).toBe(0);
    expect(a.angularVelocityDegPerSec).toBe(0);
    const b = createPose(parts(identity(), { t: 0 }), a);
    expect(b.angularVelocityDegPerSec).toBe(0);
  });

  it('passes motion fields through and is frozen', () => {
    const p = createPose(
      parts(identity(), { linearAcceleration: { x: 1, y: 2, z: 3 }, stationary: false, seq: 7, t: 55 }),
    );
    expect(p.linearAcceleration).toEqual({ x: 1, y: 2, z: 3 });
    expect(p.stationary).toBe(false);
    expect(p.seq).toBe(7);
    expect(p.t).toBe(55);
    expect(Object.isFrozen(p)).toBe(true);
  });

  describe('relativeTo', () => {
    it('returns the rotation relative to a quaternion reference', () => {
      const p = createPose(parts(fromAxisAngle(Z, deg(100))));
      const rel = p.relativeTo(fromAxisAngle(Z, deg(40)));
      expect(rel.euler.yaw).toBeCloseTo(60, 6);
      expect(rel.eulerRad.yaw).toBeCloseTo(deg(60), 9);
      expect(rel.quaternion.w).toBeCloseTo(Math.cos(deg(30)), 9);
    });

    it('accepts another pose as the reference', () => {
      const ref = createPose(parts(fromAxisAngle(Z, deg(40))));
      const p = createPose(parts(fromAxisAngle(Z, deg(100))));
      expect(p.relativeTo(ref).euler.yaw).toBeCloseTo(60, 6);
    });
  });
});
