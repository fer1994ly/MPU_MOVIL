import {
  angleBetween,
  relative,
  rotateVector,
  toEuler,
  type EulerAngles,
  type Quaternion,
  type Vector3,
} from '@mpu-movil/core';

const RAD_TO_DEG = 180 / Math.PI;

/** Euler angles in degrees (same convention as core `EulerAngles`: Z-Y'-X'' yaw/pitch/roll). */
export type EulerDegrees = EulerAngles;

/** An orientation expressed relative to a reference, in every convenient form. */
export interface RelativeOrientation {
  quaternion: Quaternion;
  /** Degrees. */
  euler: EulerDegrees;
  /** Radians. */
  eulerRad: EulerAngles;
}

/**
 * Ready-to-use pose of a device. Computed once per frame so consumers never need quaternion math.
 *
 * Frames and axes (world frame is right-handed, Z up; device frame follows the W3C
 * convention: +X to the right of the screen, +Y towards the top edge, +Z out of the screen):
 * - `forward` is the direction the TOP EDGE of the phone points to (device +Y), in world coordinates.
 *   Pointing the top of the phone at something makes `forward` aim at it.
 * - `up` is the SCREEN NORMAL (device +Z), pointing out of the screen towards the user's face.
 * - `right` is device +X.
 * A phone lying flat, screen up, with no rotation yields forward = (0, 1, 0), up = (0, 0, 1),
 * right = (1, 0, 0). Rotating the phone counter-clockwise (seen from above) increases `euler.yaw`.
 */
export interface Pose {
  readonly deviceId: string;
  readonly seq: number;
  /** Sample timestamp in milliseconds. */
  readonly t: number;
  readonly quaternion: Quaternion;
  /** Degrees. */
  readonly euler: EulerDegrees;
  /** Radians. */
  readonly eulerRad: EulerAngles;
  readonly forward: Vector3;
  readonly up: Vector3;
  readonly right: Vector3;
  /** Gravity-free acceleration in m/s^2, as sent by the client. */
  readonly linearAcceleration: Vector3;
  /** Relative velocity in m/s (resets while stationary). */
  readonly velocity: Vector3;
  /** Relative displacement in metres. Drifts; never an absolute position. */
  readonly displacement: Vector3;
  readonly stationary: boolean;
  /** Rotation angle in degrees since the previous pose (0 for the first pose). */
  readonly deltaRotationDeg: number;
  /** Rotation speed in degrees per second since the previous pose (0 when dt <= 0). */
  readonly angularVelocityDegPerSec: number;
  /** Orientation of this pose relative to a reference quaternion or pose (inverse(reference) * this). */
  relativeTo(reference: Quaternion | Pose): RelativeOrientation;
}

/** Inputs needed to build a Pose. */
export interface PoseParts {
  deviceId: string;
  seq: number;
  t: number;
  quaternion: Quaternion;
  linearAcceleration: Vector3;
  velocity: Vector3;
  displacement: Vector3;
  stationary: boolean;
}

/** What `createPose` needs from the previous pose to derive deltas. */
export interface PreviousOrientation {
  quaternion: Quaternion;
  t: number;
}

const AXIS_X: Vector3 = { x: 1, y: 0, z: 0 };
const AXIS_Y: Vector3 = { x: 0, y: 1, z: 0 };
const AXIS_Z: Vector3 = { x: 0, y: 0, z: 1 };

const toDegrees = (e: EulerAngles): EulerDegrees => ({
  yaw: e.yaw * RAD_TO_DEG,
  pitch: e.pitch * RAD_TO_DEG,
  roll: e.roll * RAD_TO_DEG,
});

const asQuaternion = (ref: Quaternion | Pose): Quaternion => ('quaternion' in ref ? ref.quaternion : ref);

/** Builds an immutable Pose from its parts, deriving angles, axes and rotation deltas. */
export function createPose(parts: PoseParts, previous?: PreviousOrientation): Pose {
  const q = { ...parts.quaternion };
  const eulerRad = toEuler(q);
  const deltaRotationDeg = previous ? angleBetween(previous.quaternion, q) * RAD_TO_DEG : 0;
  const dtMs = previous ? parts.t - previous.t : 0;
  const angularVelocityDegPerSec = dtMs > 0 ? deltaRotationDeg / (dtMs / 1000) : 0;

  const pose: Pose = {
    deviceId: parts.deviceId,
    seq: parts.seq,
    t: parts.t,
    quaternion: Object.freeze(q),
    euler: Object.freeze(toDegrees(eulerRad)),
    eulerRad: Object.freeze(eulerRad),
    forward: Object.freeze(rotateVector(q, AXIS_Y)),
    up: Object.freeze(rotateVector(q, AXIS_Z)),
    right: Object.freeze(rotateVector(q, AXIS_X)),
    linearAcceleration: Object.freeze({ ...parts.linearAcceleration }),
    velocity: Object.freeze({ ...parts.velocity }),
    displacement: Object.freeze({ ...parts.displacement }),
    stationary: parts.stationary,
    deltaRotationDeg,
    angularVelocityDegPerSec,
    relativeTo(reference) {
      const rq = relative(asQuaternion(reference), q);
      const rad = toEuler(rq);
      return { quaternion: rq, euler: toDegrees(rad), eulerRad: rad };
    },
  };
  return Object.freeze(pose);
}
