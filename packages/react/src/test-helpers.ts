import { vi } from 'vitest';

/** Test helper: replaces `requestAnimationFrame` with a manual queue. Not part of the public API. */
export function stubAnimationFrames() {
  let queue = new Map<number, FrameRequestCallback>();
  let next = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    queue.set(++next, cb);
    return next;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    queue.delete(id);
  });
  return {
    /** Number of frames currently scheduled. */
    get pending(): number {
      return queue.size;
    },
    /** Runs every scheduled frame callback once. */
    flush(): void {
      const callbacks = [...queue.values()];
      queue = new Map();
      for (const cb of callbacks) cb(performance.now());
    },
  };
}

/** Test helper: removes `requestAnimationFrame` so updates apply immediately. */
export function removeAnimationFrames(): void {
  vi.stubGlobal('requestAnimationFrame', undefined);
  vi.stubGlobal('cancelAnimationFrame', undefined);
}

const G = 9.81;

/** Phone lying flat, screen up, optionally rotating about the vertical axis at `yawRateRad`. */
export const flatSample = (i: number, yawRateRad = 0, dtMs = 10) => ({
  t: 1000 + i * dtMs,
  gyro: { x: 0, y: 0, z: yawRateRad },
  accel: { x: 0, y: 0, z: G },
});
