import { createPoseServer } from '@mpu-movil/server-ws';

const port = Number(process.env.PORT ?? 8080);
const LOG_INTERVAL_MS = 250;

// Phones stream pose frames to /pose. Viewers (e.g. the demo page opened on the PC) connect to the
// same endpoint and send a viewer `subscribe` message; the PoseServer then relays every processed
// pose to them, so no separate relay is needed.
const server = createPoseServer({ port, path: '/pose', smoothing: 0.2 });
const lastLog = new Map<string, number>();

server.on('connect', (deviceId) => console.log(`[connect] ${deviceId}`));
server.on('disconnect', (deviceId) => console.log(`[disconnect] ${deviceId}`));
server.on('error', (error, connectionId) => console.error(`[error] ${connectionId}:`, error));

server.on('pose', (pose) => {
  const now = Date.now();
  if (now - (lastLog.get(pose.deviceId) ?? 0) < LOG_INTERVAL_MS) return; // throttle the log
  lastLog.set(pose.deviceId, now);
  const { yaw, pitch, roll } = pose.euler;
  console.log(
    `${pose.deviceId}  yaw ${yaw.toFixed(1).padStart(7)}  pitch ${pitch.toFixed(1).padStart(7)}  roll ${roll.toFixed(1).padStart(7)}`,
  );
});

await server.start();
console.log(`Pose server listening on ws://0.0.0.0:${server.port}/pose (phones and viewers)`);
