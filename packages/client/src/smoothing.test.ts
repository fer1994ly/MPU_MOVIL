import { describe, expect, it, vi } from 'vitest';
import { angleBetween, type Quaternion } from '@mpu-movil/core';
import { createBrowserTracker } from './factory';
import { FakeSensorProvider } from './testing/fakes';
import { hold, simulateNoisyImu, turn } from './testing/device-motion-sim';

class FakeWebSocket {
  readyState = 1;
  binaryType = '';
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: (() => void) | null = null;
  constructor(public readonly url: string) {
    queueMicrotask(() => this.onopen?.());
  }
  send() {}
  close() {}
}

const DEG = Math.PI / 180;
/** A real phone at rest: calibrated gyros still show a small offset plus noise, accelerometers jitter. */
const PHONE_NOISE = {
  gyroBias: { x: 0.3 * DEG, y: -0.2 * DEG, z: 0.6 * DEG },
  gyroNoise: 0.5 * DEG,
  accelNoise: 0.05,
  seed: 7,
};
const deg = (a: Quaternion, b: Quaternion) => (angleBetween(a, b) * 180) / Math.PI;

async function track(options: { smoothing?: false }, segments: Parameters<typeof simulateNoisyImu>[0]) {
  const provider = new FakeSensorProvider();
  const tracker = createBrowserTracker({ url: 'ws://x', provider, webSocket: FakeWebSocket as never, ...options });
  const poses: Quaternion[] = [];
  tracker.on('pose', ({ orientation }) => poses.push(orientation));
  await tracker.start();
  const { samples, truth } = simulateNoisyImu(segments, PHONE_NOISE);
  for (const s of samples) provider.push(s);
  await vi.waitFor(() => expect(poses).toHaveLength(samples.length));
  return { poses, truth };
}

describe('sensor smoothing (createBrowserTracker default)', () => {
  it('keeps the cube still while the phone lies still (no jitter, no drift)', async () => {
    const { poses } = await track({}, [hold(10_000)]);
    const settled = poses[60]!; // after 1 s
    const worst = Math.max(...poses.slice(60).map((q) => deg(q, settled)));
    expect(worst).toBeLessThan(0.5);
  });

  it('still follows real movement accurately', async () => {
    const script = [hold(2000), turn('x', 60, 1000), hold(1500), turn('z', 90, 1200), hold(1500)];
    const { poses, truth } = await track({}, script);
    expect(deg(poses.at(-1)!, truth.at(-1)!)).toBeLessThan(3);
  });

  it('smoothing: false keeps the raw pipeline (a still phone drifts with gyro bias)', async () => {
    const { poses } = await track({ smoothing: false }, [hold(10_000)]);
    expect(deg(poses.at(-1)!, poses[60]!)).toBeGreaterThan(3);
  });
});
