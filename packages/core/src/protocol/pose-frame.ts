import type { MotionState } from '../domain/imu';
import type { Quaternion } from '../domain/quaternion';
import type { Vector3 } from '../domain/vector3';

export const PROTOCOL_VERSION = 1 as const;

export type Vec3Tuple = [number, number, number];
export type QuatTuple = [number, number, number, number];

/** Wire representation of one pose update. Tuples keep the payload compact. */
export interface PoseFrame {
  v: typeof PROTOCOL_VERSION;
  deviceId: string;
  /** Per-device sequence number (unsigned 32-bit). */
  seq: number;
  /** Sample timestamp in milliseconds. */
  t: number;
  /** Orientation as [x, y, z, w]. */
  q: QuatTuple;
  linAcc: Vec3Tuple;
  vel: Vec3Tuple;
  disp: Vec3Tuple;
  stationary: boolean;
}

/** Thrown when data does not describe a valid PoseFrame. */
export class InvalidFrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidFrameError';
  }
}

export const vector3ToTuple = (v: Vector3): Vec3Tuple => [v.x, v.y, v.z];
export const tupleToVector3 = (t: readonly [number, number, number]): Vector3 => ({ x: t[0], y: t[1], z: t[2] });
export const quaternionToTuple = (q: Quaternion): QuatTuple => [q.x, q.y, q.z, q.w];
export const tupleToQuaternion = (t: readonly [number, number, number, number]): Quaternion => ({
  x: t[0],
  y: t[1],
  z: t[2],
  w: t[3],
});

export interface ToPoseFrameInput {
  deviceId: string;
  seq: number;
  t: number;
  orientation: Quaternion;
  motion: MotionState;
}

export const toPoseFrame = ({ deviceId, seq, t, orientation, motion }: ToPoseFrameInput): PoseFrame => ({
  v: PROTOCOL_VERSION,
  deviceId,
  seq,
  t,
  q: quaternionToTuple(orientation),
  linAcc: vector3ToTuple(motion.linearAcceleration),
  vel: vector3ToTuple(motion.velocity),
  disp: vector3ToTuple(motion.displacement),
  stationary: motion.stationary,
});

const MAX_U32 = 0xffffffff;

function tuple<N extends number>(value: unknown, length: N, field: string): number[] {
  if (!Array.isArray(value) || value.length !== length) {
    throw new InvalidFrameError(`Invalid frame: "${field}" must be an array of ${length} numbers`);
  }
  for (const n of value) {
    if (typeof n !== 'number' || !Number.isFinite(n)) {
      throw new InvalidFrameError(`Invalid frame: "${field}" must contain only finite numbers`);
    }
  }
  return [...value];
}

/** Validates untrusted input and returns a clean PoseFrame (unknown keys are dropped). */
export function validatePoseFrame(input: unknown): PoseFrame {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new InvalidFrameError('Invalid frame: expected an object');
  }
  const o = input as Record<string, unknown>;
  if (o.v !== PROTOCOL_VERSION) {
    throw new InvalidFrameError(`Invalid frame: unsupported protocol version ${String(o.v)} (expected ${PROTOCOL_VERSION})`);
  }
  if (typeof o.deviceId !== 'string' || o.deviceId.length === 0) {
    throw new InvalidFrameError('Invalid frame: "deviceId" must be a non-empty string');
  }
  if (typeof o.seq !== 'number' || !Number.isInteger(o.seq) || o.seq < 0 || o.seq > MAX_U32) {
    throw new InvalidFrameError('Invalid frame: "seq" must be an unsigned 32-bit integer');
  }
  if (typeof o.t !== 'number' || !Number.isFinite(o.t)) {
    throw new InvalidFrameError('Invalid frame: "t" must be a finite number');
  }
  if (typeof o.stationary !== 'boolean') {
    throw new InvalidFrameError('Invalid frame: "stationary" must be a boolean');
  }
  return {
    v: PROTOCOL_VERSION,
    deviceId: o.deviceId,
    seq: o.seq,
    t: o.t,
    q: tuple(o.q, 4, 'q') as QuatTuple,
    linAcc: tuple(o.linAcc, 3, 'linAcc') as Vec3Tuple,
    vel: tuple(o.vel, 3, 'vel') as Vec3Tuple,
    disp: tuple(o.disp, 3, 'disp') as Vec3Tuple,
    stationary: o.stationary,
  };
}
