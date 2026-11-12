import type { FrameCodec, WireData } from '../ports';
import {
  InvalidFrameError,
  PROTOCOL_VERSION,
  validatePoseFrame,
  type PoseFrame,
  type QuatTuple,
} from '../protocol';

/**
 * Compact little-endian layout:
 *
 *   offset size field
 *   0      1    version (u8)
 *   1      4    seq (u32)
 *   5      8    t (float64)
 *   13     16   q[4] (4 x float32)
 *   29     2    deviceId byte length (u16)
 *   31     n    deviceId (UTF-8)
 *
 * Quaternion components are float32, so they lose precision relative to JSON.
 */
const HEADER_BYTES = 29;
const FLOAT_COUNT = 4;
const FLOATS_OFFSET = 13;
const MAX_ID_BYTES = 0xffff;

/** True when the string has no lone UTF-16 surrogates (which UTF-8 cannot round-trip). */
function isWellFormedString(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = s.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return false;
    }
  }
  return true;
}

export class BinaryCodec implements FrameCodec {
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder('utf-8', { fatal: true });

  encode(frame: PoseFrame): Uint8Array {
    const f = validatePoseFrame(frame);
    if (!isWellFormedString(f.deviceId)) {
      throw new InvalidFrameError('Invalid frame: "deviceId" contains lone UTF-16 surrogates');
    }
    const id = this.encoder.encode(f.deviceId);
    if (id.byteLength > MAX_ID_BYTES) {
      throw new InvalidFrameError('Invalid frame: "deviceId" exceeds 65535 UTF-8 bytes');
    }
    const out = new Uint8Array(HEADER_BYTES + 2 + id.byteLength);
    const view = new DataView(out.buffer);
    view.setUint8(0, f.v);
    view.setUint32(1, f.seq, true);
    view.setFloat64(5, f.t, true);
    f.q.forEach((n, i) => {
      if (!Number.isFinite(Math.fround(n))) {
        throw new InvalidFrameError('Invalid frame: value overflows float32 range');
      }
      view.setFloat32(FLOATS_OFFSET + i * 4, n, true);
    });
    view.setUint16(HEADER_BYTES, id.byteLength, true);
    out.set(id, HEADER_BYTES + 2);
    return out;
  }

  decode(data: WireData): PoseFrame {
    if (typeof data === 'string') {
      throw new InvalidFrameError('Invalid frame: binary codec cannot decode a string payload');
    }
    // Check the version first: a legacy layout differs in size, so length errors would hide it.
    if (data.byteLength > 0 && data[0] !== PROTOCOL_VERSION) {
      throw new InvalidFrameError(
        `Invalid frame: unsupported protocol version ${data[0]} (expected ${PROTOCOL_VERSION})`,
      );
    }
    if (data.byteLength < HEADER_BYTES + 2) {
      throw new InvalidFrameError(`Invalid frame: payload too short (${data.byteLength} bytes)`);
    }
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const idLength = view.getUint16(HEADER_BYTES, true);
    if (data.byteLength !== HEADER_BYTES + 2 + idLength) {
      throw new InvalidFrameError(
        `Invalid frame: length mismatch (expected ${HEADER_BYTES + 2 + idLength} bytes, got ${data.byteLength}; truncated or trailing bytes)`,
      );
    }
    let deviceId: string;
    try {
      deviceId = this.decoder.decode(data.subarray(HEADER_BYTES + 2));
    } catch {
      throw new InvalidFrameError('Invalid frame: "deviceId" is not valid UTF-8');
    }
    const n: number[] = [];
    for (let i = 0; i < FLOAT_COUNT; i++) n.push(view.getFloat32(FLOATS_OFFSET + i * 4, true));
    return validatePoseFrame({
      v: view.getUint8(0),
      deviceId,
      seq: view.getUint32(1, true),
      t: view.getFloat64(5, true),
      q: n as QuatTuple,
    });
  }
}
