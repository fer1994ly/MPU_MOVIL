import { describe, expect, it } from 'vitest';
import { JsonCodec } from '../codecs';
import {
  InvalidViewerMessageError,
  VIEWER_PROTOCOL_VERSION,
  decodeViewerMessage,
  encodeViewerMessage,
  peekViewerMessage,
  type ViewerMessage,
} from './viewer-message';

const pose: ViewerMessage = {
  v: VIEWER_PROTOCOL_VERSION,
  type: 'pose',
  deviceId: 'phone-1',
  seq: 7,
  t: 1234.5,
  q: [0, 0, 0.7071, 0.7071],
  euler: { yaw: 90, pitch: 0, roll: -1.5 },
};

describe('viewer messages', () => {
  it('round-trips subscribe, pose and disconnect messages as JSON text', () => {
    const messages: ViewerMessage[] = [
      { v: VIEWER_PROTOCOL_VERSION, type: 'subscribe' },
      pose,
      { v: VIEWER_PROTOCOL_VERSION, type: 'disconnect', deviceId: 'phone-1' },
    ];
    for (const message of messages) {
      const wire = encodeViewerMessage(message);
      expect(typeof wire).toBe('string');
      expect(decodeViewerMessage(wire)).toEqual(message);
    }
  });

  it('decodes UTF-8 bytes too and drops unknown keys', () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ ...pose, extra: true }));
    expect(decodeViewerMessage(bytes)).toEqual(pose);
  });

  it.each([
    ['not json', '{nope'],
    ['an array', '[]'],
    ['another version', JSON.stringify({ ...pose, v: 99 })],
    ['an unknown type', JSON.stringify({ v: VIEWER_PROTOCOL_VERSION, type: 'shout' })],
    ['an empty deviceId', JSON.stringify({ ...pose, deviceId: '' })],
    ['a short quaternion', JSON.stringify({ ...pose, q: [0, 0, 1] })],
    ['a non-finite euler angle', JSON.stringify({ ...pose, euler: { yaw: 'x', pitch: 0, roll: 0 } })],
    ['a disconnect without deviceId', JSON.stringify({ v: VIEWER_PROTOCOL_VERSION, type: 'disconnect' })],
  ])('rejects %s with InvalidViewerMessageError', (_label, wire) => {
    expect(() => decodeViewerMessage(wire)).toThrow(InvalidViewerMessageError);
  });

  it('peek recognises viewer messages but ignores pose frames and binary data', () => {
    expect(peekViewerMessage(encodeViewerMessage({ v: VIEWER_PROTOCOL_VERSION, type: 'subscribe' }))).toEqual({
      v: VIEWER_PROTOCOL_VERSION,
      type: 'subscribe',
    });
    const frame = new JsonCodec().encode({ v: 2, deviceId: 'd', seq: 0, t: 0, q: [0, 0, 0, 1] });
    expect(peekViewerMessage(frame)).toBeUndefined();
    expect(peekViewerMessage(new Uint8Array([2, 0, 0]))).toBeUndefined();
    expect(peekViewerMessage('{broken')).toBeUndefined();
  });

  it('peek throws for a malformed message that does carry a type', () => {
    expect(() => peekViewerMessage(JSON.stringify({ v: 99, type: 'subscribe' }))).toThrow(InvalidViewerMessageError);
  });
});
