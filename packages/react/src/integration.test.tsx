import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { JsonCodec } from '@mpu-movil/core';
import { MadgwickFilter, PoseTracker } from '@mpu-movil/client';
import { InMemoryTransportHub, PoseServer } from '@mpu-movil/server';
import { FakeSensorProvider } from '../../client/src/testing/fakes';
import { usePoseTracker, usePoseViewer } from './index';
import { flatSample, removeAnimationFrames } from './test-helpers';

const DT_MS = 10;
const YAW_RATE_DEG = 90;
const YAW_RATE_RAD = (YAW_RATE_DEG * Math.PI) / 180;

let server: PoseServer | undefined;
afterEach(async () => {
  await server?.stop();
  server = undefined;
  vi.unstubAllGlobals();
});

describe('usePoseTracker + usePoseViewer over a real PoseServer (in memory)', () => {
  it("mirrors the tracker hook's motion in the viewer hook's devices", async () => {
    removeAnimationFrames();
    const hub = new InMemoryTransportHub();
    server = new PoseServer({ transport: hub.server, codec: 'auto' });
    await server.start();

    const provider = new FakeSensorProvider();
    const trackerTransport = hub.createClientTransport();
    const viewerTransport = hub.createClientTransport(); // created once: a stable identity
    let now = 0;
    const factory = () =>
      new PoseTracker({
        provider,
        filter: new MadgwickFilter(),
        codec: new JsonCodec(),
        transport: trackerTransport,
        deviceId: 'phone-1',
        sendRateHz: 1000,
        clock: () => (now += DT_MS), // deterministic: never throttles
      });

    const { result, unmount } = renderHook(() => ({
      tracker: usePoseTracker(factory),
      viewer: usePoseViewer({ transport: viewerTransport }),
    }));
    await act(async () => {});
    expect(result.current.viewer.status).toBe('open');

    await act(async () => {
      await result.current.tracker.start();
    });
    expect(result.current.tracker.status).toBe('open');

    act(() => {
      for (let i = 0; i < 20; i++) provider.push(flatSample(i, 0, DT_MS));
      for (let i = 20; i < 120; i++) provider.push(flatSample(i, YAW_RATE_RAD, DT_MS));
    });

    const local = result.current.tracker.pose!;
    const [remote] = result.current.viewer.devices;
    expect(result.current.viewer.devices).toHaveLength(1);
    expect(remote!.deviceId).toBe('phone-1');
    expect(remote!.t).toBe(local.t);
    expect(remote!.orientation.x).toBeCloseTo(local.orientation.x, 5);
    expect(remote!.orientation.y).toBeCloseTo(local.orientation.y, 5);
    expect(remote!.orientation.z).toBeCloseTo(local.orientation.z, 5);
    expect(remote!.orientation.w).toBeCloseTo(local.orientation.w, 5);
    expect(remote!.euler.yaw).toBeGreaterThan(80); // ~90 deg after one second of rotation
    expect(Math.abs(remote!.euler.pitch)).toBeLessThan(1);

    // Stopping the tracker drops the device from the viewer.
    await act(async () => {
      await result.current.tracker.stop();
    });
    expect(result.current.viewer.devices).toEqual([]);
    unmount();
  });
});
