import { networkInterfaces } from 'node:os';
import WebSocket from 'ws';
import {
  VIEWER_PROTOCOL_VERSION,
  angleBetween,
  decodeViewerMessage,
  encodeViewerMessage,
  type Quaternion,
} from '@mpu-movil/core';
import {
  hold,
  simulateDeviceMotion,
  turn,
  type MotionConvention,
  type MotionSegment,
  type SimulatedMotionEvent,
} from '../packages/client/src/testing/device-motion-sim';

/** Shared E2E scenario: the scripted phone movement, its ground truth, and the viewer-side check. */

// The demo treats localhost as the PC viewer, so the phone page must use a LAN address.
export const lanIp = Object.values(networkInterfaces())
  .flat()
  .find((n) => n && n.family === 'IPv4' && !n.internal)?.address;

export const STEPS: { name: string; move: MotionSegment }[] = [
  { name: 'tilt top edge up 60°', move: turn('x', 60, 1000) },
  { name: 'roll left 45°', move: turn('y', -45, 800) },
  { name: 'turn left 90°', move: turn('z', 90, 1200) },
  { name: 'tilt back 30°', move: turn('x', -30, 600) },
];
export const TOLERANCE_DEG = 4;
const LEAD_IN = hold(800);
const SETTLE = hold(1000);
const frames = (seg: MotionSegment) => Math.round(seg.durationMs / (1000 / 60));

/** Events for the whole script, plus the event slices to play and the truth at the end of each. */
export function buildScenario(convention: MotionConvention) {
  const { events, truth } = simulateDeviceMotion([LEAD_IN, ...STEPS.flatMap((s) => [s.move, SETTLE])], convention);
  const slices: { name: string; events: SimulatedMotionEvent[]; truth: Quaternion }[] = [];
  let at = frames(LEAD_IN);
  slices.push({ name: 'lead-in (flat, still)', events: events.slice(0, at), truth: truth[at - 1]! });
  for (const step of STEPS) {
    const end = at + frames(step.move) + frames(SETTLE);
    slices.push({ name: step.name, events: events.slice(at, end), truth: truth[end - 1]! });
    at = end;
  }
  return slices;
}

const waitFor = async (cond: () => boolean, ms: number, what: string): Promise<void> => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};

/**
 * Listens on the demo's viewer relay, like the PC page does. The relay broadcasts every connected
 * phone, so poses are kept per device: devices already streaming before `bindNewDevice()` (a real
 * phone on the LAN, say) are ignored, and the page under test is the first new device after Start.
 */
export async function connectViewer(url = 'ws://localhost:8080/pose') {
  const ws = new WebSocket(url);
  const latest = new Map<string, { q: Quaternion; n: number }>();
  let count = 0;
  ws.on('message', (data) => {
    const msg = decodeViewerMessage(String(data));
    if (msg.type !== 'pose') return;
    const [x, y, z, w] = msg.q;
    latest.set(msg.deviceId, { q: { x, y, z, w }, n: ++count });
  });
  await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
  ws.send(encodeViewerMessage({ v: VIEWER_PROTOCOL_VERSION, type: 'subscribe' }));
  const before = new Set<string>();
  let device: string | undefined;
  let mark = 0;

  return {
    /** Call before tapping Start: listens for `ms`, then remembers every device already streaming. */
    async snapshotOthers(ms = 1_000): Promise<void> {
      await new Promise((r) => setTimeout(r, ms));
      for (const id of latest.keys()) before.add(id);
    },
    /** After Start, waits for the first pose from a device that was not streaming before. */
    async bindNewDevice(ms = 15_000): Promise<string> {
      await waitFor(() => [...latest.keys()].some((id) => !before.has(id)), ms, 'the page under test to stream');
      device = [...latest.keys()].find((id) => !before.has(id))!;
      return device;
    },
    /** Call before playing a slice, so the check only accepts poses sent after it. */
    markFresh(): void {
      mark = count;
    },
    /** Angle (deg) between the device's newest pose since `markFresh()` and `truth`. */
    async errorDegTo(truth: Quaternion, ms = 3_000): Promise<number> {
      if (!device) throw new Error('call bindNewDevice() first');
      await waitFor(() => (latest.get(device!)?.n ?? 0) > mark, ms, 'a fresh pose from the page under test');
      return Number(((angleBetween(latest.get(device)!.q, truth) * 180) / Math.PI).toFixed(2));
    },
    close: () => ws.close(),
  };
}

/**
 * Runs in the page: replays `batch` in real time as `devicemotion` events, with the simulated
 * timestamps rebased onto the page clock. Self-contained so it can be sent to any browser driver.
 */
export async function playInPage(batch: SimulatedMotionEvent[]): Promise<void> {
  const w = window as unknown as { __t0?: number; __base?: number };
  w.__t0 ??= performance.now();
  w.__base ??= batch[0]!.timeStamp;
  for (const e of batch) {
    const wait = w.__t0 + (e.timeStamp - w.__base) - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const ev = new Event('devicemotion');
    for (const [k, v] of Object.entries(e)) Object.defineProperty(ev, k, { value: v });
    window.dispatchEvent(ev);
  }
}
