import { describe, expect, it } from 'vitest';
import {
  angleBetween,
  fromEuler,
  identity,
  rotateVector,
  conjugate,
  toEuler,
  type ImuSample,
  type OrientationFilter,
  type Quaternion,
} from '@mpu-movil/core';
import { ComplementaryFilter } from './complementary-filter';
import { MadgwickFilter, hasUsableMagnetometer } from './madgwick-filter';

const G = 9.80665;
const DT = 10; // ms (100 Hz)

/** Accelerometer reading (device frame) of a device whose device->world rotation is `q`. */
const accelFor = (q: Quaternion) => {
  const a = rotateVector(conjugate(q), { x: 0, y: 0, z: G });
  return a;
};

const sample = (i: number, over: Partial<ImuSample> = {}): ImuSample => ({
  t: i * DT,
  gyro: { x: 0, y: 0, z: 0 },
  accel: { x: 0, y: 0, z: G },
  ...over,
});

const norm = (q: Quaternion) => Math.hypot(q.x, q.y, q.z, q.w);

const factories: Array<[string, () => OrientationFilter]> = [
  ['MadgwickFilter', () => new MadgwickFilter()],
  ['ComplementaryFilter', () => new ComplementaryFilter()],
];

describe.each(factories)('%s', (_name, make) => {
  it('stays near identity for a stationary flat phone', () => {
    const f = make();
    let q = identity();
    for (let i = 0; i < 300; i++) q = f.update(sample(i));
    expect(angleBetween(q, identity())).toBeLessThan(1e-3);
  });

  it('integrates a constant yaw rate to the expected angle', () => {
    const f = make();
    let q = identity();
    for (let i = 0; i <= 100; i++) q = f.update(sample(i, { gyro: { x: 0, y: 0, z: 1 } }));
    // first sample only initialises, so 100 intervals x 10 ms x 1 rad/s = 1 rad
    expect(toEuler(q).yaw).toBeCloseTo(1, 1);
    expect(toEuler(q).pitch).toBeCloseTo(0, 2);
    expect(toEuler(q).roll).toBeCloseTo(0, 2);
  });

  it('initialises from the first accelerometer reading', () => {
    const f = make();
    const target = fromEuler({ yaw: 0, pitch: 0.4, roll: -0.3 });
    const q = f.update(sample(0, { accel: accelFor(target) }));
    const e = toEuler(q);
    expect(e.pitch).toBeCloseTo(0.4, 2);
    expect(e.roll).toBeCloseTo(-0.3, 2);
  });

  it('converges to the tilt of a static tilted accelerometer', () => {
    const f = make();
    f.update(sample(0)); // starts flat
    const target = fromEuler({ yaw: 0, pitch: 0.5, roll: 0.3 });
    const accel = accelFor(target);
    let q = identity();
    for (let i = 1; i < 2000; i++) q = f.update(sample(i, { accel }));
    const e = toEuler(q);
    expect(e.pitch).toBeCloseTo(0.5, 1);
    expect(e.roll).toBeCloseTo(0.3, 1);
  });

  it('always outputs unit quaternions, even with odd input', () => {
    const f = make();
    const inputs: ImuSample[] = [
      sample(0, { accel: { x: 0, y: 0, z: 0 } }),
      sample(1, { gyro: { x: 30, y: -20, z: 10 } }),
      sample(1, { gyro: { x: 1, y: 1, z: 1 } }), // dt = 0
      sample(0, { gyro: { x: 1, y: 1, z: 1 } }), // dt < 0
      sample(5000, { accel: { x: 5, y: 5, z: 5 } }), // huge gap
      sample(5010, { accel: { x: 0, y: 0, z: 0 } }),
    ];
    for (const s of inputs) expect(norm(f.update(s))).toBeCloseTo(1, 9);
  });

  it('ignores non-positive dt (no state change)', () => {
    const f = make();
    f.update(sample(0));
    const a = f.update(sample(1, { gyro: { x: 0, y: 0, z: 1 } }));
    const b = f.update(sample(1, { gyro: { x: 0, y: 0, z: 100 } }));
    expect(angleBetween(a, b)).toBeLessThan(1e-9);
  });

  it('re-initialises from accel after a huge time gap', () => {
    const f = make();
    f.update(sample(0));
    const target = fromEuler({ yaw: 0, pitch: 0.6, roll: 0 });
    const q = f.update(sample(10_000, { accel: accelFor(target) }));
    expect(toEuler(q).pitch).toBeCloseTo(0.6, 2);
  });

  it('reset() seeds the orientation', () => {
    const f = make();
    f.update(sample(0));
    const seed = fromEuler({ yaw: 1, pitch: 0, roll: 0 });
    f.reset(seed);
    const q = f.update(sample(100)); // first sample after reset: keeps seed yaw
    expect(toEuler(q).yaw).toBeCloseTo(1, 2);
  });
});

describe('MadgwickFilter MARG (gyro + accel + mag)', () => {
  // Earth field in the world frame (Z up, +Y = magnetic north): horizontal part towards +Y, dipping down.
  const B_WORLD = { x: 0, y: 20, z: -40 }; // microtesla
  const magFor = (q: Quaternion) => rotateVector(conjugate(q), B_WORLD);
  const marg = (i: number, truth: Quaternion, over: Partial<ImuSample> = {}): ImuSample =>
    sample(i, { accel: accelFor(truth), mag: magFor(truth), ...over });
  const yawOnly = (yaw: number) => fromEuler({ yaw, pitch: 0, roll: 0 });

  it('pulls a wrong initial yaw towards magnetic north', () => {
    const f = new MadgwickFilter({ initial: yawOnly(1) });
    const truth = identity();
    let q = f.update(marg(0, truth));
    for (let i = 1; i < 3000; i++) q = f.update(marg(i, truth));
    expect(Math.abs(toEuler(q).yaw)).toBeLessThan(0.05);
  });

  it('converges to a full tilted and rotated orientation', () => {
    const truth = fromEuler({ yaw: -0.8, pitch: 0.4, roll: -0.3 });
    const f = new MadgwickFilter({ initial: identity() });
    let q = f.update(marg(0, truth));
    for (let i = 1; i < 4000; i++) q = f.update(marg(i, truth));
    expect(angleBetween(q, truth)).toBeLessThan(0.05);
  });

  it('seeds the heading from the magnetometer on the first sample', () => {
    const truth = fromEuler({ yaw: 1.2, pitch: 0.2, roll: 0.1 });
    const q = new MadgwickFilter().update(marg(0, truth));
    expect(angleBetween(q, truth)).toBeLessThan(0.02);
  });

  it('rejects gyro-bias yaw drift that the 6DOF update cannot', () => {
    const bias = { x: 0, y: 0, z: 0.05 }; // rad/s
    const run = (withMag: boolean): number => {
      const f = new MadgwickFilter();
      const truth = identity();
      let q = identity();
      for (let i = 0; i < 6000; i++) {
        const s = marg(i, truth, { gyro: bias });
        if (!withMag) delete s.mag;
        q = f.update(s);
      }
      return Math.abs(toEuler(q).yaw);
    };
    expect(run(false)).toBeGreaterThan(2); // 60 s x 0.05 rad/s = 3 rad of drift
    expect(run(true)).toBeLessThan(0.3);
  });

  it('treats a zero magnetometer reading like no magnetometer', () => {
    const a = new MadgwickFilter();
    const b = new MadgwickFilter();
    const truth = fromEuler({ yaw: 0.3, pitch: 0.2, roll: 0.1 });
    for (let i = 0; i < 200; i++) {
      const base = sample(i, { accel: accelFor(truth), gyro: { x: 0.01, y: -0.02, z: 0.03 } });
      expect(a.update({ ...base, mag: { x: 0, y: 0, z: 0 } })).toEqual(b.update(base));
    }
  });

  it('stays finite and unit-length with degenerate magnetometer input', () => {
    const f = new MadgwickFilter();
    const truth = identity();
    const mags = [{ x: 0, y: 0, z: -40 }, { x: 1e-12, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 1e6, y: -1e6, z: 5 }];
    mags.forEach((mag, i) => {
      const q = f.update(sample(i, { accel: accelFor(truth), mag }));
      expect(Number.isFinite(q.x + q.y + q.z + q.w)).toBe(true);
      expect(norm(q)).toBeCloseTo(1, 6);
    });
  });
});

describe('hasUsableMagnetometer', () => {
  it('accepts only present, finite, non-zero vectors', () => {
    expect(hasUsableMagnetometer({ mag: { x: 1, y: 0, z: 0 } })).toBe(true);
    expect(hasUsableMagnetometer({})).toBe(false);
    expect(hasUsableMagnetometer({ mag: { x: 0, y: 0, z: 0 } })).toBe(false);
    expect(hasUsableMagnetometer({ mag: { x: Infinity, y: 0, z: 0 } })).toBe(false);
    expect(hasUsableMagnetometer({ mag: { x: NaN, y: 1, z: 1 } })).toBe(false);
  });
});
