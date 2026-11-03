import { PoseServer } from './app/pose-server';
import { WsServerTransport } from './adapters/ws-server-transport';

export interface PoseServerOptions {
  /** TCP port to listen on (0 = ephemeral; read it back with `server.port`). */
  port: number;
  host?: string;
  /** Only accept WebSocket upgrades on this path (default: any). */
  path?: string;
  /** Smoothing factor in [0, 1). Default 0 (off). */
  smoothing?: number;
}

/** A PoseServer wired to a WebSocket transport with automatic JSON/binary decoding. */
export interface WsPoseServer extends PoseServer {
  /** The bound port once `start()` has resolved. */
  readonly port: number | undefined;
}

/**
 * Creates a ready-to-use server: ws transport + 'auto' codec. Call `await server.start()`
 * after registering listeners.
 */
export function createPoseServer(options: PoseServerOptions): WsPoseServer {
  const transport = new WsServerTransport({
    port: options.port,
    ...(options.host === undefined ? {} : { host: options.host }),
    ...(options.path === undefined ? {} : { path: options.path }),
  });
  const server = new PoseServer({
    transport,
    codec: 'auto',
    ...(options.smoothing === undefined ? {} : { smoothing: options.smoothing }),
  }) as WsPoseServer;
  Object.defineProperty(server, 'port', { get: () => transport.port });
  return server;
}
