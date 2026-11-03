import { describe, expect, it } from 'vitest';
import { add, cross, dot, length, normalize, scale, sub } from './vector3';

const v = (x: number, y: number, z: number) => ({ x, y, z });

describe('vector3', () => {
  it('adds, subtracts and scales', () => {
    expect(add(v(1, 2, 3), v(4, 5, 6))).toEqual(v(5, 7, 9));
    expect(sub(v(4, 5, 6), v(1, 2, 3))).toEqual(v(3, 3, 3));
    expect(scale(v(1, -2, 3), 2)).toEqual(v(2, -4, 6));
  });

  it('computes dot and cross products (right-handed)', () => {
    expect(dot(v(1, 2, 3), v(4, -5, 6))).toBe(12);
    expect(cross(v(1, 0, 0), v(0, 1, 0))).toEqual(v(0, 0, 1));
    expect(cross(v(0, 1, 0), v(0, 0, 1))).toEqual(v(1, 0, 0));
    expect(cross(v(0, 0, 1), v(1, 0, 0))).toEqual(v(0, 1, 0));
  });

  it('computes length and normalizes', () => {
    expect(length(v(3, 4, 0))).toBe(5);
    const n = normalize(v(0, 3, 4));
    expect(n.y).toBeCloseTo(0.6);
    expect(n.z).toBeCloseTo(0.8);
  });

  it('normalizes the zero vector to zero', () => {
    expect(normalize(v(0, 0, 0))).toEqual(v(0, 0, 0));
  });
});
