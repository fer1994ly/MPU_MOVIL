import type { FrameCodec, WireData } from '../ports';
import {
  InvalidFrameError,
  validatePoseFrame,
  type PoseFrame,
  type QuatTuple,
  type Vec3Tuple,
} from '../protocol';

/**
 * Compact little-endian layout:
 *
 *   offset size field
 *   0      1    version (u8)
 *   1      1    flags (u8, bit 0 = stationary)
 *   2      4    seq (u32)
 *   6      8    t (float64)
 *   14     52   q[4], linAcc[3], vel[3], disp[3] (13 x float32)
 *   66     2    deviceId byte length (u16)
 *   68     n    deviceId (UTF-8)
 *
 * Vector components are float32, so they lose precision relative to JSON.
 */
const HEADER_BYTES = 66;
const FLOAT_COUNT = 13;
const MAX_ID_BYTES = 0xffff;
const STATIONARY_FLAG = 1;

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
    view.setUint8(1, f.stationary ? STATIONARY_FLAG : 0);
    view.setUint32(2, f.seq, true);
    view.setFloat64(6, f.t, true);
    [...f.q, ...f.linAcc, ...f.vel, ...f.disp].forEach((n, i) => {
      if (!Number.isFinite(Math.fround(n))) {
        throw new InvalidFrameError('Invalid frame: value overflows float32 range');
      }
      view.setFloat32(14 + i * 4, n, true);
    });
    view.setUint16(HEADER_BYTES, id.byteLength, true);
    out.set(id, HEADER_BYTES + 2);
    return out;
  }

  decode(data: WireData): PoseFrame {
    if (typeof data === 'string') {
      throw new InvalidFrameError('Invalid frame: binary codec cannot decode a string payload');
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
    for (let i = 0; i < FLOAT_COUNT; i++) n.push(view.getFloat32(14 + i * 4, true));
    return validatePoseFrame({
      v: view.getUint8(0),
      deviceId,
      seq: view.getUint32(2, true),
      t: view.getFloat64(6, true),
      q: n.slice(0, 4) as QuatTuple,
      linAcc: n.slice(4, 7) as Vec3Tuple,
      vel: n.slice(7, 10) as Vec3Tuple,
      disp: n.slice(10, 13) as Vec3Tuple,
      stationary: (view.getUint8(1) & STATIONARY_FLAG) !== 0,
    });
  }
}
