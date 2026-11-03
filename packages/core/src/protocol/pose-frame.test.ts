import { describe, expect, it } from 'vitest';
import {
  InvalidFrameError,
  PROTOCOL_VERSION,
  quaternionToTuple,
  toPoseFrame,
  tupleToQuaternion,
  tupleToVector3,
  validatePoseFrame,
  vector3ToTuple,
} from './pose-frame';

const valid = () => ({
  v: 1,
  deviceId: 'phone-1',
  seq: 7,
  t: 1234.5,
  q: [0, 0, 0, 1],
  linAcc: [0.1, 0.2, 0.3],
  vel: [0, 0, 0],
  disp: [1, 2, 3],
  stationary: false,
});

describe('tuple converters', () => {
  it('round-trips vectors and quaternions', () => {
    expect(vector3ToTuple({ x: 1, y: 2, z: 3 })).toEqual([1, 2, 3]);
    expect(tupleToVector3([1, 2, 3])).toEqual({ x: 1, y: 2, z: 3 });
    expect(quaternionToTuple({ x: 1, y: 2, z: 3, w: 4 })).toEqual([1, 2, 3, 4]);
    expect(tupleToQuaternion([1, 2, 3, 4])).toEqual({ x: 1, y: 2, z: 3, w: 4 });
  });
});

describe('toPoseFrame', () => {
  it('builds a versioned frame from domain objects', () => {
    const frame = toPoseFrame({
      deviceId: 'd',
      seq: 3,
      t: 10,
      orientation: { x: 0, y: 0, z: 0, w: 1 },
      motion: {
        linearAcceleration: { x: 1, y: 2, z: 3 },
        velocity: { x: 4, y: 5, z: 6 },
        displacement: { x: 7, y: 8, z: 9 },
        stationary: true,
      },
    });
    expect(frame).toEqual({
      v: PROTOCOL_VERSION,
      deviceId: 'd',
      seq: 3,
      t: 10,
      q: [0, 0, 0, 1],
      linAcc: [1, 2, 3],
      vel: [4, 5, 6],
      disp: [7, 8, 9],
      stationary: true,
    });
  });
});

describe('validatePoseFrame', () => {
  it('accepts a valid frame and returns a clean copy', () => {
    const input = { ...valid(), extra: 'ignored' };
    const frame = validatePoseFrame(input);
    expect(frame).toEqual(valid());
    expect('extra' in frame).toBe(false);
  });

  it.each([
    ['null', null, /object/],
    ['a string', 'x', /object/],
    ['an array', [], /object/],
    ['wrong version', { ...valid(), v: 2 }, /version/],
    ['missing version', { ...valid(), v: undefined }, /version/],
    ['empty deviceId', { ...valid(), deviceId: '' }, /deviceId/],
    ['numeric deviceId', { ...valid(), deviceId: 5 }, /deviceId/],
    ['negative seq', { ...valid(), seq: -1 }, /seq/],
    ['fractional seq', { ...valid(), seq: 1.5 }, /seq/],
    ['seq above u32', { ...valid(), seq: 2 ** 32 }, /seq/],
    ['NaN t', { ...valid(), t: NaN }, /\bt\b/],
    ['short q', { ...valid(), q: [0, 0, 1] }, /\bq\b/],
    ['non-array vel', { ...valid(), vel: 'abc' }, /\bvel\b/],
    ['non-finite linAcc', { ...valid(), linAcc: [0, Infinity, 0] }, /linAcc/],
    ['string in disp', { ...valid(), disp: [0, '1', 0] }, /disp/],
    ['non-boolean stationary', { ...valid(), stationary: 1 }, /stationary/],
  ])('rejects %s', (_name, input, message) => {
    expect(() => validatePoseFrame(input)).toThrow(InvalidFrameError);
    expect(() => validatePoseFrame(input)).toThrow(message);
  });

  it('InvalidFrameError is a named Error', () => {
    const err = new InvalidFrameError('boom');
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('InvalidFrameError');
  });
});
