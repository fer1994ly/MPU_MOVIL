import { describe, expect, it } from 'vitest';
import { parseViewerMessage, viewerUrl } from './viewer';

describe('parseViewerMessage', () => {
  it('parses a relayed pose', () => {
    const raw = JSON.stringify({
      deviceId: 'phone-1',
      q: [0, 0, 0.7071, 0.7071],
      euler: { yaw: 90, pitch: 0, roll: 0 },
    });
    expect(parseViewerMessage(raw)).toEqual({
      deviceId: 'phone-1',
      orientation: { x: 0, y: 0, z: 0.7071, w: 0.7071 },
      euler: { yaw: 90, pitch: 0, roll: 0 },
    });
  });

  it('ignores legacy motion fields', () => {
    const raw = JSON.stringify({ deviceId: 'p', q: [0, 0, 0, 1], euler: { yaw: 0, pitch: 0, roll: 0 }, disp: [1, 2, 3] });
    expect(parseViewerMessage(raw)).toEqual({
      deviceId: 'p',
      orientation: { x: 0, y: 0, z: 0, w: 1 },
      euler: { yaw: 0, pitch: 0, roll: 0 },
    });
  });

  it('rejects malformed messages', () => {
    expect(parseViewerMessage('not json')).toBeUndefined();
    expect(parseViewerMessage(JSON.stringify({ deviceId: 'x', q: [0, 0, 1] }))).toBeUndefined();
    expect(parseViewerMessage(JSON.stringify({ deviceId: 'x', q: [0, 0, 0, 'a'], euler: {} }))).toBeUndefined();
  });
});

describe('viewerUrl', () => {
  it('uses wss on https pages and ws otherwise', () => {
    expect(viewerUrl({ protocol: 'https:', host: 'localhost:5174' })).toBe('wss://localhost:5174/viewer');
    expect(viewerUrl({ protocol: 'http:', host: 'localhost:5174' })).toBe('ws://localhost:5174/viewer');
  });
});
