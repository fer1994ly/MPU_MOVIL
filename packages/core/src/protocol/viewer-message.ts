import type { WireData } from '../ports';
import type { QuatTuple } from './pose-frame';

/**
 * Viewer protocol version. Viewer messages travel on the same connection type as pose frames,
 * always as JSON text with a `type` field (pose frames never carry one).
 */
export const VIEWER_PROTOCOL_VERSION = 1 as const;

type V = typeof VIEWER_PROTOCOL_VERSION;

/** Viewer → server: start receiving every device's poses on this connection. */
export interface ViewerSubscribeMessage {
  v: V;
  type: 'subscribe';
}

/** Server → viewer: one processed pose of a device. */
export interface ViewerPoseMessage {
  v: V;
  type: 'pose';
  deviceId: string;
  seq: number;
  /** Sample timestamp in milliseconds. */
  t: number;
  /** Orientation as [x, y, z, w], relative to the device's calibration reference. */
  q: QuatTuple;
  /** Same orientation as Euler angles in degrees (Z-Y'-X'' yaw/pitch/roll). */
  euler: { yaw: number; pitch: number; roll: number };
}

/** Server → viewer: a device's connection closed. */
export interface ViewerDisconnectMessage {
  v: V;
  type: 'disconnect';
  deviceId: string;
}

export type ViewerMessage = ViewerSubscribeMessage | ViewerPoseMessage | ViewerDisconnectMessage;

/** Thrown when data claims to be a viewer message but is malformed. */
export class InvalidViewerMessageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidViewerMessageError';
  }
}

const fail = (message: string): never => {
  throw new InvalidViewerMessageError(`Invalid viewer message: ${message}`);
};
const finite = (value: unknown, field: string): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fail(`"${field}" must be a finite number`);
const deviceIdOf = (value: unknown): string =>
  typeof value === 'string' && value.length > 0 ? value : fail('"deviceId" must be a non-empty string');

export const encodeViewerMessage = (message: ViewerMessage): string => JSON.stringify(message);

function parse(data: WireData): unknown {
  const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
  try {
    return JSON.parse(text);
  } catch {
    return fail('not valid JSON');
  }
}

/** Validates an already parsed value and returns a clean message (unknown keys dropped). */
function validate(input: unknown): ViewerMessage {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return fail('expected an object');
  const o = input as Record<string, unknown>;
  if (o.v !== VIEWER_PROTOCOL_VERSION) {
    return fail(`unsupported version ${String(o.v)} (expected ${VIEWER_PROTOCOL_VERSION})`);
  }
  switch (o.type) {
    case 'subscribe':
      return { v: VIEWER_PROTOCOL_VERSION, type: 'subscribe' };
    case 'disconnect':
      return { v: VIEWER_PROTOCOL_VERSION, type: 'disconnect', deviceId: deviceIdOf(o.deviceId) };
    case 'pose': {
      const seq = finite(o.seq, 'seq');
      if (!Number.isInteger(seq) || seq < 0) fail('"seq" must be a non-negative integer');
      if (!Array.isArray(o.q) || o.q.length !== 4) fail('"q" must be an array of 4 numbers');
      const q = (o.q as unknown[]).map((n) => finite(n, 'q')) as QuatTuple;
      if (typeof o.euler !== 'object' || o.euler === null) fail('"euler" must be an object');
      const e = o.euler as Record<string, unknown>;
      return {
        v: VIEWER_PROTOCOL_VERSION,
        type: 'pose',
        deviceId: deviceIdOf(o.deviceId),
        seq,
        t: finite(o.t, 't'),
        q,
        euler: { yaw: finite(e.yaw, 'euler.yaw'), pitch: finite(e.pitch, 'euler.pitch'), roll: finite(e.roll, 'euler.roll') },
      };
    }
    default:
      return fail(`unknown type ${JSON.stringify(o.type)}`);
  }
}

/** Decodes and validates a viewer message (text or UTF-8 bytes). Throws `InvalidViewerMessageError`. */
export const decodeViewerMessage = (data: WireData): ViewerMessage => validate(parse(data));

/**
 * Returns the viewer message carried by `data`, or undefined when `data` is not one
 * (binary data, non-JSON text, or JSON without a `type` field such as a pose frame).
 * Throws `InvalidViewerMessageError` when the data has a `type` field but is malformed.
 */
export function peekViewerMessage(data: WireData): ViewerMessage | undefined {
  if (typeof data !== 'string') return undefined;
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || !('type' in value)) return undefined;
  return validate(value);
}
