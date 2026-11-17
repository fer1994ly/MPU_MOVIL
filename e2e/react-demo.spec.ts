import { devices, expect, test } from '@playwright/test';
import type { MotionConvention } from '../packages/client/src/testing/device-motion-sim';
import { DEMO_PORT, E2E_ROOM, errorDeg, renderedDevices, supabaseReady } from './react-viewer';
import { TOLERANCE_DEG, buildScenario, lanIp, playInPage } from './scenario';

/**
 * React demo, PC and mobile together: the PC page (desktop browser, localhost = viewer) and the phone
 * page (emulated phone, LAN address = tracker) run side by side. Synthetic `devicemotion` events drive
 * the phone; the orientation the PC page renders must match the ground truth after each movement.
 * Runs over the WebSocket server and, when local Supabase is configured, over Supabase Realtime.
 */

test.skip(!lanIp, 'needs a non-loopback IPv4 address so the phone page acts as the phone');

for (const backend of ['ws', 'supabase'] as const) {
  test(`React demo mirrors the phone on the PC (${backend})`, async ({ page: phone, browser }, testInfo) => {
    test.skip(backend === 'supabase' && !supabaseReady, 'set SUPABASE_URL and SUPABASE_ANON_KEY (npm run test:e2e:supabase)');
    const convention: MotionConvention = testInfo.project.name.includes('iphone') ? 'ios' : 'w3c';
    const query = `backend=${backend}&room=${E2E_ROOM}`;

    await phone.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      delete w.Accelerometer;
      delete w.Gyroscope;
      if (!('DeviceMotionEvent' in w)) w.DeviceMotionEvent = class DeviceMotionEvent extends Event {};
      (w.DeviceMotionEvent as { requestPermission?: () => Promise<string> }).requestPermission = async () => 'granted';
    });

    const pc = await browser.newContext({ ...devices['Desktop Chrome'], ignoreHTTPSErrors: true });
    const viewer = await pc.newPage();
    await viewer.goto(`https://localhost:${DEMO_PORT}/?${query}`);
    await expect(viewer.getByText('Viewer: open')).toBeVisible({ timeout: 15_000 });
    await expect(viewer.getByRole('img', { name: /QR code for https:\/\// }).first()).toBeVisible();
    await viewer.waitForTimeout(500);
    const others = new Set((await renderedDevices(viewer)).keys()); // e.g. a real phone on the LAN

    await phone.goto(`https://${lanIp}:${DEMO_PORT}/?role=phone&${query}`);
    await phone.getByRole('button', { name: 'Start' }).click();
    await expect(phone.getByText('Connection: open')).toBeVisible({ timeout: 15_000 });

    let device: string | undefined;
    const results: { step: string; errorDeg: number }[] = [];
    for (const slice of buildScenario(convention)) {
      await phone.evaluate(playInPage, slice.events);
      // The PC re-renders per animation frame; wait for it to settle on the movement's end pose.
      let last = Number.POSITIVE_INFINITY;
      await expect
        .poll(
          async () => {
            const rendered = await renderedDevices(viewer);
            device ??= [...rendered.keys()].find((id) => !others.has(id));
            const q = device === undefined ? undefined : rendered.get(device);
            last = q ? errorDeg(q, slice.truth) : Number.POSITIVE_INFINITY;
            return last;
          },
          { timeout: 8_000, message: `${slice.name}: PC pose should match the phone` },
        )
        .toBeLessThan(TOLERANCE_DEG);
      results.push({ step: slice.name, errorDeg: last });
    }

    await viewer.screenshot({ path: testInfo.outputPath(`${testInfo.project.name}-${backend}-pc.png`) });
    await phone.screenshot({ path: testInfo.outputPath(`${testInfo.project.name}-${backend}-phone.png`) });
    console.log(`[${testInfo.project.name}] backend=${backend} convention=${convention}`, JSON.stringify(results));

    // Stopping the phone page removes its card from the PC.
    await phone.close();
    await expect.poll(async () => (await renderedDevices(viewer)).has(device!), { timeout: 15_000 }).toBe(false);
    await pc.close();
  });
}
