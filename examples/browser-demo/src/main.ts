import { toEuler } from '@mpu-movil/core';
import { PermissionDeniedError, createBrowserTracker, type PoseTracker } from '@mpu-movil/client';
import { displacementToTranslate3d, quaternionToMatrix3d } from './cube';
import { isHostMachine, renderPhoneQr } from './qr';
import { connectViewer } from './viewer';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const urlInput = $<HTMLInputElement>('url');
const startButton = $<HTMLButtonElement>('start');
const calibrateButton = $<HTMLButtonElement>('calibrate');
const statusEl = $('status');
const readout = $('readout');
const cube = $('cube');

// 1 m of phone movement = 600 px on screen; clamp so drift can't throw the cube out of view.
const PX_PER_METER = 600;
const MAX_SHIFT_PX = 220;

void renderPhoneQr($('qr')).catch((error) => console.error('QR render failed', error));

// On the PC the page is a viewer: it mirrors whatever the phone sends to the server.
// On the phone it is the sensor client (Start / Calibrate).
if (isHostMachine()) {
  $('controls').hidden = true;
  statusEl.textContent = 'Viewer: waiting for the phone...';
  connectViewer(
    (pose) => {
      const { yaw, pitch, roll } = pose.euler;
      const f = (v: number): string => v.toFixed(1).padStart(7);
      const d = pose.displacement;
      const cm = (m: number): string => (m * 100).toFixed(1).padStart(7);
      readout.textContent =
        `yaw   ${f(yaw)}\npitch ${f(pitch)}\nroll  ${f(roll)}\n` +
        `move  x${cm(d.x)} y${cm(d.y)} z${cm(d.z)} cm\n${pose.stationary ? 'still' : 'moving'}  (${pose.deviceId.slice(0, 8)})`;
      // Translate first, then rotate around the cube's own centre.
      cube.style.transform = `${displacementToTranslate3d(d, PX_PER_METER, MAX_SHIFT_PX)} ${quaternionToMatrix3d(pose.orientation)}`;
    },
    (status) => (statusEl.textContent = status),
  );
}

// Vite proxies /pose to the Node server, so the phone only talks to this origin over WSS.
urlInput.value = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/pose`;

const deg = (rad: number): string => ((rad * 180) / Math.PI).toFixed(1).padStart(7);
let tracker: PoseTracker | undefined;

startButton.addEventListener('click', async () => {
  // Must run inside a user gesture: iOS only shows the motion-permission prompt then.
  if (tracker) await tracker.stop();
  try {
    tracker = createBrowserTracker({
      url: urlInput.value,
      provider: 'auto',
      codec: 'binary',
      // IMU displacement drifts, so pull it back to the origin whenever the phone rests: the cube
      // follows a movement, then glides back to the centre about a second after you stop.
      motion: { decayDisplacementWhenStationary: true, displacementDecayTimeConstantMs: 700 },
    });
    tracker.on('status', (status) => (statusEl.textContent = `Connection: ${status}`));
    tracker.on('error', (error) => (statusEl.textContent = `Error: ${String(error)}`));
    tracker.on('pose', ({ orientation }) => {
      const e = toEuler(orientation);
      readout.textContent = `yaw   ${deg(e.yaw)}\npitch ${deg(e.pitch)}\nroll  ${deg(e.roll)}`;
      cube.style.transform = quaternionToMatrix3d(orientation);
    });
    await tracker.start();
    calibrateButton.disabled = false;
    startButton.textContent = 'Restart';
  } catch (error) {
    statusEl.textContent =
      error instanceof PermissionDeniedError ? 'Sensor permission denied.' : `Could not start: ${String(error)}`;
  }
});

calibrateButton.addEventListener('click', () => {
  if (!tracker?.calibrate()) statusEl.textContent = 'No sensor data yet, hold still and try again.';
});
