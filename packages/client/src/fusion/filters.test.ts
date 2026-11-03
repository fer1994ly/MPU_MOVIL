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
import { MadgwickFilter } from './madgwick-filter';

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
