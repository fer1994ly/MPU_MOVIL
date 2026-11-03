import { describe, expect, it } from 'vitest';
import { fromAxisAngle, identity, tupleToQuaternion, type PoseFrame, type Quaternion } from '@mpu-movil/core';
import { DeviceSession } from './device-session';

const Z = { x: 0, y: 0, z: 1 };
const deg = (d: number) => (d * Math.PI) / 180;
const frame = (seq: number, t: number, q: Quaternion, over: Partial<PoseFrame> = {}): PoseFrame => ({
  v: 1,
  deviceId: 'd1',
  seq,
  t,
  q: [q.x, q.y, q.z, q.w],
  linAcc: [0, 0, 0],
  vel: [0, 0, 0],
  disp: [0, 0, 0],
  stationary: true,
  ...over,
});
const yawOf = (d: number) => fromAxisAngle(Z, deg(d));

describe('DeviceSession', () => {
  it('turns a frame into a pose and keeps it as last', () => {
    const s = new DeviceSession('d1');
    expect(s.last).toBeUndefined();
    const p = s.update(frame(0, 0, yawOf(30)));
    expect(p?.euler.yaw).toBeCloseTo(30, 6);
    expect(s.last).toBe(p);
  });

  it('drops out-of-order and duplicate frames by seq', () => {
    const s = new DeviceSession('d1');
    expect(s.update(frame(5, 0, yawOf(10)))).toBeDefined();
    expect(s.update(frame(5, 10, yawOf(20)))).toBeUndefined();
    expect(s.update(frame(4, 20, yawOf(30)))).toBeUndefined();
    expect(s.last?.euler.yaw).toBeCloseTo(10, 6);
    expect(s.update(frame(6, 30, yawOf(40)))).toBeDefined();
  });

  it('accepts a restarted sequence after resetSequence()', () => {
    const s = new DeviceSession('d1');
    s.update(frame(50, 0, yawOf(10)));
    s.resetSequence();
    expect(s.update(frame(0, 10, yawOf(20)))).toBeDefined();
  });

  it('computes angular velocity between consecutive poses', () => {
    const s = new DeviceSession('d1');
    s.update(frame(0, 0, yawOf(0)));
    const p = s.update(frame(1, 100, yawOf(10)))!;
    expect(p.angularVelocityDegPerSec).toBeCloseTo(100, 6);
  });

  describe('smoothing', () => {
    it('is off by default (pose equals input)', () => {
      const s = new DeviceSession('d1');
      s.update(frame(0, 0, yawOf(0)));
      expect(s.update(frame(1, 10, yawOf(40)))?.euler.yaw).toBeCloseTo(40, 6);
    });

    it('blends toward new samples with slerp and vector EMA', () => {
      const s = new DeviceSession('d1', { smoothing: 0.75 });
      s.update(frame(0, 0, yawOf(0), { linAcc: [0, 0, 0] }));
      const p = s.update(frame(1, 10, yawOf(40), { linAcc: [4, 0, 0] }))!;
      expect(p.euler.yaw).toBeCloseTo(10, 4); // 0 + (1 - 0.75) * 40
      expect(p.linearAcceleration.x).toBeCloseTo(1, 9);
    });

    it('does not smooth the first pose and keeps the stationary flag unsmoothed', () => {
      const s = new DeviceSession('d1', { smoothing: 0.9 });
      const p = s.update(frame(0, 0, yawOf(40), { stationary: false }))!;
      expect(p.euler.yaw).toBeCloseTo(40, 6);
      expect(p.stationary).toBe(false);
    });

    it('rejects an out-of-range smoothing factor', () => {
      expect(() => new DeviceSession('d1', { smoothing: 1 })).toThrow(RangeError);
      expect(() => new DeviceSession('d1', { smoothing: -0.1 })).toThrow(RangeError);
    });
  });

  describe('interpolateAt', () => {
    it('is undefined before any pose and returns the only pose with one', () => {
      const s = new DeviceSession('d1');
      expect(s.interpolateAt(5)).toBeUndefined();
      const p = s.update(frame(0, 0, yawOf(10)));
      expect(s.interpolateAt(5)).toBe(p);
    });

    it('slerps between the last two poses and clamps outside their time range', () => {
      const s = new DeviceSession('d1');
      s.update(frame(0, 0, yawOf(0)));
      s.update(frame(1, 100, yawOf(40), { linAcc: [8, 0, 0] }));
      const mid = s.interpolateAt(50)!;
      expect(mid.euler.yaw).toBeCloseTo(20, 4);
      expect(mid.linearAcceleration.x).toBeCloseTo(4, 9);
      expect(mid.t).toBe(50);
      expect(s.interpolateAt(-10)!.euler.yaw).toBeCloseTo(0, 6);
      expect(s.interpolateAt(500)!.euler.yaw).toBeCloseTo(40, 6);
    });
  });

  describe('server-side calibration', () => {
    it('setReference() zeroes the current orientation and clearReference() restores it', () => {
      const s = new DeviceSession('d1');
      s.update(frame(0, 0, yawOf(50)));
      expect(s.setReference()).toBe(true);
      expect(s.update(frame(1, 10, yawOf(80)))?.euler.yaw).toBeCloseTo(30, 6);
      s.clearReference();
      expect(s.update(frame(2, 20, yawOf(80)))?.euler.yaw).toBeCloseTo(80, 6);
    });

    it('setReference(q) uses an explicit reference and setReference() is false without poses', () => {
      const s = new DeviceSession('d1');
      expect(s.setReference()).toBe(false);
      s.setReference(yawOf(10));
      expect(s.update(frame(0, 0, yawOf(40)))?.euler.yaw).toBeCloseTo(30, 6);
    });

    it('applies the reference after smoothing, using the raw smoothed orientation', () => {
      const s = new DeviceSession('d1', { smoothing: 0.5 });
      s.update(frame(0, 0, yawOf(0)));
      s.setReference(yawOf(10));
      const p = s.update(frame(1, 10, yawOf(40)))!; // smoothed raw = 20 -> relative 10
      expect(p.euler.yaw).toBeCloseTo(10, 4);
    });
  });

  it('exposes the decoded (re-normalised) quaternion without a reference', () => {
    const s = new DeviceSession('d1');
    const q = yawOf(33);
    const p = s.update(frame(0, 0, q))!;
    const expected = tupleToQuaternion([q.x, q.y, q.z, q.w]);
    expect(p.quaternion.z).toBeCloseTo(expected.z, 12);
    expect(p.quaternion.w).toBeCloseTo(expected.w, 12);
    expect(identity().w).toBe(1);
  });
});
