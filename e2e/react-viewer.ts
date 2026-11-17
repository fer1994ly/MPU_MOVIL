import type { Page } from '@playwright/test';
import { angleBetween, type Quaternion } from '@mpu-movil/core';

/** Port of the React demo's Vite dev server. */
export const DEMO_PORT = 5174;
/** Supabase channel shared with the pose server Playwright starts (see playwright.config.ts). */
export const E2E_ROOM = 'e2e';
export const supabaseReady = !!process.env.SUPABASE_URL && !!process.env.SUPABASE_ANON_KEY;

/** Reads every device card the React PC viewer renders: device id -> rendered quaternion. */
export async function renderedDevices(viewer: Page): Promise<Map<string, Quaternion>> {
  const cards = await viewer.locator('[data-testid="device"]').evaluateAll((els) =>
    els.map((el) => [(el as HTMLElement).dataset.deviceId!, (el as HTMLElement).dataset.quaternion!] as const),
  );
  return new Map(
    cards.map(([id, q]) => {
      const [x, y, z, w] = q.split(',').map(Number) as [number, number, number, number];
      return [id, { x, y, z, w }];
    }),
  );
}

export const errorDeg = (a: Quaternion, b: Quaternion): number =>
  Number(((angleBetween(a, b) * 180) / Math.PI).toFixed(2));
