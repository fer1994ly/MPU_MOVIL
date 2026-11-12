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
  v: 2,
  deviceId: 'phone-1',
  seq: 7,
  t: 1234.5,
  q: [0, 0, 0, 1],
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
    });
    expect(frame).toEqual({
      v: PROTOCOL_VERSION,
      deviceId: 'd',
      seq: 3,
      t: 10,
      q: [0, 0, 0, 1],
    });
  });
});

describe('validatePoseFrame', () => {
  it('accepts a valid frame and returns a clean copy', () => {
    const input = { ...valid(), extra: 'ignored', disp: [1, 2, 3], stationary: true };
    const frame = validatePoseFrame(input);
    expect(frame).toEqual(valid());
    expect('extra' in frame).toBe(false);
    expect('disp' in frame).toBe(false);
    expect('stationary' in frame).toBe(false);
  });

  it.each([
    ['null', null, /object/],
    ['a string', 'x', /object/],
    ['an array', [], /object/],
    ['wrong version', { ...valid(), v: 1 }, /version 1.*expected 2/],
    ['missing version', { ...valid(), v: undefined }, /version/],
    ['empty deviceId', { ...valid(), deviceId: '' }, /deviceId/],
    ['numeric deviceId', { ...valid(), deviceId: 5 }, /deviceId/],
    ['negative seq', { ...valid(), seq: -1 }, /seq/],
    ['fractional seq', { ...valid(), seq: 1.5 }, /seq/],
    ['seq above u32', { ...valid(), seq: 2 ** 32 }, /seq/],
    ['NaN t', { ...valid(), t: NaN }, /\bt\b/],
    ['short q', { ...valid(), q: [0, 0, 1] }, /\bq\b/],
    ['non-finite q', { ...valid(), q: [0, Infinity, 0, 1] }, /"q"/],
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
