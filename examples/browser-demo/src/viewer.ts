import { createBrowserViewer, type ViewerPose } from '@mpu-movil/client';

export type { ViewerPose };

/** Same-origin pose server URL (Vite proxies `/pose` to the Node server). */
export function viewerUrl(loc: Pick<Location, 'protocol' | 'host'>): string {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/pose`;
}

/** Subscribes to the pose server as a viewer; the transport reconnects if the server restarts. */
export function connectViewer(onPose: (pose: ViewerPose) => void, onStatus: (status: string) => void): void {
  const viewer = createBrowserViewer({ url: viewerUrl(location) });
  viewer.on('pose', onPose);
  viewer.on('status', (status) =>
    onStatus(status === 'open' ? 'Viewer connected. Move the phone.' : 'Viewer disconnected from server, retrying...'),
  );
  void viewer.start();
}
