import {
  conjugate,
  multiply,
  normalize,
  slerp,
  tupleToQuaternion,
  tupleToVector3,
  vector3,
  type PoseFrame,
  type Quaternion,
  type Vector3,
} from '@mpu-movil/core';
import { createPose, type Pose, type PoseParts } from './pose';

export interface DeviceSessionOptions {
  /**
   * Smoothing factor in [0, 1). 0 (default) disables smoothing; higher values weigh the
   * previous estimate more (slerp on the quaternion, exponential moving average on vectors).
   */
  smoothing?: number;
}

interface RawState {
  quaternion: Quaternion;
  linearAcceleration: Vector3;
  velocity: Vector3;
  displacement: Vector3;
  t: number;
}

const lerp = (a: Vector3, b: Vector3, f: number): Vector3 => vector3.add(a, vector3.scale(vector3.sub(b, a), f));

/**
 * Per-device state: last pose, optional smoothing, interpolation and server-side calibration.
 * Frames with a sequence number not greater than the last accepted one are dropped.
 */
export class DeviceSession {
  readonly deviceId: string;
  private readonly smoothing: number;
  private lastSeq: number | undefined;
  private raw: RawState | undefined;
  private reference: Quaternion | undefined;
  private current: Pose | undefined;
  private before: Pose | undefined;

  constructor(deviceId: string, options: DeviceSessionOptions = {}) {
    const smoothing = options.smoothing ?? 0;
    if (!(smoothing >= 0 && smoothing < 1)) throw new RangeError('smoothing must be in [0, 1)');
    this.deviceId = deviceId;
    this.smoothing = smoothing;
  }

  /** The most recent accepted pose. */
  get last(): Pose | undefined {
    return this.current;
  }

  /**
   * Ingests a frame. Returns the new pose, or undefined when the frame is stale
   * (sequence number <= last accepted).
   */
  update(frame: PoseFrame): Pose | undefined {
    if (this.lastSeq !== undefined && frame.seq <= this.lastSeq) return undefined;
    this.lastSeq = frame.seq;

    const incoming: RawState = {
      quaternion: normalize(tupleToQuaternion(frame.q)),
      linearAcceleration: tupleToVector3(frame.linAcc),
      velocity: tupleToVector3(frame.vel),
      displacement: tupleToVector3(frame.disp),
      t: frame.t,
    };
    const prev = this.raw;
    const f = 1 - this.smoothing;
    const next: RawState =
      prev && this.smoothing > 0
        ? {
            quaternion: slerp(prev.quaternion, incoming.quaternion, f),
            linearAcceleration: lerp(prev.linearAcceleration, incoming.linearAcceleration, f),
            velocity: lerp(prev.velocity, incoming.velocity, f),
            displacement: lerp(prev.displacement, incoming.displacement, f),
            t: incoming.t,
          }
        : incoming;
    this.raw = next;

    const parts: PoseParts = {
      deviceId: this.deviceId,
      seq: frame.seq,
      t: next.t,
      quaternion: this.applyReference(next.quaternion),
      linearAcceleration: next.linearAcceleration,
      velocity: next.velocity,
      displacement: next.displacement,
      stationary: frame.stationary,
    };
    // Deltas use raw (pre-reference) orientations so recalibrating does not register as motion.
    const pose = createPose(parts, prev ? { quaternion: prev.quaternion, t: prev.t } : undefined);
    this.before = this.current;
    this.current = pose;
    return pose;
  }

  /**
   * Interpolates between the last two poses (slerp for orientation, lerp for vectors).
   * `t` is clamped to the interval; with a single pose that pose is returned.
   */
  interpolateAt(t: number): Pose | undefined {
    const b = this.current;
    const a = this.before;
    if (!b || !a) return b;
    const span = b.t - a.t;
    const f = span > 0 ? Math.min(1, Math.max(0, (t - a.t) / span)) : 1;
    return createPose(
      {
        deviceId: this.deviceId,
        seq: b.seq,
        t,
        quaternion: slerp(a.quaternion, b.quaternion, f),
        linearAcceleration: lerp(a.linearAcceleration, b.linearAcceleration, f),
        velocity: lerp(a.velocity, b.velocity, f),
        displacement: lerp(a.displacement, b.displacement, f),
        stationary: b.stationary,
      },
      { quaternion: a.quaternion, t: a.t },
    );
  }

  /**
   * Server-side calibration: subsequent orientations are reported relative to `reference`
   * (default: the current raw orientation). Returns false when no reference is available.
   */
  setReference(reference?: Quaternion): boolean {
    const q = reference ?? this.raw?.quaternion;
    if (!q) return false;
    this.reference = normalize(q);
    return true;
  }

  clearReference(): void {
    this.reference = undefined;
  }

  /** Forgets the last sequence number, e.g. when the device reconnects with a fresh counter. */
  resetSequence(): void {
    this.lastSeq = undefined;
  }

  private applyReference(q: Quaternion): Quaternion {
    return this.reference ? multiply(conjugate(this.reference), q) : q;
  }
}
