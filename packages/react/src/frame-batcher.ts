/**
 * Coalesces bursts of updates into at most one `flush` per animation frame, keeping only the
 * latest value. Without `requestAnimationFrame` (SSR, tests, workers) every update flushes
 * immediately. `requestAnimationFrame` is looked up on each call so it can be stubbed.
 */
export interface FrameBatcher<T> {
  schedule(value: T): void;
  /** Drops any pending value; nothing flushes after this until the next `schedule`. */
  cancel(): void;
}

export function createFrameBatcher<T>(flush: (value: T) => void): FrameBatcher<T> {
  let pending: { value: T } | undefined;
  let handle: number | undefined;
  return {
    schedule(value) {
      const raf = globalThis.requestAnimationFrame as typeof requestAnimationFrame | undefined;
      if (typeof raf !== 'function') {
        flush(value);
        return;
      }
      pending = { value };
      if (handle !== undefined) return;
      handle = raf(() => {
        handle = undefined;
        const next = pending;
        pending = undefined;
        if (next) flush(next.value);
      });
    },
    cancel() {
      pending = undefined;
      if (handle === undefined) return;
      const caf = globalThis.cancelAnimationFrame as typeof cancelAnimationFrame | undefined;
      if (typeof caf === 'function') caf(handle);
      handle = undefined;
    },
  };
}
