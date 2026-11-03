import { describe, expect, it } from 'vitest';
import { fromAxisAngle, identity } from '@mpu-movil/core';
import { displacementToTranslate3d, quaternionToMatrix3d } from './cube';

/** Applies a CSS matrix3d() string (column-major) to a vector. */
function apply(matrix: string, v: [number, number, number]): number[] {
  const m = matrix.replace('matrix3d(', '').replace(')', '').split(',').map(Number);
  const [x, y, z] = v;
  return [0, 1, 2].map((r) => m[r]! * x + m[4 + r]! * y + m[8 + r]! * z);
}

describe('quaternionToMatrix3d', () => {
  it('maps the identity orientation to the identity matrix', () => {
    expect(quaternionToMatrix3d(identity())).toBe('matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)');
  });

  it('turns the device top edge (CSS -Z) towards world -X (CSS -X) for a +90 deg yaw', () => {
    const m = quaternionToMatrix3d(fromAxisAngle({ x: 0, y: 0, z: 1 }, Math.PI / 2));
    const out = apply(m, [0, 0, -1]);
    expect(out[0]).toBeCloseTo(-1);
    expect(out[1]).toBeCloseTo(0);
    expect(out[2]).toBeCloseTo(0);
  });

  it('keeps the screen normal (CSS -Y, up) pointing up under yaw', () => {
    const m = quaternionToMatrix3d(fromAxisAngle({ x: 0, y: 0, z: 1 }, 1));
    const out = apply(m, [0, -1, 0]);
    expect(out[1]).toBeCloseTo(-1);
  });
});

describe('displacementToTranslate3d', () => {
  it('maps world displacement (Z up) to CSS axes (y down, z towards viewer)', () => {
    // world +X -> CSS +x, world +Z (up) -> CSS -y, world +Y (north, away) -> CSS -z
    expect(displacementToTranslate3d({ x: 0.1, y: 0.2, z: 0.3 }, 1000, 500)).toBe('translate3d(100px,-300px,-200px)');
  });

  it('clamps each axis so drift cannot push the cube off screen', () => {
    expect(displacementToTranslate3d({ x: 5, y: -5, z: 0 }, 1000, 150)).toBe('translate3d(150px,0px,150px)');
  });
});
