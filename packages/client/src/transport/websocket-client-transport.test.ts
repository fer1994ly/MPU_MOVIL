import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TransportStatus } from '@mpu-movil/core';
import { WebSocketClientTransport } from './websocket-client-transport';

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  binaryType = 'blob';
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((e?: unknown) => void) | null = null;
  onmessage: ((e: unknown) => void) | null = null;
  constructor(public readonly url: string) {
    FakeWebSocket.instances.push(this);
  }
  send(data: unknown) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  // test helpers
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
}

const last = () => FakeWebSocket.instances.at(-1)!;

describe('WebSocketClientTransport', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const make = (over: Record<string, unknown> = {}) => {
    const t = new WebSocketClientTransport({
      url: 'ws://host/pose',
      webSocket: FakeWebSocket as never,
      initialDelayMs: 100,
      maxDelayMs: 400,
      ...over,
    });
    const statuses: TransportStatus[] = [];
    t.onStatus((s) => statuses.push(s));
    return { t, statuses };
  };

  it('connects, sets binaryType and resolves connect() when open', async () => {
    const { t, statuses } = make();
    const p = t.connect();
    expect(last().url).toBe('ws://host/pose');
    expect(last().binaryType).toBe('arraybuffer');
    expect(statuses).toEqual(['connecting']);
    last().open();
    await p;
    expect(statuses).toEqual(['connecting', 'open']);
  });

  it('send() forwards when open and is a no-op otherwise', async () => {
    const { t } = make();
    const p = t.connect();
    t.send('early'); // still connecting
    last().open();
    await p;
    t.send('hello');
    t.send(new Uint8Array([1, 2]));
    expect(last().sent).toHaveLength(2);
    last().drop();
    t.send('late');
    expect(last().sent).toHaveLength(2);
  });

  it('reconnects with exponential backoff capped at maxDelayMs', async () => {
    const { t } = make();
    const p = t.connect();
    last().open();
    await p;
    last().drop(); // schedule in 100 ms
    expect(FakeWebSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(99);
    expect(FakeWebSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeWebSocket.instances).toHaveLength(2);

    last().drop(); // failed attempt without opening: 200 ms
    vi.advanceTimersByTime(199);
    expect(FakeWebSocket.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeWebSocket.instances).toHaveLength(3);

    last().drop(); // 400 ms
    vi.advanceTimersByTime(400);
    expect(FakeWebSocket.instances).toHaveLength(4);

    last().drop(); // capped at 400 ms, not 800
    vi.advanceTimersByTime(399);
    expect(FakeWebSocket.instances).toHaveLength(4);
    vi.advanceTimersByTime(1);
    expect(FakeWebSocket.instances).toHaveLength(5);
  });

  it('resets the backoff after a successful connection', async () => {
    const { t } = make();
    t.connect();
    last().drop();
    vi.advanceTimersByTime(100);
    last().drop();
    vi.advanceTimersByTime(200);
    last().open(); // success resets the delay
    last().drop();
    vi.advanceTimersByTime(99);
    const before = FakeWebSocket.instances.length;
    vi.advanceTimersByTime(1);
    expect(FakeWebSocket.instances.length).toBe(before + 1);
  });

  it('connect() settles even if the first attempt fails, and keeps retrying', async () => {
    const { t, statuses } = make();
    const p = t.connect();
    last().onerror?.();
    last().drop();
    await p;
    expect(statuses).toContain('error');
    expect(statuses).toContain('closed');
    vi.advanceTimersByTime(100);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('close() stops reconnecting and closes the socket', async () => {
    const { t, statuses } = make();
    const p = t.connect();
    last().open();
    await p;
    last().drop();
    t.close(); // cancels the pending reconnect
    vi.advanceTimersByTime(10_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(statuses.at(-1)).toBe('closed');
  });

  it('close() while open closes the socket and does not reconnect', async () => {
    const { t } = make();
    const p = t.connect();
    last().open();
    await p;
    t.close();
    expect(last().readyState).toBe(3);
    vi.advanceTimersByTime(10_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('can reconnect after close() when connect() is called again', async () => {
    const { t } = make();
    t.connect();
    t.close();
    t.connect();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('does not reconnect when reconnect is disabled', async () => {
    const { t } = make({ reconnect: false });
    t.connect();
    last().drop();
    vi.advanceTimersByTime(10_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('treats a throwing WebSocket constructor as a failed attempt and retries', async () => {
    let calls = 0;
    class Flaky extends FakeWebSocket {
      constructor(url: string) {
        super(url);
        if (calls++ === 0) throw new Error('blocked');
      }
    }
    const { t, statuses } = make({ webSocket: Flaky as never });
    await t.connect();
    expect(statuses).toContain('error');
    vi.advanceTimersByTime(100);
    expect(calls).toBe(2);
  });

  it('delivers incoming text as string and binary as Uint8Array, and stops after unsubscribe', async () => {
    const { t } = make();
    void t.connect();
    last().open();
    const got: unknown[] = [];
    const off = t.onMessage((d) => got.push(d));
    last().onmessage?.({ data: 'hello' });
    last().onmessage?.({ data: new Uint8Array([1, 2]).buffer });
    off();
    last().onmessage?.({ data: 'late' });
    expect(got).toEqual(['hello', new Uint8Array([1, 2])]);
  });

  it('copies typed-array views by offset, and ignores unsupported payloads and stale sockets', async () => {
    const { t } = make();
    void t.connect();
    const stale = last();
    stale.open();
    const got: unknown[] = [];
    t.onMessage((d) => got.push(d));
    const backing = new Uint8Array([0, 7, 8, 0]);
    stale.onmessage?.({ data: new Uint8Array(backing.buffer, 1, 2) });
    stale.onmessage?.({ data: { not: 'binary' } });
    stale.drop();
    vi.advanceTimersByTime(100);
    last().open();
    stale.onmessage?.({ data: 'stale' });
    expect(got).toEqual([new Uint8Array([7, 8])]);
  });
});
