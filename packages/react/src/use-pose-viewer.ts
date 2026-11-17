import { useEffect, useState } from 'react';
import {
  createBrowserViewer,
  type ConnectionOptions,
  type PoseViewer,
  type ViewerPose,
} from '@mpu-movil/client';
import { createFrameBatcher } from './frame-batcher';
import { useLatest } from './latest';
import type { PoseHookStatus } from './use-pose-tracker';

/** Options for `createBrowserViewer`, or a factory that builds the `PoseViewer` yourself. */
export type UsePoseViewerSource = ConnectionOptions | (() => PoseViewer);

export interface UsePoseViewerOptions {
  /** When false the viewer is not created, and an existing one is stopped. Default true. */
  enabled?: boolean;
  /** Called for every relayed pose, outside React state. Ideal for three.js refs. */
  onPose?: (pose: ViewerPose) => void;
}

export interface UsePoseViewerResult {
  /** `'idle'` while disabled and before the first effect; then the transport status. */
  status: PoseHookStatus;
  /** Latest pose of every connected device, updated at most once per animation frame. */
  devices: ViewerPose[];
  /** Last error: connection failures or malformed server data. */
  error: unknown;
}

/**
 * PC side: wraps a `PoseViewer` that connects on mount and stops on unmount.
 *
 * The viewer is recreated only when `url`, the `transport` identity or `enabled` changes, so
 * memoise a custom transport (`useMemo`, or create it outside the component). A factory is
 * called once per mount or `enabled` change; changing it alone does not recreate the viewer.
 */
export function usePoseViewer(source: UsePoseViewerSource, options: UsePoseViewerOptions = {}): UsePoseViewerResult {
  const { enabled = true } = options;
  const [status, setStatus] = useState<PoseHookStatus>('idle');
  const [devices, setDevices] = useState<ViewerPose[]>([]);
  const [error, setError] = useState<unknown>(undefined);

  const sourceRef = useLatest(source);
  const onPoseRef = useLatest(options.onPose);
  const isFactory = typeof source === 'function';
  const url = isFactory ? undefined : source.url;
  const transport = isFactory ? undefined : source.transport;

  useEffect(() => {
    if (!enabled) return;
    let viewer: PoseViewer;
    try {
      // Effects run after layout effects, so the ref already holds this render's source.
      const current = sourceRef.current;
      viewer = typeof current === 'function' ? current() : createBrowserViewer(current);
    } catch (e) {
      setError(e);
      return;
    }
    let active = true;
    const batcher = createFrameBatcher<undefined>(() => {
      if (active) setDevices(viewer.devices());
    });
    const offs = [
      viewer.on('pose', (pose) => {
        onPoseRef.current?.(pose);
        batcher.schedule(undefined);
      }),
      viewer.on('disconnect', () => batcher.schedule(undefined)),
      viewer.on('status', (s) => {
        if (active) setStatus(s);
      }),
      viewer.on('error', (e) => {
        if (active) setError(e);
      }),
    ];
    setError(undefined);
    viewer.start().catch((e: unknown) => {
      if (active) setError(e);
    });
    return () => {
      active = false;
      batcher.cancel();
      for (const off of offs) off();
      viewer.stop();
      setDevices([]);
      setStatus('idle');
    };
  }, [enabled, isFactory, url, transport, sourceRef, onPoseRef]);

  return { status, devices, error };
}
