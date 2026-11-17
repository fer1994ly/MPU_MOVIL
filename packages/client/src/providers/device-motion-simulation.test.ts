import { describe, expect, it } from 'vitest';
import { angleBetween, type Quaternion } from '@mpu-movil/core';
import { MadgwickFilter } from '../fusion';
import { hold, simulateDeviceMotion, turn, type MotionConvention } from '../testing/device-motion-sim';
import { DeviceMotionProvider } from './device-motion-provider';

class Target {
  private listener: ((e: unknown) => void) | undefined;
  addEventListener(_: string, l: (e: unknown) => void) {
    this.listener = l;
  }
  removeEventListener() {
    this.listener = undefined;
  }
  emit(e: unknown) {
    this.listener?.(e);
  }
}

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1';
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

/** Tilt up, roll, turn left, then a combined twist: exercises every axis and the gravity anchor. */
const SCRIPT = [
  hold(500),
  turn('x', 60, 1000),
  hold(500),
  turn('y', -45, 800),
  hold(500),
  turn('z', 90, 1200),
  hold(500),
  turn('x', -30, 600),
  hold(1000),
];

async function run(convention: MotionConvention, userAgent: string) {
  const target = new Target();
  const provider = new DeviceMotionProvider({ target, navigator: { userAgent, maxTouchPoints: 5 } });
  const filter = new MadgwickFilter();
  let est: Quaternion | undefined;
  provider.onSample((s) => (est = filter.update(s)));
  await provider.start();
  const { events, truth } = simulateDeviceMotion(SCRIPT, convention);
  let worstDeg = 0;
  events.forEach((e, i) => {
    target.emit(e);
    worstDeg = Math.max(worstDeg, (angleBetween(est!, truth[i]!) * 180) / Math.PI);
  });
  const finalDeg = (angleBetween(est!, truth.at(-1)!) * 180) / Math.PI;
  return { worstDeg, finalDeg };
}

describe('DeviceMotionProvider + Madgwick against a simulated phone (ground truth)', () => {
  it('tracks an iPhone (WebKit axis order and sign) within 3 degrees', async () => {
    const { worstDeg, finalDeg } = await run('ios', IPHONE_UA);
    expect(finalDeg).toBeLessThan(1.5);
    expect(worstDeg).toBeLessThan(3);
  });

  it('tracks an Android phone (W3C convention) within 3 degrees', async () => {
    const { worstDeg, finalDeg } = await run('w3c', ANDROID_UA);
    expect(finalDeg).toBeLessThan(1.5);
    expect(worstDeg).toBeLessThan(3);
  });
});
