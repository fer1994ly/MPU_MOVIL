import { useMemo } from 'react';
import { toEuler } from '@mpu-movil/core';
import { PermissionDeniedError, usePoseTracker, type BrowserTrackerOptions } from '@mpu-movil/react';
import { Cube, Readout } from './CubeView';

const DEG = 180 / Math.PI;

/** Phone side: Start (inside the tap, as iOS requires), Calibrate, and a local preview. */
export function PhoneScreen({ tracker }: { tracker: BrowserTrackerOptions }) {
  const { status, pose, error, running, start, calibrate } = usePoseTracker(tracker);
  const euler = useMemo(() => {
    if (!pose) return undefined;
    const e = toEuler(pose.orientation);
    return { yaw: e.yaw * DEG, pitch: e.pitch * DEG, roll: e.roll * DEG };
  }, [pose]);
  const message =
    error instanceof PermissionDeniedError
      ? 'Sensor permission denied. Allow motion access and tap Start again.'
      : error
        ? `Error: ${String(error)}`
        : status === 'idle'
          ? 'Idle. Tap Start to grant sensor access.'
          : `Connection: ${status}`;
  return (
    <main>
      <h1>mpu-movil: phone</h1>
      <div className="row">
        <button onClick={() => void start()}>{running ? 'Restart' : 'Start'}</button>
        <button onClick={() => calibrate()} disabled={!running}>
          Calibrate
        </button>
      </div>
      <p className="status">{message}</p>
      <Cube orientation={pose?.orientation} />
      <Readout euler={euler} />
    </main>
  );
}
