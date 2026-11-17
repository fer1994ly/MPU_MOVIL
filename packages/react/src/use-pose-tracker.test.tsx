import { afterEach, describe, expect, it, vi } from 'vitest';
import { StrictMode, type ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { PermissionDeniedError, PoseTracker, type PoseUpdate } from '@mpu-movil/client';
import { FakeClientTransport, FakeSensorProvider } from '../../client/src/testing/fakes';
import { usePoseTracker, type UsePoseTrackerSource } from './index';
import { flatSample, removeAnimationFrames, stubAnimationFrames } from './test-helpers';

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup(extra: Partial<Exclude<UsePoseTrackerSource, () => PoseTracker>> = {}) {
  const provider = new FakeSensorProvider();
  const transport = new FakeClientTransport();
  const options = { provider, transport, smoothing: false as const, deviceId: 'phone-1', ...extra };
  return { provider, transport, options };
}

describe('usePoseTracker', () => {
  it('starts idle and does not create a tracker before start()', () => {
    const { transport, options } = setup();
    const { result } = renderHook(() => usePoseTracker(options));
    expect(result.current.status).toBe('idle');
    expect(result.current.running).toBe(false);
    expect(result.current.pose).toBeUndefined();
    expect(result.current.error).toBeUndefined();
    expect(transport.connectCalls).toBe(0);
  });

  it('start() from an act() connects, starts sensors and reports status transitions', async () => {
    const { provider, transport, options } = setup();
    const { result } = renderHook(() => usePoseTracker(options));
    let started: boolean | undefined;
    await act(async () => {
      started = await result.current.start();
    });
    expect(started).toBe(true);
    expect(result.current.running).toBe(true);
    expect(result.current.status).toBe('open');
    expect(provider.started).toBe(true);
    expect(transport.connectCalls).toBe(1);

    act(() => transport.setStatus('error'));
    expect(result.current.status).toBe('error');

    await act(async () => {
      await result.current.stop();
    });
    expect(result.current.running).toBe(false);
    expect(result.current.status).toBe('closed');
    expect(provider.started).toBe(false);
  });

  it('sets error and running=false on permission denied, and resolves false instead of throwing', async () => {
    const { provider, transport, options } = setup();
    provider.permission = false;
    const { result } = renderHook(() => usePoseTracker(options));
    let started: boolean | undefined;
    await act(async () => {
      started = await result.current.start();
    });
    expect(started).toBe(false);
    expect(result.current.error).toBeInstanceOf(PermissionDeniedError);
    expect(result.current.running).toBe(false);
    expect(transport.connectCalls).toBe(0);

    // A retry after the user grants permission clears the error.
    provider.permission = true;
    await act(async () => {
      started = await result.current.start();
    });
    expect(started).toBe(true);
    expect(result.current.error).toBeUndefined();
    expect(result.current.running).toBe(true);
  });

  it('returns stable start, stop and calibrate callbacks across renders', () => {
    const { options } = setup();
    const { result, rerender } = renderHook(() => usePoseTracker(options));
    const first = result.current;
    rerender();
    expect(result.current.start).toBe(first.start);
    expect(result.current.stop).toBe(first.stop);
    expect(result.current.calibrate).toBe(first.calibrate);
  });

  it('coalesces pose updates to one state update per animation frame', async () => {
    const frames = stubAnimationFrames();
    const { provider, options } = setup();
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return usePoseTracker(options);
    });
    await act(async () => {
      await result.current.start();
    });
    const before = renders;
    act(() => {
      for (let i = 0; i < 5; i++) provider.push(flatSample(i));
    });
    expect(frames.pending).toBe(1);
    expect(result.current.pose).toBeUndefined();
    expect(renders).toBe(before);

    act(() => frames.flush());
    expect(result.current.pose?.t).toBe(flatSample(4).t);
    expect(renders).toBe(before + 1);
  });

  it('applies pose updates immediately when requestAnimationFrame is unavailable', async () => {
    removeAnimationFrames();
    const { provider, options } = setup();
    const { result } = renderHook(() => usePoseTracker(options));
    await act(async () => {
      await result.current.start();
    });
    act(() => provider.push(flatSample(0)));
    expect(result.current.pose?.t).toBe(flatSample(0).t);
  });

  it('calls onPose for every sample, bypassing the frame coalescing', async () => {
    stubAnimationFrames();
    const { provider, options } = setup();
    const seen: PoseUpdate[] = [];
    const { result } = renderHook(() => usePoseTracker(options, { onPose: (u) => seen.push(u) }));
    await act(async () => {
      await result.current.start();
    });
    act(() => {
      for (let i = 0; i < 5; i++) provider.push(flatSample(i));
    });
    expect(seen.map((u) => u.t)).toEqual([0, 1, 2, 3, 4].map((i) => flatSample(i).t));
  });

  it('uses the latest onPose callback without restarting', async () => {
    const { provider, transport, options } = setup();
    const a: number[] = [];
    const b: number[] = [];
    const { result, rerender } = renderHook(({ cb }) => usePoseTracker(options, { onPose: cb }), {
      initialProps: { cb: (u: PoseUpdate) => void a.push(u.t) },
    });
    await act(async () => {
      await result.current.start();
    });
    rerender({ cb: (u: PoseUpdate) => void b.push(u.t) });
    act(() => provider.push(flatSample(0)));
    expect(a).toEqual([]);
    expect(b).toEqual([flatSample(0).t]);
    expect(transport.connectCalls).toBe(1);
  });

  it('calibrate() returns false before any sample and true after one', async () => {
    removeAnimationFrames();
    const { provider, options } = setup();
    const { result } = renderHook(() => usePoseTracker(options));
    expect(result.current.calibrate()).toBe(false);
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.calibrate()).toBe(false);
    act(() => provider.push(flatSample(0)));
    expect(result.current.calibrate()).toBe(true);
    // After calibrating, the same orientation is reported as identity.
    act(() => provider.push(flatSample(1)));
    expect(result.current.pose?.orientation.w).toBeCloseTo(1, 5);
  });

  it('start() again restarts the tracker with the options of the latest render', async () => {
    const first = setup();
    const second = setup({ deviceId: 'phone-2' });
    const { result, rerender } = renderHook(({ opts }) => usePoseTracker(opts), {
      initialProps: { opts: first.options },
    });
    await act(async () => {
      await result.current.start();
    });
    rerender({ opts: second.options });
    expect(second.transport.connectCalls).toBe(0); // options alone never restart
    await act(async () => {
      await result.current.start();
    });
    expect(first.transport.closeCalls).toBe(1);
    expect(first.provider.started).toBe(false);
    expect(second.transport.connectCalls).toBe(1);
    expect(result.current.running).toBe(true);
    expect(result.current.status).toBe('open');
  });

  it('accepts a factory for full control', async () => {
    const { provider, transport } = setup();
    const factory = vi.fn(
      () =>
        new PoseTracker({
          provider,
          transport,
          deviceId: 'custom',
          filter: { update: () => ({ x: 0, y: 0, z: 0, w: 1 }), reset: () => {} },
          codec: { encode: () => 'x', decode: () => ({}) as never },
        }),
    );
    const { result } = renderHook(() => usePoseTracker(factory));
    await act(async () => {
      await result.current.start();
    });
    expect(factory).toHaveBeenCalledTimes(1);
    expect(transport.connectCalls).toBe(1);
    expect(provider.started).toBe(true);
  });

  it('stops the tracker and closes the transport on unmount', async () => {
    const { provider, transport, options } = setup();
    const { result, unmount } = renderHook(() => usePoseTracker(options));
    await act(async () => {
      await result.current.start();
    });
    unmount();
    expect(provider.started).toBe(false);
    expect(transport.closeCalls).toBe(1);
  });

  it('works under StrictMode: nothing connects until start(), and one tracker runs after it', async () => {
    const { transport, options } = setup();
    const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
    const { result, unmount } = renderHook(() => usePoseTracker(options), { wrapper });
    expect(transport.connectCalls).toBe(0);
    await act(async () => {
      await result.current.start();
    });
    expect(transport.connectCalls).toBe(1);
    expect(result.current.running).toBe(true);
    unmount();
    expect(transport.closeCalls).toBe(1);
  });

  it('reports closed, not the old status, when a restart fails', async () => {
    const { provider, options } = setup();
    const { result } = renderHook(() => usePoseTracker(options));
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.status).toBe('open');
    provider.permission = false;
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.running).toBe(false);
    expect(result.current.status).toBe('closed');
    expect(result.current.error).toBeInstanceOf(PermissionDeniedError);
  });

  it('surfaces a rejected tracker stop() as error instead of an unhandled rejection', async () => {
    const failing = new Error('close failed');
    const tracker = { on: () => () => {}, start: async () => {}, stop: async () => Promise.reject(failing), calibrate: () => false };
    const { result } = renderHook(() => usePoseTracker(() => tracker as unknown as PoseTracker));
    await act(async () => {
      await result.current.start();
    });
    await act(async () => {
      await result.current.start(); // restart tears the first tracker down
    });
    expect(result.current.error).toBe(failing);
    await act(async () => {
      await result.current.stop();
    });
    expect(result.current.error).toBe(failing);
  });
});
