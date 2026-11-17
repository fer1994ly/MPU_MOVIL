import type { Quaternion, Vector3 } from '@mpu-movil/core';
import { conjugate, fromAxisAngle, identity, multiply, normalize, rotateVector } from '@mpu-movil/core';

/**
 * Test helper: simulates a phone's `devicemotion` events for a scripted rotation, so the browser
 * pipeline can be checked against ground truth without a real device. Not part of the public API.
 *
 * Conventions reproduced:
 * - `'w3c'` (Android Chrome, the spec): `accelerationIncludingGravity` is +9.81 on z when the phone
 *   lies flat screen-up; `rotationRate.alpha/beta/gamma` are the rates about device Z/X/Y (deg/s).
 * - `'ios'` (WebKit on iPhone/iPad): CoreMotion values are forwarded as-is, so acceleration has the
 *   opposite sign (z = -9.81 flat screen-up) and `alpha/beta/gamma` are the rates about X/Y/Z.
 */
export type MotionConvention = 'w3c' | 'ios';

export interface MotionSegment {
  /** Duration in ms. */
  durationMs: number;
  /** Angular rate in the device frame, rad/s (zero vector = hold still). */
  rate: Vector3;
}

export interface SimulatedMotionEvent {
  accelerationIncludingGravity: Vector3;
  rotationRate: { alpha: number; beta: number; gamma: number };
  timeStamp: number;
  interval: number;
}

export const G = 9.80665;
const RAD_TO_DEG = 180 / Math.PI;

/** Rotate `angleDeg` about a device axis over `durationMs` at a constant rate. */
export const turn = (axis: 'x' | 'y' | 'z', angleDeg: number, durationMs: number): MotionSegment => {
  const r = ((angleDeg / RAD_TO_DEG) * 1000) / durationMs;
  return { durationMs, rate: { x: axis === 'x' ? r : 0, y: axis === 'y' ? r : 0, z: axis === 'z' ? r : 0 } };
};

export const hold = (durationMs: number): MotionSegment => ({ durationMs, rate: { x: 0, y: 0, z: 0 } });

/** Encodes one true device state as the given browser would report it. */
export function encodeMotionEvent(
  truth: Quaternion,
  rate: Vector3,
  timeStamp: number,
  convention: MotionConvention,
  intervalMs: number,
): SimulatedMotionEvent {
  // Specific force (what an accelerometer reads, spec sign): world "up" seen from the device.
  const a = rotateVector(conjugate(truth), { x: 0, y: 0, z: G });
  const deg = { x: rate.x * RAD_TO_DEG, y: rate.y * RAD_TO_DEG, z: rate.z * RAD_TO_DEG };
  if (convention === 'ios') {
    return {
      accelerationIncludingGravity: { x: -a.x, y: -a.y, z: -a.z },
      rotationRate: { alpha: deg.x, beta: deg.y, gamma: deg.z },
      timeStamp,
      interval: intervalMs / 1000, // WebKit reports seconds
    };
  }
  return {
    accelerationIncludingGravity: a,
    rotationRate: { alpha: deg.z, beta: deg.x, gamma: deg.y },
    timeStamp,
    interval: intervalMs,
  };
}

/** Plays `segments` starting flat, screen up (identity). Returns the events and the truth after each. */
export function simulateDeviceMotion(
  segments: MotionSegment[],
  convention: MotionConvention,
  { hz = 60, startMs = 1000 }: { hz?: number; startMs?: number } = {},
): { events: SimulatedMotionEvent[]; truth: Quaternion[] } {
  const dtMs = 1000 / hz;
  let q = identity();
  let t = startMs;
  const events: SimulatedMotionEvent[] = [];
  const truth: Quaternion[] = [];
  for (const seg of segments) {
    const steps = Math.round(seg.durationMs / dtMs);
    for (let i = 0; i < steps; i++) {
      const w = Math.hypot(seg.rate.x, seg.rate.y, seg.rate.z);
      if (w > 0) {
        const axis = { x: seg.rate.x / w, y: seg.rate.y / w, z: seg.rate.z / w };
        q = normalize(multiply(q, fromAxisAngle(axis, (w * dtMs) / 1000)));
      }
      t += dtMs;
      events.push(encodeMotionEvent(q, seg.rate, t, convention, dtMs));
      truth.push(q);
    }
  }
  return { events, truth };
}
