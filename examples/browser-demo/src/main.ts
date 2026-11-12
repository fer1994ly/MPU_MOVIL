import { toEuler } from '@mpu-movil/core';
import { PermissionDeniedError, createBrowserTracker, type PoseTracker } from '@mpu-movil/client';
import { quaternionToMatrix3d } from './cube';
import { magnetometerStatus } from './magnetometer';
import { isHostMachine, renderPhoneQr } from './qr';
import { connectViewer } from './viewer';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const urlInput = $<HTMLInputElement>('url');
const startButton = $<HTMLButtonElement>('start');
const calibrateButton = $<HTMLButtonElement>('calibrate');
const statusEl = $('status');
const readout = $('readout');
const cube = $('cube');
const magEl = $('mag');
const magHintEl = $('mag-hint');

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
      readout.textContent =
        `yaw   ${f(yaw)}\npitch ${f(pitch)}\nroll  ${f(roll)}\n` +
        `(${pose.deviceId.slice(0, 8)})`;
      cube.style.transform = quaternionToMatrix3d(pose.orientation);
    },
    (status) => (statusEl.textContent = status),
  );
}

// Vite proxies /pose to the Node server, so the phone only talks to this origin over WSS.
urlInput.value = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/pose`;

const deg = (rad: number): string => ((rad * 180) / Math.PI).toFixed(1).padStart(7);
let tracker: PoseTracker | undefined;

const magSupported = 'Magnetometer' in window;
let lastMagAt: number | undefined;
const renderMagnetometer = (): void => {
  const s = magnetometerStatus({ supported: magSupported, lastMagAt, now: performance.now() });
  magEl.dataset.state = s.state;
  magEl.textContent = s.label;
  magHintEl.textContent = s.hint ?? '';
};
renderMagnetometer();
setInterval(renderMagnetometer, 250);

startButton.addEventListener('click', async () => {
  // Must run inside a user gesture: iOS only shows the motion-permission prompt then.
  if (tracker) await tracker.stop();
  try {
    tracker = createBrowserTracker({
      url: urlInput.value,
      provider: 'auto',
      codec: 'binary',
    });
    tracker.on('status', (status) => (statusEl.textContent = `Connection: ${status}`));
    tracker.on('error', (error) => (statusEl.textContent = `Error: ${String(error)}`));
    tracker.on('pose', ({ orientation, magnetometer }) => {
      if (magnetometer) lastMagAt = performance.now();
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
