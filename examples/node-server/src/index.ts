import { createPoseServer } from '@mpu-movil/server';
import { WebSocket, WebSocketServer } from 'ws';

const port = Number(process.env.PORT ?? 8080);
const viewerPort = Number(process.env.VIEWER_PORT ?? 8081);
const LOG_INTERVAL_MS = 250;

// Viewers (e.g. the demo page opened on the PC) receive every pose as JSON so they can render it.
// This relay lives in the example on purpose: the library only delivers poses; what an app does
// with them (broadcast, store, drive a game...) is application code.
const viewers = new WebSocketServer({ port: viewerPort, path: '/viewer' });
viewers.on('connection', () => console.log(`[viewer] connected (${viewers.clients.size} total)`));

const server = createPoseServer({ port, path: '/pose', smoothing: 0.2 });
const lastLog = new Map<string, number>();

server.on('connect', (deviceId) => console.log(`[connect] ${deviceId}`));
server.on('disconnect', (deviceId) => console.log(`[disconnect] ${deviceId}`));
server.on('error', (error, connectionId) => console.error(`[error] ${connectionId}:`, error));

server.on('pose', (pose) => {
  if (viewers.clients.size > 0) {
    const { x, y, z, w } = pose.quaternion;
    const message = JSON.stringify({
      deviceId: pose.deviceId,
      q: [x, y, z, w],
      euler: pose.euler,
      disp: [pose.displacement.x, pose.displacement.y, pose.displacement.z],
      stationary: pose.stationary,
    });
    for (const client of viewers.clients) if (client.readyState === WebSocket.OPEN) client.send(message);
  }

  const now = Date.now();
  if (now - (lastLog.get(pose.deviceId) ?? 0) < LOG_INTERVAL_MS) return; // throttle the log
  lastLog.set(pose.deviceId, now);
  const { yaw, pitch, roll } = pose.euler;
  console.log(
    `${pose.deviceId}  yaw ${yaw.toFixed(1).padStart(7)}  pitch ${pitch.toFixed(1).padStart(7)}  roll ${roll.toFixed(1).padStart(7)}` +
      `  ${pose.stationary ? 'still' : 'moving'}`,
  );
});

await server.start();
console.log(`Pose server listening on ws://0.0.0.0:${server.port}/pose`);
console.log(`Viewer relay listening on ws://0.0.0.0:${viewerPort}/viewer`);
