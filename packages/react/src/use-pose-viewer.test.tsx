import { afterEach, describe, expect, it, vi } from 'vitest';
import { StrictMode, type ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { VIEWER_PROTOCOL_VERSION, encodeViewerMessage, type ClientTransport } from '@mpu-movil/core';
import { PoseViewer, type ViewerPose } from '@mpu-movil/client';
import { FakeClientTransport } from '../../client/src/testing/fakes';
import { usePoseViewer } from './index';
import { removeAnimationFrames, stubAnimationFrames } from './test-helpers';

afterEach(() => {
  vi.unstubAllGlobals();
});

const poseMessage = (deviceId: string, seq = 0) =>
  encodeViewerMessage({
    v: VIEWER_PROTOCOL_VERSION,
    type: 'pose',
    deviceId,
    seq,
    t: 1000 + seq,
    q: [0, 0, 0, 1],
    euler: { yaw: seq, pitch: 0, roll: 0 },
  });

const disconnectMessage = (deviceId: string) =>
  encodeViewerMessage({ v: VIEWER_PROTOCOL_VERSION, type: 'disconnect', deviceId });

const subscribes = (transport: FakeClientTransport) =>
  transport.sent.filter((d) => typeof d === 'string' && d.includes('"subscribe"')).length;

/** A fake transport that counts live message listeners, i.e. subscriptions that would receive data. */
class CountingTransport extends FakeClientTransport {
  liveListeners = 0;
  override onMessage(callback: Parameters<ClientTransport['onMessage']>[0]): () => void {
    this.liveListeners++;
    const off = super.onMessage(callback);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.liveListeners--;
      off();
    };
  }
}

describe('usePoseViewer', () => {
  it('connects and subscribes on mount', async () => {
    removeAnimationFrames();
    const transport = new FakeClientTransport();
    const { result } = renderHook(() => usePoseViewer({ transport }));
    await act(async () => {});
    expect(transport.connectCalls).toBe(1);
    expect(subscribes(transport)).toBe(1);
    expect(result.current.status).toBe('open');
    expect(result.current.devices).toEqual([]);
    expect(result.current.error).toBeUndefined();
  });

  it('lists devices from received pose messages and removes them on disconnect', async () => {
    removeAnimationFrames();
    const transport = new FakeClientTransport();
    const { result } = renderHook(() => usePoseViewer({ transport }));
    await act(async () => {});
    act(() => {
      transport.receive(poseMessage('a', 1));
      transport.receive(poseMessage('b', 1));
      transport.receive(poseMessage('a', 2));
    });
    expect(result.current.devices.map((d) => [d.deviceId, d.seq])).toEqual([
      ['a', 2],
      ['b', 1],
    ]);
    act(() => transport.receive(disconnectMessage('a')));
    expect(result.current.devices.map((d) => d.deviceId)).toEqual(['b']);
  });

  it('forgets devices when the transport drops', async () => {
    removeAnimationFrames();
    const transport = new FakeClientTransport();
    const { result } = renderHook(() => usePoseViewer({ transport }));
    await act(async () => {});
    act(() => transport.receive(poseMessage('a')));
    act(() => transport.setStatus('closed'));
    expect(result.current.devices).toEqual([]);
    expect(result.current.status).toBe('closed');
  });

  it('reports malformed server data as error', async () => {
    removeAnimationFrames();
    const transport = new FakeClientTransport();
    const { result } = renderHook(() => usePoseViewer({ transport }));
    await act(async () => {});
    act(() => transport.receive('{"type":"pose"}'));
    expect(result.current.error).toBeInstanceOf(Error);
  });

  it('coalesces device updates to one state update per animation frame', async () => {
    const frames = stubAnimationFrames();
    const transport = new FakeClientTransport();
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return usePoseViewer({ transport });
    });
    await act(async () => {});
    const before = renders;
    act(() => {
      for (let i = 0; i < 5; i++) transport.receive(poseMessage('a', i));
      transport.receive(poseMessage('b', 0));
    });
    expect(frames.pending).toBe(1);
    expect(renders).toBe(before);
    expect(result.current.devices).toEqual([]);
    act(() => frames.flush());
    expect(renders).toBe(before + 1);
    expect(result.current.devices.map((d) => [d.deviceId, d.seq])).toEqual([
      ['a', 4],
      ['b', 0],
    ]);
  });

  it('calls onPose for every received pose', async () => {
    stubAnimationFrames();
    const transport = new FakeClientTransport();
    const seen: ViewerPose[] = [];
    renderHook(() => usePoseViewer({ transport }, { onPose: (p) => seen.push(p) }));
    await act(async () => {});
    act(() => {
      for (let i = 0; i < 3; i++) transport.receive(poseMessage('a', i));
    });
    expect(seen.map((p) => p.seq)).toEqual([0, 1, 2]);
  });

  it('does not reconnect on rerender with equal options, and recreates the viewer on url change', async () => {
    removeAnimationFrames();
    const created: string[] = [];
    class FakeWebSocket {
      static readonly OPEN = 1;
      readyState = 0;
      binaryType = 'blob';
      onopen: (() => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onmessage: ((e: { data: unknown }) => void) | null = null;
      constructor(readonly url: string) {
        created.push(url);
      }
      send(): void {}
      close(): void {
        this.readyState = 3;
      }
    }
    const webSocket = FakeWebSocket as never;
    const { rerender } = renderHook(({ url }) => usePoseViewer({ url, webSocket }), {
      initialProps: { url: 'ws://one' },
    });
    await act(async () => {});
    rerender({ url: 'ws://one' });
    await act(async () => {});
    expect(created).toEqual(['ws://one']);
    rerender({ url: 'ws://two' });
    await act(async () => {});
    expect(created).toEqual(['ws://one', 'ws://two']);
  });

  it('recreates the viewer when the transport identity changes', async () => {
    removeAnimationFrames();
    const a = new FakeClientTransport();
    const b = new FakeClientTransport();
    const { result, rerender } = renderHook(({ transport }) => usePoseViewer({ transport }), {
      initialProps: { transport: a },
    });
    await act(async () => {});
    act(() => a.receive(poseMessage('a')));
    rerender({ transport: b });
    await act(async () => {});
    expect(a.closeCalls).toBe(1);
    expect(b.connectCalls).toBe(1);
    expect(result.current.devices).toEqual([]);
  });

  it('leaves exactly one live subscription under StrictMode', async () => {
    removeAnimationFrames();
    const transport = new CountingTransport();
    const seen: ViewerPose[] = [];
    const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
    const { result, unmount } = renderHook(
      () => usePoseViewer({ transport }, { onPose: (p) => seen.push(p) }),
      { wrapper },
    );
    await act(async () => {});
    expect(transport.liveListeners).toBe(1);
    expect(transport.connectCalls - transport.closeCalls).toBe(1);
    act(() => transport.receive(poseMessage('a')));
    expect(seen).toHaveLength(1);
    expect(result.current.devices).toHaveLength(1);
    unmount();
    expect(transport.liveListeners).toBe(0);
    expect(transport.connectCalls).toBe(transport.closeCalls);
  });

  it('does not connect while enabled is false, and connects once enabled', async () => {
    removeAnimationFrames();
    const transport = new FakeClientTransport();
    const { result, rerender } = renderHook(({ enabled }) => usePoseViewer({ transport }, { enabled }), {
      initialProps: { enabled: false },
    });
    await act(async () => {});
    expect(transport.connectCalls).toBe(0);
    expect(result.current.status).toBe('idle');
    rerender({ enabled: true });
    await act(async () => {});
    expect(transport.connectCalls).toBe(1);
    rerender({ enabled: false });
    await act(async () => {});
    expect(transport.closeCalls).toBe(1);
  });

  it('accepts a factory, called once per mount', async () => {
    removeAnimationFrames();
    const transport = new FakeClientTransport();
    const factory = vi.fn(() => new PoseViewer({ transport }));
    const { rerender } = renderHook(() => usePoseViewer(() => factory()));
    await act(async () => {});
    rerender();
    await act(async () => {});
    expect(factory).toHaveBeenCalledTimes(1);
    expect(transport.connectCalls).toBe(1);
  });

  it('stops the viewer and closes the transport on unmount', async () => {
    removeAnimationFrames();
    const transport = new FakeClientTransport();
    const { unmount } = renderHook(() => usePoseViewer({ transport }));
    await act(async () => {});
    unmount();
    expect(transport.closeCalls).toBe(1);
  });

  it('sets error when it cannot create the viewer', async () => {
    const { result } = renderHook(() => usePoseViewer({}));
    await act(async () => {});
    expect(result.current.error).toBeInstanceOf(Error);
  });
});
