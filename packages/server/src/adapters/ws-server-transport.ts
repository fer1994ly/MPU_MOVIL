import type { Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import type { ServerConnection, ServerTransport, WireData } from '@mpu-movil/core';

export type WsServerTransportOptions = (
  | { /** Port to listen on; 0 picks an ephemeral port (see `port`). */ port: number; host?: string }
  | { /** Existing HTTP(S) server to attach to. */ server: HttpServer }
) & {
  /** Only accept upgrades on this path (default: any path). */
  path?: string;
};

const toBytes = (raw: RawData): Uint8Array => {
  if (Array.isArray(raw)) return new Uint8Array(Buffer.concat(raw));
  return new Uint8Array(raw as Buffer | ArrayBuffer); // copies: pooled Buffers must not leak
};

class WsConnection implements ServerConnection {
  private readonly messageCbs = new Set<(data: WireData) => void>();
  private readonly closeCbs = new Set<() => void>();

  constructor(
    readonly id: string,
    private readonly socket: WebSocket,
  ) {
    socket.on('message', (raw, isBinary) => {
      const data: WireData = isBinary ? toBytes(raw) : Buffer.isBuffer(raw) ? raw.toString('utf8') : new TextDecoder().decode(toBytes(raw));
      for (const cb of [...this.messageCbs]) cb(data);
    });
    // Errors are always followed by 'close'; handling them prevents an unhandled 'error' crash.
    socket.on('error', () => {});
    socket.on('close', () => {
      for (const cb of [...this.closeCbs]) cb();
    });
  }

  send(data: WireData): void {
    if (this.socket.readyState !== this.socket.OPEN) return;
    this.socket.send(data, { binary: typeof data !== 'string' });
  }

  onMessage(callback: (data: WireData) => void): () => void {
    this.messageCbs.add(callback);
    return () => {
      this.messageCbs.delete(callback);
    };
  }

  onClose(callback: () => void): () => void {
    this.closeCbs.add(callback);
    return () => {
      this.closeCbs.delete(callback);
    };
  }
}

/** ServerTransport backed by the `ws` package. */
export class WsServerTransport implements ServerTransport {
  private wss: WebSocketServer | undefined;
  private readonly callbacks = new Set<(connection: ServerConnection) => void>();
  private counter = 0;

  constructor(private readonly options: WsServerTransportOptions) {}

  /** The bound TCP port once listening (undefined when attached to an external server). */
  get port(): number | undefined {
    const address = this.wss?.address();
    return address && typeof address === 'object' ? (address as AddressInfo).port : undefined;
  }

  listen(): Promise<void> {
    if (this.wss) return Promise.resolve();
    const o = this.options;
    return new Promise<void>((resolve, reject) => {
      const base = o.path === undefined ? {} : { path: o.path };
      const wss =
        'server' in o
          ? new WebSocketServer({ ...base, server: o.server })
          : new WebSocketServer({ ...base, port: o.port, ...(o.host === undefined ? {} : { host: o.host }) });
      this.wss = wss;
      wss.on('connection', (socket) => {
        const connection = new WsConnection(`ws-${++this.counter}`, socket);
        for (const cb of [...this.callbacks]) cb(connection);
      });
      const onError = (error: Error) => {
        this.wss = undefined;
        reject(error);
      };
      wss.once('error', onError);
      const ready = () => {
        wss.off('error', onError);
        wss.on('error', () => {});
        resolve();
      };
      if ('server' in o) queueMicrotask(ready);
      else wss.once('listening', ready);
    });
  }

  close(): Promise<void> {
    const wss = this.wss;
    this.wss = undefined;
    if (!wss) return Promise.resolve();
    for (const client of wss.clients) client.terminate();
    return new Promise<void>((resolve) => wss.close(() => resolve()));
  }

  onConnection(callback: (connection: ServerConnection) => void): () => void {
    this.callbacks.add(callback);
    return () => {
      this.callbacks.delete(callback);
    };
  }
}
