import type { ServerConnection, ServerTransport, WireData } from '@mpu-movil/core';
import { EVENTS, parseEnvelope, senderOf, toEnvelope } from './envelope';
import type { PresenceLeaveLike, RealtimeChannelLike, RealtimeClientLike } from './realtime-like';
import { randomId } from './supabase-client-transport';

export interface SupabaseServerTransportOptions {
  /** A Supabase client (`createClient()` from `@supabase/supabase-js`). Use a client of its own, not one shared with a client transport on the same channel. */
  client: RealtimeClientLike;
  /** Realtime channel (room) name shared with the clients. */
  channel: string;
}

class SupabaseConnection implements ServerConnection {
  readonly id: string;
  private readonly messageCbs = new Set<(data: WireData) => void>();
  private readonly closeCbs = new Set<() => void>();
  private closed = false;

  constructor(
    readonly peerId: string,
    private readonly toPeer: (peerId: string, data: WireData) => void,
  ) {
    this.id = `sb-${peerId}`;
  }

  send(data: WireData): void {
    if (!this.closed) this.toPeer(this.peerId, data);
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

/**
 * Server transport over a Supabase Realtime broadcast channel.
 *
 * Connections are virtual: one is created on the first `c2s` message from an unknown peer id
 * (`sb-<clientId>`), and closed when that peer says `bye` or its presence leaves the channel.
 * A later message from the same peer starts a new connection.
 */
export class SupabaseServerTransport implements ServerTransport {
  /** Rejects the `listen()` still waiting for SUBSCRIBED, so `close()` never leaves it hanging. */
  private rejectPending: ((error: Error) => void) | undefined;
  private readonly client: RealtimeClientLike;
  private readonly channelName: string;
  private readonly serverId = `server-${randomId()}`;
  private readonly connectionCbs = new Set<(c: ServerConnection) => void>();
  private readonly connections = new Map<string, SupabaseConnection>(); // peer id -> connection
  private channel: RealtimeChannelLike | undefined;
  private listening: Promise<void> | undefined;

  constructor(options: SupabaseServerTransportOptions) {
    this.client = options.client;
    this.channelName = options.channel;
  }

  listen(): Promise<void> {
    this.listening ??= this.subscribe();
    return this.listening;
  }

  async close(): Promise<void> {
    const pending = this.rejectPending;
    this.rejectPending = undefined;
    pending?.(new Error(`Supabase channel "${this.channelName}" was closed before it subscribed`));
    const channel = this.channel;
    this.channel = undefined;
    this.listening = undefined;
    this.closeAll();
    if (channel) await this.client.removeChannel(channel).catch(() => undefined);
  }

  onConnection(callback: (connection: ServerConnection) => void): () => void {
    this.connectionCbs.add(callback);
    return () => {
      this.connectionCbs.delete(callback);
    };
  }

  private subscribe(): Promise<void> {
    const channel = this.client.channel(this.channelName, {
      config: { broadcast: { self: false }, presence: { key: this.serverId } },
    });
    this.channel = channel;
    const live = () => channel === this.channel;
    channel.on('broadcast', { event: EVENTS.toServer }, (message) => {
      if (live()) this.handleData(message.payload);
    });
    channel.on('broadcast', { event: EVENTS.bye }, (message) => {
      const from = live() ? senderOf(message.payload) : undefined;
      if (from !== undefined) this.closePeer(from);
    });
    channel.on('presence', { event: 'leave' }, (leave) => {
      if (live()) this.handleLeave(leave);
    });
    return new Promise<void>((resolve, reject) => {
      let subscribed = false;
      this.rejectPending = reject;
      const fail = (error: Error) => {
        if (!live()) return;
        this.channel = undefined;
        this.listening = undefined;
        void this.client.removeChannel(channel).catch(() => undefined);
        reject(error);
      };
      try {
        channel.subscribe((status) => {
          if (!live()) return;
          if (status === 'SUBSCRIBED') {
            subscribed = true;
            this.rejectPending = undefined;
            resolve();
          } else if (!subscribed) {
            fail(new Error(`Supabase channel "${this.channelName}" failed to subscribe: ${status}`));
          } else if (status === 'CLOSED') {
            // supabase-js does not rejoin a closed channel: drop everything so `listen()` can start over.
            this.channel = undefined;
            this.listening = undefined;
            this.closeAll();
            void this.client.removeChannel(channel).catch(() => undefined);
          }
          // CHANNEL_ERROR / TIMED_OUT after subscribing: supabase-js rejoins; connections stay.
        });
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private handleData(payload: unknown): void {
    const envelope = parseEnvelope(payload);
    if (!envelope) return;
    let connection = this.connections.get(envelope.from);
    if (!connection) {
      connection = new SupabaseConnection(envelope.from, (to, data) => this.sendTo(to, data));
      this.connections.set(envelope.from, connection);
      for (const cb of [...this.connectionCbs]) cb(connection);
    }
    connection.deliver(envelope.data);
  }

  private handleLeave(leave: PresenceLeaveLike): void {
    // A peer with another presence still on the channel (e.g. a second tab with the same id) stays.
    const current = leave.currentPresences ?? [];
    const stillHere = new Set<string>(current.length > 0 ? [leave.key] : []);
    for (const p of current) if (typeof p.clientId === 'string') stillHere.add(p.clientId);
    const gone = new Set<string>([leave.key]);
    for (const p of leave.leftPresences ?? []) if (typeof p.clientId === 'string') gone.add(p.clientId);
    for (const peerId of gone) if (!stillHere.has(peerId)) this.closePeer(peerId);
  }

  private closePeer(peerId: string): void {
    const connection = this.connections.get(peerId);
    if (!connection) return;
    this.connections.delete(peerId);
    connection.shutdown();
  }

  private closeAll(): void {
    const all = [...this.connections.values()];
    this.connections.clear();
    for (const connection of all) connection.shutdown();
  }

  private sendTo(peerId: string, data: WireData): void {
    const channel = this.channel;
    if (!channel) return;
    try {
      void channel
        .send({ type: 'broadcast', event: EVENTS.toClient, payload: toEnvelope(this.serverId, data, peerId) })
        .catch(() => undefined);
    } catch {
      // best effort
    }
  }
}
