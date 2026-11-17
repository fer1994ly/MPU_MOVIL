import type { ClientTransport, TransportStatus, WireData } from '@mpu-movil/core';

/** Minimal WebSocket surface used by the transport (the browser `WebSocket` satisfies it). */
export interface WebSocketLike {
  readyState: number;
  binaryType: string;
  send(data: string | ArrayBufferLike | ArrayBufferView): void;
  close(): void;
  onopen: ((event?: any) => void) | null;
  onclose: ((event?: any) => void) | null;
  onerror: ((event?: any) => void) | null;
  onmessage: ((event?: any) => void) | null;
}

export type WebSocketConstructor = new (url: string) => WebSocketLike;

export interface WebSocketClientTransportOptions {
  url: string;
  /** WebSocket constructor. Default `globalThis.WebSocket`. */
  webSocket?: WebSocketConstructor;
  /** Reconnect automatically after a dropped or failed connection. Default true. */
  reconnect?: boolean;
  /** First reconnect delay in ms. Default 500. */
  initialDelayMs?: number;
  /** Upper bound for the reconnect delay in ms. Default 10000. */
  maxDelayMs?: number;
  /** Delay multiplier per consecutive failure. Default 2. */
  backoffFactor?: number;
}

const OPEN = 1;

/**
 * Client transport over a WebSocket with automatic reconnection (exponential backoff).
 *
 * `connect()` starts connecting and resolves once the first attempt settles (opened or failed);
 * it never rejects, and retries continue in the background until `close()` is called.
 * `send()` silently drops data while the socket is not open.
 */
export class WebSocketClientTransport implements ClientTransport {
  private readonly url: string;
  private readonly WebSocketImpl: WebSocketConstructor | undefined;
  private readonly reconnect: boolean;
  private readonly initialDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly backoffFactor: number;
  private readonly callbacks = new Set<(status: TransportStatus) => void>();
  private readonly messageCbs = new Set<(data: WireData) => void>();

  private socket: WebSocketLike | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private attempt = 0;
  private closedByUser = true;
  private status: TransportStatus | undefined;
  private settleFirst: (() => void) | undefined;

  constructor(options: WebSocketClientTransportOptions) {
    this.url = options.url;
    this.WebSocketImpl = options.webSocket ?? (globalThis as { WebSocket?: WebSocketConstructor }).WebSocket;
    this.reconnect = options.reconnect ?? true;
    this.initialDelayMs = options.initialDelayMs ?? 500;
    this.maxDelayMs = options.maxDelayMs ?? 10_000;
    this.backoffFactor = options.backoffFactor ?? 2;
  }

  connect(): Promise<void> {
    if (!this.closedByUser) return Promise.resolve(); // already connecting or connected
    this.closedByUser = false;
    this.attempt = 0;
    const settled = new Promise<void>((resolve) => {
      this.settleFirst = resolve;
    });
    this.open();
    return settled;
  }

  send(data: WireData): void {
    if (this.socket && this.socket.readyState === OPEN) this.socket.send(data);
  }

  close(): void {
    this.closedByUser = true;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const socket = this.socket;
    this.socket = undefined;
    if (socket) {
      socket.onopen = socket.onclose = socket.onerror = socket.onmessage = null;
      try {
        socket.close();
      } catch {
        // already closed
      }
    }
    this.settle();
    this.emit('closed');
  }

  onStatus(callback: (status: TransportStatus) => void): () => void {
    this.callbacks.add(callback);
    return () => {
      this.callbacks.delete(callback);
    };
  }

  onMessage(callback: (data: WireData) => void): () => void {
    this.messageCbs.add(callback);
    return () => {
      this.messageCbs.delete(callback);
    };
  }

  private open(): void {
    this.timer = undefined;
    this.emit('connecting');
    let socket: WebSocketLike;
    try {
      if (!this.WebSocketImpl) throw new Error('WebSocket is not available in this environment');
      socket = new this.WebSocketImpl(this.url);
    } catch {
      this.emit('error');
      this.settle();
      this.scheduleReconnect();
      return;
    }
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onopen = () => {
      if (socket !== this.socket) return;
      this.attempt = 0;
      this.emit('open');
      this.settle();
    };
    socket.onmessage = (event?: { data?: unknown }) => {
      if (socket !== this.socket) return;
      const raw = event?.data;
      const data: WireData | undefined =
        typeof raw === 'string'
          ? raw
          : raw instanceof ArrayBuffer
            ? new Uint8Array(raw)
            : ArrayBuffer.isView(raw)
              ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
              : undefined;
      if (data === undefined) return;
      for (const cb of [...this.messageCbs]) cb(data);
    };
    socket.onerror = () => {
      if (socket !== this.socket) return;
      this.emit('error');
    };
    socket.onclose = () => {
      if (socket !== this.socket) return;
      this.socket = undefined;
      this.emit('closed');
      this.settle();
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || !this.reconnect || this.timer !== undefined) return;
    const delay = Math.min(this.maxDelayMs, this.initialDelayMs * this.backoffFactor ** this.attempt);
    this.attempt++;
    this.timer = setTimeout(() => this.open(), delay);
  }

  private settle(): void {
    const settle = this.settleFirst;
    this.settleFirst = undefined;
    settle?.();
  }

  private emit(status: TransportStatus): void {
    if (this.status === status) return;
    this.status = status;
    for (const cb of [...this.callbacks]) cb(status);
  }
}
