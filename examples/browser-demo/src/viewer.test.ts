import { describe, expect, it } from 'vitest';
import { viewerUrl } from './viewer';

describe('viewerUrl', () => {
  it('points at the pose server path, with wss on https pages and ws otherwise', () => {
    expect(viewerUrl({ protocol: 'https:', host: 'localhost:5174' })).toBe('wss://localhost:5174/pose');
    expect(viewerUrl({ protocol: 'http:', host: 'localhost:5174' })).toBe('ws://localhost:5174/pose');
  });
});
