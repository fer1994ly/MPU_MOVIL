import { describe, expect, it } from 'vitest';
import { fromAxisAngle, identity, type ImuSample, type MotionState, type Quaternion } from '@mpu-movil/core';
import { ZuptMotionEstimator } from './zupt-motion-estimator';

const G = 9.80665;
const DT = 10; // ms

const flat = (i: number, over: Partial<ImuSample> = {}): ImuSample => ({
  t: i * DT,
  gyro: { x: 0, y: 0, z: 0 },
  accel: { x: 0, y: 0, z: G },
  ...over,
});

const run = (
  est: ZuptMotionEstimator,
  from: number,
  count: number,
  make: (i: number) => ImuSample,
  q: Quaternion = identity(),
): MotionState => {
  let s!: MotionState;
  for (let i = from; i < from + count; i++) s = est.update(make(i), q);
  return s;
};

describe('ZuptMotionEstimator', () => {
  it('reports no motion for stationary samples', () => {
    const est = new ZuptMotionEstimator();
    const s = run(est, 0, 50, (i) => flat(i));
    expect(s.stationary).toBe(true);
    expect(Math.hypot(s.linearAcceleration.x, s.linearAcceleration.y, s.linearAcceleration.z)).toBeLessThan(1e-6);
    expect(s.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(s.displacement).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('is not stationary before the window has elapsed', () => {
    const est = new ZuptMotionEstimator({ stationaryWindowMs: 150 });
    const s = run(est, 0, 5, (i) => flat(i)); // 40 ms
    expect(s.stationary).toBe(false);
  });

  it('integrates constant world-X acceleration: v = a t, d = a t^2 / 2', () => {
    const est = new ZuptMotionEstimator();
    const a = 4;
    run(est, 0, 30, (i) => flat(i)); // settle at rest
    const s = run(est, 30, 100, (i) => flat(i, { accel: { x: a, y: 0, z: G } }));
    expect(s.stationary).toBe(false);
    expect(s.linearAcceleration.x).toBeCloseTo(a, 6);
    expect(s.velocity.x).toBeCloseTo(a * 1.0, 1); // 100 intervals x 10 ms
    expect(s.displacement.x).toBeCloseTo(0.5 * a * 1.0 * 1.0, 1);
    expect(s.velocity.y).toBeCloseTo(0, 6);
    expect(s.velocity.z).toBeCloseTo(0, 6);
  });

  it('rotates device acceleration into the world frame before removing gravity', () => {
    const est = new ZuptMotionEstimator();
    // Device yawed 90deg about Z: device +X maps to world +Y.
    const q = fromAxisAngle({ x: 0, y: 0, z: 1 }, Math.PI / 2);
    const s = run(est, 0, 20, (i) => flat(i, { accel: { x: 4, y: 0, z: G } }), q);
    expect(s.linearAcceleration.y).toBeCloseTo(4, 6);
    expect(s.linearAcceleration.x).toBeCloseTo(0, 6);
  });

  it('zeroes velocity once the device returns to rest', () => {
    const est = new ZuptMotionEstimator();
    run(est, 0, 30, (i) => flat(i));
    const moving = run(est, 30, 50, (i) => flat(i, { accel: { x: 4, y: 0, z: G } }));
    expect(moving.velocity.x).toBeGreaterThan(1);
    const rest = run(est, 80, 30, (i) => flat(i)); // 300 ms at rest
    expect(rest.stationary).toBe(true);
    expect(rest.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(rest.displacement.x).toBeGreaterThan(0); // displacement is kept by default
  });

  it('does not treat a rotating device as stationary', () => {
    const est = new ZuptMotionEstimator();
    const s = run(est, 0, 50, (i) => flat(i, { gyro: { x: 0, y: 0, z: 1 } }));
    expect(s.stationary).toBe(false);
  });

  it('decays displacement while stationary when enabled', () => {
    const est = new ZuptMotionEstimator({ decayDisplacementWhenStationary: true, displacementDecayTimeConstantMs: 200 });
    run(est, 0, 30, (i) => flat(i));
    const moving = run(est, 30, 50, (i) => flat(i, { accel: { x: 4, y: 0, z: G } }));
    const rest = run(est, 80, 100, (i) => flat(i)); // 1 s at rest
    expect(rest.displacement.x).toBeLessThan(moving.displacement.x * 0.2);
  });

  it('resets displacement after being stationary for resetDisplacementAfterMs', () => {
    const est = new ZuptMotionEstimator({ resetDisplacementAfterMs: 500 });
    run(est, 0, 30, (i) => flat(i));
    run(est, 30, 50, (i) => flat(i, { accel: { x: 4, y: 0, z: G } }));
    const rest = run(est, 80, 100, (i) => flat(i)); // 1 s at rest
    expect(rest.displacement).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('reset() clears velocity and displacement', () => {
    const est = new ZuptMotionEstimator();
    run(est, 0, 30, (i) => flat(i));
    run(est, 30, 50, (i) => flat(i, { accel: { x: 4, y: 0, z: G } }));
    est.reset();
    const s = est.update(flat(200), identity());
    expect(s.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(s.displacement).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('ignores non-positive dt and does not integrate across huge gaps', () => {
    const est = new ZuptMotionEstimator();
    run(est, 0, 30, (i) => flat(i));
    const a = est.update(flat(30, { accel: { x: 4, y: 0, z: G } }), identity());
    const b = est.update(flat(30, { accel: { x: 400, y: 0, z: G } }), identity());
    expect(b.velocity).toEqual(a.velocity);
    const c = est.update(flat(10_000, { accel: { x: 4, y: 0, z: G } }), identity());
    expect(Number.isFinite(c.velocity.x)).toBe(true);
    expect(c.velocity.x).toBeLessThan(0.5);
  });
});
