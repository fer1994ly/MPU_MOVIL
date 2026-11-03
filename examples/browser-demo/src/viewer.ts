import type { Quaternion, Vector3 } from '@mpu-movil/core';

/** A pose as relayed by the example node server on `/viewer`. */
export interface ViewerPose {
  deviceId: string;
  orientation: Quaternion;
  euler: { yaw: number; pitch: number; roll: number }; // degrees
  /** Relative displacement in metres, world frame (Z up). Zero when absent. */
  displacement: Vector3;
  stationary: boolean;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Parses one relay message; returns undefined for anything malformed. */
export function parseViewerMessage(raw: string): ViewerPose | undefined {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof data !== 'object' || data === null) return undefined;
  const { deviceId, q, euler, disp, stationary } = data as Record<string, unknown>;
  if (typeof deviceId !== 'string' || !Array.isArray(q) || q.length !== 4 || !q.every(isNum)) return undefined;
  if (typeof euler !== 'object' || euler === null) return undefined;
  const { yaw, pitch, roll } = euler as Record<string, unknown>;
  if (!isNum(yaw) || !isNum(pitch) || !isNum(roll)) return undefined;
  const [x, y, z, w] = q as number[];
  const validDisp = Array.isArray(disp) && disp.length === 3 && disp.every(isNum);
  const [dx, dy, dz] = validDisp ? (disp as number[]) : [0, 0, 0];
  return {
    deviceId,
    orientation: { x: x!, y: y!, z: z!, w: w! },
    euler: { yaw, pitch, roll },
    displacement: { x: dx!, y: dy!, z: dz! },
    stationary: stationary === true,
  };
}

/** Same-origin viewer URL (Vite proxies `/viewer` to the relay). */
export function viewerUrl(loc: Pick<Location, 'protocol' | 'host'>): string {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/viewer`;
}

/** Connects to the relay and reconnects every 2 s if the server is restarted. */
export function connectViewer(
  onPose: (pose: ViewerPose) => void,
  onStatus: (status: string) => void,
): void {
  const open = (): void => {
    const socket = new WebSocket(viewerUrl(location));
    socket.addEventListener('open', () => onStatus('Viewer connected. Move the phone.'));
    socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return;
      const pose = parseViewerMessage(event.data);
      if (pose) onPose(pose);
    });
    socket.addEventListener('close', () => {
      onStatus('Viewer disconnected from server, retrying...');
      setTimeout(open, 2000);
    });
  };
  open();
}
