import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TOLERANCE_DEG, buildScenario, connectViewer, lanIp, playInPage } from './scenario';

/**
 * The demo in real Mobile Safari on the Xcode iOS Simulator, driven by Apple's `safaridriver`.
 * The Simulator has no motion sensors, so the scenario's iOS-format `devicemotion` events are
 * injected; everything else (iOS WebKit, its user agent and `DeviceMotionEvent.requestPermission`,
 * WSS to the Node server) is the real thing. Boot an iPhone Simulator first, or set `SIM_UDID`.
 *
 *   npx playwright test --project=iphone-simulator
 */

const PORT = 4723;
const base = `http://127.0.0.1:${PORT}`;

function bootedIphone(): string | undefined {
  if (process.env.SIM_UDID) return process.env.SIM_UDID;
  if (process.platform !== 'darwin') return undefined;
  try {
    const out = JSON.parse(execFileSync('xcrun', ['simctl', 'list', 'devices', 'booted', '-j'], { encoding: 'utf8' }));
    const devices = Object.values(out.devices as Record<string, { name: string; udid: string }[]>).flat();
    return devices.find((d) => d.name.startsWith('iPhone'))?.udid;
  } catch {
    return undefined;
  }
}

const udid = bootedIphone();
test.skip(!lanIp, 'needs a non-loopback IPv4 address so the page acts as the phone');
test.skip(!udid, 'boot an iPhone in the iOS Simulator (or set SIM_UDID)');

async function wd<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json()) as { value: T & { error?: string; message?: string } };
  if (!res.ok) throw new Error(`WebDriver ${method} ${path}: ${json.value.error} ${json.value.message}`);
  return json.value;
}

let driver: ChildProcess | undefined;
let session: string | undefined;

test.afterAll(async () => {
  if (session) await wd('DELETE', `/session/${session}`).catch(() => {});
  driver?.kill();
});

test('iPhone Simulator Safari: orientation reaches the server accurately', async ({}, testInfo) => {
  test.setTimeout(180_000);
  driver = spawn('safaridriver', ['-p', String(PORT)], { stdio: 'ignore' });
  await expect.poll(() => fetch(`${base}/status`).then((r) => r.ok, () => false), { timeout: 10_000 }).toBe(true);

  ({ sessionId: session } = await wd<{ sessionId: string }>('POST', '/session', {
    capabilities: {
      alwaysMatch: {
        browserName: 'Safari',
        platformName: 'iOS',
        'safari:useSimulator': true,
        'safari:deviceUDID': udid,
        acceptInsecureCerts: true, // Vite's self-signed certificate
      },
    },
  }));
  const s = `/session/${session}`;
  const run = <T>(script: string, args: unknown[] = []) => wd<T>('POST', `${s}/execute/sync`, { script, args });
  await wd('POST', `${s}/timeouts`, { script: 60_000 });
  await wd('POST', `${s}/url`, { url: `https://${lanIp}:5173/` });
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
  const play = `const done = arguments[arguments.length - 1];
    (${playInPage.toString()})(arguments[0]).then(() => done('ok'), (e) => done('error: ' + e));`;
  for (const [i, slice] of buildScenario('ios').entries()) {
    viewer.markFresh();
    expect(await wd<string>('POST', `${s}/execute/async`, { script: play, args: [slice.events] })).toBe('ok');
    if (i === 0) await viewer.bindNewDevice(); // the device id only appears once frames flow
    results.push({ step: slice.name, errorDeg: await viewer.errorDegTo(slice.truth) });
  }
  viewer.close();

  const png = await wd<string>('GET', `${s}/screenshot`);
  writeFileSync(testInfo.outputPath('iphone-simulator.png'), Buffer.from(png, 'base64'));
  console.log('[iphone-simulator] convention=ios', JSON.stringify(results));
  for (const r of results) expect(r.errorDeg, r.step).toBeLessThan(TOLERANCE_DEG);
});
