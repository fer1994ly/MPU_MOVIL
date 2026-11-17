import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { expect } from '@playwright/test';

/**
 * Real Mobile Safari on the Xcode iOS Simulator, driven over WebDriver by Apple's `safaridriver`.
 * Boot an iPhone Simulator first, or set `SIM_UDID`.
 */

export function bootedIphone(): string | undefined {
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

export interface SafariSession {
  /** Runs a synchronous script in the page and returns its result. */
  run<T>(script: string, args?: unknown[]): Promise<T>;
  /** Raw WebDriver call scoped to this session (e.g. `POST /execute/async`). */
  call<T>(method: string, path: string, body?: unknown): Promise<T>;
  goto(url: string): Promise<void>;
  screenshot(): Promise<Buffer>;
  close(): Promise<void>;
}

/** Starts safaridriver on `port` and opens Mobile Safari on the Simulator `udid`. */
export async function openSimulatorSafari(udid: string, port = 4723): Promise<SafariSession> {
  const base = `http://127.0.0.1:${port}`;
  const wd = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await res.json()) as { value: T & { error?: string; message?: string } };
    if (!res.ok) throw new Error(`WebDriver ${method} ${path}: ${json.value.error} ${json.value.message}`);
    return json.value;
  };
  const driver: ChildProcess = spawn('safaridriver', ['-p', String(port)], { stdio: 'ignore' });
  try {
    await expect.poll(() => fetch(`${base}/status`).then((r) => r.ok, () => false), { timeout: 10_000 }).toBe(true);
    const { sessionId } = await wd<{ sessionId: string }>('POST', '/session', {
      capabilities: {
        alwaysMatch: {
          browserName: 'Safari',
          platformName: 'iOS',
          'safari:useSimulator': true,
          'safari:deviceUDID': udid,
          acceptInsecureCerts: true, // Vite's self-signed certificate
        },
      },
    });
    const s = `/session/${sessionId}`;
    await wd('POST', `${s}/timeouts`, { script: 60_000 });
    return {
      run: (script, args = []) => wd('POST', `${s}/execute/sync`, { script, args }),
      call: (method, path, body) => wd(method, `${s}${path}`, body),
      goto: async (url) => {
        await wd('POST', `${s}/url`, { url });
      },
      screenshot: async () => Buffer.from(await wd<string>('GET', `${s}/screenshot`), 'base64'),
      close: async () => {
        await wd('DELETE', s).catch(() => {});
        driver.kill();
      },
    };
  } catch (error) {
    driver.kill();
    throw error;
  }
}

/** WebDriver async script that replays one batch with `playInPage` (pass its source). */
export const playScript = (playInPageSource: string): string => `const done = arguments[arguments.length - 1];
  (${playInPageSource})(arguments[0]).then(() => done('ok'), (e) => done('error: ' + e));`;
