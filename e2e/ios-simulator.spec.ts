import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TOLERANCE_DEG, buildScenario, connectViewer, lanIp, playInPage } from './scenario';
import { bootedIphone, openSimulatorSafari, playScript, type SafariSession } from './simulator';

/**
 * The demo in real Mobile Safari on the Xcode iOS Simulator, driven by Apple's `safaridriver`.
 * The Simulator has no motion sensors, so the scenario's iOS-format `devicemotion` events are
 * injected; everything else (iOS WebKit, its user agent and `DeviceMotionEvent.requestPermission`,
 * WSS to the Node server) is the real thing. Boot an iPhone Simulator first, or set `SIM_UDID`.
 *
 *   npx playwright test --project=iphone-simulator
 */

const udid = bootedIphone();
test.skip(!lanIp, 'needs a non-loopback IPv4 address so the page acts as the phone');
test.skip(!udid, 'boot an iPhone in the iOS Simulator (or set SIM_UDID)');

let safari: SafariSession | undefined;
test.afterAll(async () => {
  await safari?.close();
});

test('iPhone Simulator Safari: orientation reaches the server accurately', async ({}, testInfo) => {
  test.setTimeout(180_000);
  safari = await openSimulatorSafari(udid!);
  const { run } = safari;
  await safari.goto(`https://${lanIp}:5173/`);
  // The demo script fills the URL field once its handlers are attached; tapping earlier does nothing.
  await expect
    .poll(() => run<string>("return document.getElementById('url').value;"), { timeout: 15_000 })
    .toMatch(/^wss:/);

  // Evidence this is real iOS Safari, then stand in for the user tapping "Allow" on the motion prompt.
  const env = await run<{ ua: string; prompt: string; secure: boolean }>(
    "return { ua: navigator.userAgent, prompt: typeof DeviceMotionEvent.requestPermission, secure: isSecureContext };",
  );
  console.log('[iphone-simulator]', JSON.stringify(env));
  expect(env.ua).toMatch(/iPhone/);
  expect(env.prompt).toBe('function');
  expect(env.secure).toBe(true);
  await run("DeviceMotionEvent.requestPermission = async () => 'granted';");

  const viewer = await connectViewer();
  await viewer.snapshotOthers();
  // safaridriver's Element Click never reaches the page's listener on the iOS Simulator, so tap in-page.
  // No user gesture is needed: the permission prompt was answered above.
  await run("document.getElementById('start').click();");
  await expect
    .poll(() => run<string>("return document.getElementById('status').textContent;"), { timeout: 15_000 })
    .toBe('Connection: open');

  const results: { step: string; errorDeg: number }[] = [];
  const play = playScript(playInPage.toString());
  for (const [i, slice] of buildScenario('ios').entries()) {
    viewer.markFresh();
    expect(await safari.call<string>('POST', '/execute/async', { script: play, args: [slice.events] })).toBe('ok');
    if (i === 0) await viewer.bindNewDevice(); // the device id only appears once frames flow
    results.push({ step: slice.name, errorDeg: await viewer.errorDegTo(slice.truth) });
  }
  viewer.close();

  writeFileSync(testInfo.outputPath('iphone-simulator.png'), await safari.screenshot());
  console.log('[iphone-simulator] convention=ios', JSON.stringify(results));
  for (const r of results) expect(r.errorDeg, r.step).toBeLessThan(TOLERANCE_DEG);
});
