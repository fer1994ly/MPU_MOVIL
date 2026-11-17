import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createBrowserTracker,
  type BrowserTrackerOptions,
  type PoseTracker,
  type PoseUpdate,
} from '@mpu-movil/client';
import type { TransportStatus } from '@mpu-movil/core';
import { createFrameBatcher } from './frame-batcher';
import { useLatest } from './latest';

/** `'idle'` until the first `start()`; afterwards the transport status (`'closed'` after `stop()`). */
export type PoseHookStatus = 'idle' | TransportStatus;

/** Options for `createBrowserTracker`, or a factory that builds the `PoseTracker` yourself. */
export type UsePoseTrackerSource = BrowserTrackerOptions | (() => PoseTracker);

export interface UsePoseTrackerOptions {
  /** Called for every sensor sample (~60 Hz), outside React state. Ideal for three.js refs. */
  onPose?: (update: PoseUpdate) => void;
}

export interface UsePoseTrackerResult {
  status: PoseHookStatus;
  /** Latest pose, updated at most once per animation frame. */
  pose: PoseUpdate | undefined;
  /** Last error: a `PermissionDeniedError`, a connection failure, or a processing error. */
  error: unknown;
  /** True between a successful `start()` and `stop()`/unmount. */
  running: boolean;
  /**
   * Creates the tracker from the latest options and starts it; a running tracker is replaced.
   * Call it from a user gesture (e.g. onClick): iOS only grants sensor access there.
   * Never rejects: resolves `true` when running, `false` on failure (see `error`).
   */
  start: () => Promise<boolean>;
  stop: () => Promise<void>;
  /** Uses the current orientation as the reference. False before the first sample. */
  calibrate: () => boolean;
}

interface Active {
  tracker: PoseTracker;
  detach: () => void;
}

/**
 * Phone side: wraps a `PoseTracker`. Nothing is created until `start()`; the tracker is
 * stopped on unmount. Changing options never restarts it: call `start()` again.
 */
export function usePoseTracker(
  source: UsePoseTrackerSource,
  options: UsePoseTrackerOptions = {},
): UsePoseTrackerResult {
  const [status, setStatus] = useState<PoseHookStatus>('idle');
  const [pose, setPose] = useState<PoseUpdate | undefined>(undefined);
  const [error, setError] = useState<unknown>(undefined);
  const [running, setRunning] = useState(false);

  const sourceRef = useLatest(source);
  const onPoseRef = useLatest(options.onPose);
  const activeRef = useRef<Active | undefined>(undefined);
  const generationRef = useRef(0);

  /** Synchronous so that a restart keeps `requestPermission()` inside the user gesture. */
  const teardown = useCallback((): Promise<void> | undefined => {
    const active = activeRef.current;
    activeRef.current = undefined;
    if (!active) return undefined;
    active.detach();
    return active.tracker.stop();
  }, []);

  const start = useCallback(async (): Promise<boolean> => {
    const generation = ++generationRef.current;
    void teardown();
    let tracker: PoseTracker;
    try {
      const current = sourceRef.current;
      tracker = typeof current === 'function' ? current() : createBrowserTracker(current);
    } catch (e) {
      setError(e);
      setRunning(false);
      return false;
    }
    const isCurrent = () => generationRef.current === generation;
    const batcher = createFrameBatcher<PoseUpdate>((update) => {
      if (isCurrent()) setPose(update);
    });
    const offs = [
      tracker.on('pose', (update) => {
        onPoseRef.current?.(update);
        batcher.schedule(update);
      }),
      tracker.on('status', (s) => {
        if (isCurrent()) setStatus(s);
      }),
      tracker.on('error', (e) => {
        if (isCurrent()) setError(e);
      }),
    ];
    const detach = () => {
      batcher.cancel();
      for (const off of offs) off();
    };
    activeRef.current = { tracker, detach };
    setError(undefined);
    try {
      await tracker.start(); // calls requestPermission() synchronously, inside the gesture
    } catch (e) {
      if (isCurrent()) {
        void teardown();
        setError(e);
        setRunning(false);
      }
      return false;
    }
    if (!isCurrent()) return false; // superseded by stop(), another start() or unmount
    setRunning(true);
    return true;
  }, [teardown, sourceRef, onPoseRef]);

  const stop = useCallback(async (): Promise<void> => {
    generationRef.current++;
    const stopped = teardown();
    setRunning(false);
    if (stopped) {
      setStatus('closed');
      await stopped;
    }
  }, [teardown]);

  const calibrate = useCallback(() => activeRef.current?.tracker.calibrate() ?? false, []);

  useEffect(
    () => () => {
      generationRef.current++;
      void teardown();
    },
    [teardown],
  );

  return { status, pose, error, running, start, stop, calibrate };
}
