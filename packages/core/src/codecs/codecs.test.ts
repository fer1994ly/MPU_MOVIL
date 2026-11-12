import { describe, expect, it } from 'vitest';
import { InvalidFrameError, type PoseFrame } from '../protocol';
import { BinaryCodec } from './binary-codec';
import { JsonCodec } from './json-codec';

const ID = 'phone-ñ-電話';

const frame = (over: Partial<PoseFrame> = {}): PoseFrame => ({
  v: 1,
  deviceId: ID,
  seq: 4_000_000_000,
  t: 1730000000123.456,
  q: [0.5, -0.5, 0.5, 0.5],
  ...over,
});

describe('JsonCodec', () => {
  const codec = new JsonCodec();

  it('does not carry motion fields on the wire', () => {
    const wire = JSON.parse(codec.encode(frame()) as string) as Record<string, unknown>;
    expect(Object.keys(wire).sort()).toEqual(['deviceId', 'q', 'seq', 't', 'v']);
  });

  it('encodes to a string and round-trips exactly', () => {
    const data = codec.encode(frame());
    expect(typeof data).toBe('string');
    expect(codec.decode(data)).toEqual(frame());
  });

  it('decodes UTF-8 bytes too', () => {
    const bytes = new TextEncoder().encode(JSON.stringify(frame()));
    expect(codec.decode(bytes)).toEqual(frame());
  });

  it('rejects malformed JSON and invalid frames', () => {
    expect(() => codec.decode('{not json')).toThrow(InvalidFrameError);
    expect(() => codec.decode('{"v":1}')).toThrow(InvalidFrameError);
    expect(() => codec.decode('null')).toThrow(InvalidFrameError);
  });
});

describe('BinaryCodec', () => {
  const codec = new BinaryCodec();

  it('encodes to bytes with the compact layout', () => {
    const f = frame({ deviceId: 'abc' });
    const data = codec.encode(f) as Uint8Array;
    expect(data).toBeInstanceOf(Uint8Array);
    // version u8 + seq u32 + t f64 + 4 x f32 + u16 length + utf8 id
    expect(data.byteLength).toBe(1 + 4 + 8 + 4 * 4 + 2 + 3);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    expect(view.getUint8(0)).toBe(1);
    expect(view.getUint32(1, true)).toBe(f.seq);
    expect(view.getFloat64(5, true)).toBe(f.t);
  });

  it('round-trips (float32 precision for vectors, exact for the rest)', () => {
    const decoded = codec.decode(codec.encode(frame()));
    expect(decoded.deviceId).toBe(ID);
    expect(decoded.seq).toBe(4_000_000_000);
    expect(decoded.t).toBe(1730000000123.456);
    expect(decoded.v).toBe(1);
    // these values are exactly representable in float32
    expect(decoded.q).toEqual([0.5, -0.5, 0.5, 0.5]);
  });

  it('keeps float32 values within precision', () => {
    const f = frame({ q: [0.1, 0.2, 0.3, 0.4] });
    const d = codec.decode(codec.encode(f));
    d.q.forEach((n, i) => expect(n).toBeCloseTo(f.q[i]!, 6));
  });

  it('accepts a view with a non-zero byte offset', () => {
    const bytes = codec.encode(frame()) as Uint8Array;
    const padded = new Uint8Array(bytes.byteLength + 5);
    padded.set(bytes, 5);
    expect(codec.decode(padded.subarray(5)).deviceId).toBe(ID);
  });

  it('rejects strings, truncated data, bad versions and trailing bytes', () => {
    const good = codec.encode(frame()) as Uint8Array;
    expect(() => codec.decode('text')).toThrow(InvalidFrameError);
    expect(() => codec.decode(new Uint8Array(3))).toThrow(/short|truncated/i);
    expect(() => codec.decode(good.subarray(0, good.byteLength - 1))).toThrow(InvalidFrameError);
    const badVersion = good.slice();
    badVersion[0] = 9;
    expect(() => codec.decode(badVersion)).toThrow(/version/);
    const trailing = new Uint8Array(good.byteLength + 1);
    trailing.set(good);
    expect(() => codec.decode(trailing)).toThrow(/trailing|length/i);
  });

  it('rejects non-finite values on decode', () => {
    const bytes = (codec.encode(frame()) as Uint8Array).slice();
    new DataView(bytes.buffer).setFloat32(13, NaN, true);
    expect(() => codec.decode(bytes)).toThrow(InvalidFrameError);
  });

  it('rejects invalid frames on encode', () => {
    expect(() => codec.encode(frame({ seq: -1 }))).toThrow(InvalidFrameError);
  });
});

describe('codec hardening', () => {
  it('BinaryCodec rejects finite values that overflow float32', () => {
    const codec = new BinaryCodec();
    expect(() => codec.encode(frame({ q: [1e39, 0, 0, 1] }))).toThrow(InvalidFrameError);
    expect(() => codec.encode(frame({ q: [0, -1e300, 0, 1] }))).toThrow(InvalidFrameError);
  });

  it('BinaryCodec rejects a deviceId with lone surrogates', () => {
    const codec = new BinaryCodec();
    expect(() => codec.encode(frame({ deviceId: 'bad\ud800id' }))).toThrow(InvalidFrameError);
    expect(codec.decode(codec.encode(frame({ deviceId: 'ok-😀' }))).deviceId).toBe('ok-😀');
  });

  it('JsonCodec maps invalid UTF-8 bytes to InvalidFrameError', () => {
    const codec = new JsonCodec();
    const bytes = new TextEncoder().encode(codec.encode(frame({ deviceId: 'abc' })) as string);
    const at = bytes.indexOf(0x62); // 'b' inside the deviceId value
    bytes[at] = 0xff;
    expect(() => codec.decode(bytes)).toThrow(InvalidFrameError);
  });
});
