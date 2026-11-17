import type {
  ClientTransport,
  ServerConnection,
  ServerTransport,
  TransportStatus,
  WireData,
} from '@mpu-movil/core';

class MemoryConnection implements ServerConnection {
  private readonly messageCbs = new Set<(data: WireData) => void>();
  private readonly closeCbs = new Set<() => void>();
  private closed = false;

  constructor(
    readonly id: string,
    private readonly toClient: (data: WireData) => void,
  ) {}

  send(data: WireData): void {
    if (!this.closed) this.toClient(data);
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

  deliver(data: WireData): void {
    if (this.closed) return;
    for (const cb of [...this.messageCbs]) cb(data);
  }

  shutdown(): void {
    if (this.closed) return;
    this.closed = true;
    for (const cb of [...this.closeCbs]) cb();
  }
}

class MemoryServerTransport implements ServerTransport {
  listening = false;
  private readonly connectionCbs = new Set<(c: ServerConnection) => void>();
  private readonly clients = new Set<MemoryClientTransport>();

  async listen(): Promise<void> {
    this.listening = true;
  }

  async close(): Promise<void> {
    this.listening = false;
    for (const client of [...this.clients]) client.dropFromServer();
    this.clients.clear();
  }

  onConnection(callback: (connection: ServerConnection) => void): () => void {
    this.connectionCbs.add(callback);
    return () => {
      this.connectionCbs.delete(callback);
    };
  }

  accept(client: MemoryClientTransport, connection: MemoryConnection): void {
    this.clients.add(client);
    for (const cb of [...this.connectionCbs]) cb(connection);
  }

  forget(client: MemoryClientTransport): void {
    this.clients.delete(client);
  }
}

class MemoryClientTransport implements ClientTransport {
  private readonly callbacks = new Set<(status: TransportStatus) => void>();
  private readonly messageCbs = new Set<(data: WireData) => void>();
  private connection: MemoryConnection | undefined;

  constructor(
    private readonly server: MemoryServerTransport,
    private readonly nextId: () => string,
  ) {}

  async connect(): Promise<void> {
    if (this.connection) return;
    this.emit('connecting');
    if (!this.server.listening) {
      this.emit('error');
      throw new Error('In-memory server is not listening');
    }
    const connection = new MemoryConnection(this.nextId(), (data) => {
      for (const cb of [...this.messageCbs]) cb(data);
    });
    this.connection = connection;
    this.server.accept(this, connection); // before 'open', so data sent from an open listener arrives
    this.emit('open');
  }

  send(data: WireData): void {
    this.connection?.deliver(data);
  }

  close(): void {
    const connection = this.connection;
    if (!connection) return;
    this.connection = undefined;
    this.server.forget(this);
    this.emit('closed');
    connection.shutdown();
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

  /** Called when the server shuts down. */
  dropFromServer(): void {
    this.close();
  }

  private emit(status: TransportStatus): void {
    for (const cb of [...this.callbacks]) cb(status);
  }
}

/**
 * Links any number of ClientTransports to one ServerTransport entirely in memory.
 * Delivery is synchronous and deterministic: ideal for tests and simulations.
 */
export class InMemoryTransportHub {
  private readonly serverTransport = new MemoryServerTransport();
  private counter = 0;

  /** The server side. Pass it to `PoseServer` as its transport. */
  get server(): ServerTransport {
    return this.serverTransport;
  }

  /** Creates a client transport connected to this hub's server on `connect()`. */
  createClientTransport(): ClientTransport {
    return new MemoryClientTransport(this.serverTransport, () => `mem-${++this.counter}`);
  }
}
