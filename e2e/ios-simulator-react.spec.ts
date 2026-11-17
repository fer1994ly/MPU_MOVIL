import { writeFileSync } from 'node:fs';
import { devices, expect, test } from '@playwright/test';
import { DEMO_PORT, E2E_ROOM, errorDeg, renderedDevices, supabaseReady } from './react-viewer';
import { TOLERANCE_DEG, buildScenario, lanIp, playInPage } from './scenario';
import { bootedIphone, openSimulatorSafari, playScript, type SafariSession } from './simulator';

/**
 * React demo with the phone page in real Mobile Safari on the Xcode iOS Simulator (safaridriver) and
 * the PC viewer in desktop Chromium. iOS-format `devicemotion` events are injected (the Simulator has
 * no sensors); the orientation the PC renders must match the ground truth after each movement.
 *
 *   npx playwright test --project=iphone-simulator-react
 */

const udid = bootedIphone();
test.skip(!lanIp, 'needs a non-loopback IPv4 address so the page acts as the phone');
test.skip(!udid, 'boot an iPhone in the iOS Simulator (or set SIM_UDID)');
test.describe.configure({ mode: 'serial' }); // one Simulator Safari at a time

let safari: SafariSession | undefined;
test.afterEach(async () => {
  await safari?.close();
  safari = undefined;
});

for (const backend of ['ws', 'supabase'] as const) {
  test(`iPhone Simulator Safari: React demo mirrors the phone on the PC (${backend})`, async ({ browser }, testInfo) => {
    test.skip(backend === 'supabase' && !supabaseReady, 'set SUPABASE_URL and SUPABASE_ANON_KEY (npm run test:e2e:supabase)');
    test.setTimeout(180_000);
    const query = `backend=${backend}&room=${E2E_ROOM}`;

    const pc = await browser.newContext({ ...devices['Desktop Chrome'], ignoreHTTPSErrors: true });
    const viewer = await pc.newPage();
    await viewer.goto(`https://localhost:${DEMO_PORT}/?${query}`);
    await expect(viewer.getByText('Viewer: open')).toBeVisible({ timeout: 15_000 });
    await viewer.waitForTimeout(500);
    const others = new Set((await renderedDevices(viewer)).keys());

    safari = await openSimulatorSafari(udid!);
    const { run } = safari;
    await safari.goto(`https://${lanIp}:${DEMO_PORT}/?role=phone&${query}`);
    // Wait for React to mount the Start button before tapping.
    await expect
      .poll(() => run<boolean>("return !!document.querySelector('button');"), { timeout: 15_000 })
      .toBe(true);
    const env = await run<{ ua: string; prompt: string; secure: boolean }>(
      "return { ua: navigator.userAgent, prompt: typeof DeviceMotionEvent.requestPermission, secure: isSecureContext };",
    );
    expect(env.ua).toMatch(/iPhone/);
    expect(env.prompt).toBe('function');
    expect(env.secure).toBe(true);
    await run("DeviceMotionEvent.requestPermission = async () => 'granted';"); // stands in for tapping "Allow"
    // safaridriver's Element Click never reaches page listeners on the Simulator, so click in-page.
    await run("[...document.querySelectorAll('button')].find((b) => b.textContent === 'Start').click();");
    await expect
      .poll(() => run<string>("return document.querySelector('.status').textContent;"), { timeout: 15_000 })
      .toBe('Connection: open');

    let device: string | undefined;
    const results: { step: string; errorDeg: number }[] = [];
    const play = playScript(playInPage.toString());
    for (const slice of buildScenario('ios')) {
      expect(await safari.call<string>('POST', '/execute/async', { script: play, args: [slice.events] })).toBe('ok');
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

    writeFileSync(testInfo.outputPath(`iphone-simulator-react-${backend}-phone.png`), await safari.screenshot());
    await viewer.screenshot({ path: testInfo.outputPath(`iphone-simulator-react-${backend}-pc.png`) });
    console.log(`[iphone-simulator-react] backend=${backend} ua=${env.ua}`, JSON.stringify(results));
    await pc.close();
  });
}
