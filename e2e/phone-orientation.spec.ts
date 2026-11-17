import { expect, test } from '@playwright/test';
import type { MotionConvention } from '../packages/client/src/testing/device-motion-sim';
import { TOLERANCE_DEG, buildScenario, connectViewer, lanIp, playInPage } from './scenario';

/**
 * Simulated phone, real everything else: the demo page runs in an emulated iPhone (WebKit) or
 * Android (Chromium) browser and receives synthetic `devicemotion` events laid out exactly like
 * that platform reports them. Poses travel phone -> WSS -> Node server -> subscribed viewer, where this
 * test compares them with the ground-truth orientation after each movement.
 */

test.skip(!lanIp, 'needs a non-loopback IPv4 address so the page acts as the phone');

test('phone orientation reaches the server accurately', async ({ page }, testInfo) => {
  const convention: MotionConvention = testInfo.project.name.startsWith('iphone') ? 'ios' : 'w3c';

  // Stand in for the OS: grant the iOS motion prompt, and hide the Generic Sensor API so Android
  // also goes through `devicemotion` (headless Chromium has no real sensors behind it).
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    delete w.Accelerometer;
    delete w.Gyroscope;
    if (!('DeviceMotionEvent' in w)) w.DeviceMotionEvent = class DeviceMotionEvent extends Event {};
    (w.DeviceMotionEvent as { requestPermission?: () => Promise<string> }).requestPermission = async () => 'granted';
  });

  const viewer = await connectViewer();
  await page.goto(`https://${lanIp}:5173/`);
  await viewer.snapshotOthers();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.locator('#status')).toHaveText('Connection: open');

  const results: { step: string; errorDeg: number }[] = [];
  for (const [i, slice] of buildScenario(convention).entries()) {
    viewer.markFresh();
    await page.evaluate(playInPage, slice.events);
    if (i === 0) await viewer.bindNewDevice(); // the device id only appears once frames flow
    results.push({ step: slice.name, errorDeg: await viewer.errorDegTo(slice.truth) });
  }

  await page.screenshot({ path: testInfo.outputPath(`${testInfo.project.name}.png`) });
  viewer.close();
  console.log(`[${testInfo.project.name}] convention=${convention}`, JSON.stringify(results));
  for (const r of results) expect(r.errorDeg, `${r.step} (${convention})`).toBeLessThan(TOLERANCE_DEG);
});
