import {
  rotateVector,
  vector3,
  type ImuSample,
  type MotionEstimator,
  type MotionState,
  type Quaternion,
  type Vector3,
} from '@mpu-movil/core';
import { GRAVITY, MAX_DT_SECONDS } from '../fusion/gravity';

export interface ZuptOptions {
  /** Gravity magnitude in m/s^2. Default 9.80665. */
  gravity?: number;
  /** Max | |accel| - g | (m/s^2) for a sample to look stationary. Default 0.25. */
  accelTolerance?: number;
  /** Max gyro magnitude (rad/s) for a sample to look stationary. Default 0.1. */
  gyroThreshold?: number;
  /** How long (ms) the stationary conditions must hold before declaring rest. Default 150. */
  stationaryWindowMs?: number;
  /** Exponentially decay displacement towards zero while stationary. Default false. */
  decayDisplacementWhenStationary?: boolean;
  /** Time constant (ms) of that decay. Default 1000. */
  displacementDecayTimeConstantMs?: number;
  /** Zero the displacement after being stationary this long (ms). Disabled when omitted. */
  resetDisplacementAfterMs?: number;
}

const ZERO: Vector3 = { x: 0, y: 0, z: 0 };

/**
 * Relative-motion estimator with zero-velocity updates (ZUPT).
 *
 * Frames: `orientation` rotates device-frame vectors into a world frame with Z up, so a
 * resting device reads +gravity on world Z. Gravity (0, 0, g) is subtracted after rotation.
 * Linear acceleration, velocity and displacement are expressed in that world frame.
 *
 * Velocity is integrated from linear acceleration and forced to zero whenever the device
 * has looked stationary (|accel| ~ g and low gyro) for `stationaryWindowMs`. Displacement
 * drifts quickly; it is only meaningful over short motions.
 */
export class ZuptMotionEstimator implements MotionEstimator {
  private readonly gravity: number;
  private readonly accelTolerance: number;
  private readonly gyroThreshold: number;
  private readonly windowMs: number;
  private readonly decay: boolean;
  private readonly decayTauMs: number;
  private readonly resetAfterMs: number | undefined;

  private lastT: number | undefined;
  private stationarySince: number | undefined;
  private velocity: Vector3 = ZERO;
  private displacement: Vector3 = ZERO;

  constructor(options: ZuptOptions = {}) {
    this.gravity = options.gravity ?? GRAVITY;
    this.accelTolerance = options.accelTolerance ?? 0.25;
    this.gyroThreshold = options.gyroThreshold ?? 0.1;
    this.windowMs = options.stationaryWindowMs ?? 150;
    this.decay = options.decayDisplacementWhenStationary ?? false;
    this.decayTauMs = options.displacementDecayTimeConstantMs ?? 1000;
    this.resetAfterMs = options.resetDisplacementAfterMs;
  }

  reset(): void {
    this.lastT = undefined;
    this.stationarySince = undefined;
    this.velocity = ZERO;
    this.displacement = ZERO;
  }

  update(sample: ImuSample, orientation: Quaternion): MotionState {
    const world = rotateVector(orientation, sample.accel);
    const linear = vector3.sub(world, { x: 0, y: 0, z: this.gravity });

    const dtMs = this.lastT === undefined ? 0 : sample.t - this.lastT;
    if (this.lastT !== undefined && dtMs <= 0) {
      return this.state(linear, this.isStationary(sample.t));
    }
    this.lastT = sample.t;

    const looksStill =
      Math.abs(vector3.length(sample.accel) - this.gravity) < this.accelTolerance &&
      vector3.length(sample.gyro) < this.gyroThreshold;
    if (!looksStill) this.stationarySince = undefined;
    else if (this.stationarySince === undefined || dtMs / 1000 > MAX_DT_SECONDS) this.stationarySince = sample.t;

    const stationary = this.isStationary(sample.t);
    if (stationary) {
      this.velocity = ZERO;
      this.settleDisplacement(dtMs, sample.t);
      return this.state(ZERO, true);
    }

    const dt = dtMs / 1000;
    if (dt > 0 && dt <= MAX_DT_SECONDS) {
      const next = vector3.add(this.velocity, vector3.scale(linear, dt));
      // Trapezoidal rule: exact for constant acceleration.
      this.displacement = vector3.add(this.displacement, vector3.scale(vector3.add(this.velocity, next), dt / 2));
      this.velocity = next;
    } else if (dt > MAX_DT_SECONDS) {
      this.velocity = ZERO; // gap too large to integrate across
    }
    return this.state(linear, false);
  }

  private isStationary(t: number): boolean {
    return this.stationarySince !== undefined && t - this.stationarySince >= this.windowMs;
  }

  private settleDisplacement(dtMs: number, t: number): void {
    if (this.resetAfterMs !== undefined && this.stationarySince !== undefined && t - this.stationarySince >= this.resetAfterMs) {
      this.displacement = ZERO;
    } else if (this.decay && dtMs > 0) {
      this.displacement = vector3.scale(this.displacement, Math.exp(-dtMs / this.decayTauMs));
    }
  }

  private state(linearAcceleration: Vector3, stationary: boolean): MotionState {
    return {
      linearAcceleration,
      velocity: this.velocity,
      displacement: this.displacement,
      stationary,
    };
  }
}
