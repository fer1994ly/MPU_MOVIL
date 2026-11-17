import type { ClientTransport, TransportStatus, WireData } from '@mpu-movil/core';
import { EVENTS, parseEnvelope, toEnvelope } from './envelope';
import type { RealtimeChannelLike, RealtimeClientLike, RealtimeSubscribeStatus } from './realtime-like';

export interface SupabaseClientTransportOptions {
  /** A Supabase client (`createClient()` from `@supabase/supabase-js`). */
  client: RealtimeClientLike;
  /** Realtime channel (room) name shared with the server. */
  channel: string;
  /** This peer's id on the channel. Default: a random UUID. */
  clientId?: string;
}

/** Returns a random id, falling back when `crypto.randomUUID` is unavailable (e.g. insecure origins). */
export function randomId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Client transport over a Supabase Realtime broadcast channel.
 *
 * `connect()` subscribes to the channel and resolves once the first attempt settles (subscribed or
 * failed); it never rejects. supabase-js rejoins a failed channel by itself, so `error` may be
 * followed by `open` again. `send()` silently drops data while not open. Only `s2c` messages
 * addressed to this `clientId` are delivered.
 */
export class SupabaseClientTransport implements ClientTransport {
  readonly clientId: string;
  private readonly client: RealtimeClientLike;
  private readonly channelName: string;
  private readonly callbacks = new Set<(status: TransportStatus) => void>();
  private readonly messageCbs = new Set<(data: WireData) => void>();
  private channel: RealtimeChannelLike | undefined;
  private status: TransportStatus | undefined;
  private settleFirst: (() => void) | undefined;

  constructor(options: SupabaseClientTransportOptions) {
    this.client = options.client;
    this.channelName = options.channel;
    this.clientId = options.clientId ?? randomId();
  }

  connect(): Promise<void> {
    if (this.channel) return Promise.resolve(); // already connecting or connected
    const settled = new Promise<void>((resolve) => {
      this.settleFirst = resolve;
    });
    this.emit('connecting');
    const channel = this.client.channel(this.channelName, {
      config: { broadcast: { self: false }, presence: { key: this.clientId } },
    });
    this.channel = channel;
    channel.on('broadcast', { event: EVENTS.toClient }, (message) => {
      if (channel !== this.channel) return;
      const envelope = parseEnvelope(message.payload);
      if (!envelope || envelope.to !== this.clientId) return;
      for (const cb of [...this.messageCbs]) cb(envelope.data);
    });
    try {
      channel.subscribe((status) => {
        if (channel === this.channel) this.handleStatus(channel, status);
      });
    } catch {
      // supabase-js throws when this client already subscribed the same channel (another transport
      // owns it): leave that channel alone. Use one Supabase client per transport.
      this.channel = undefined;
      this.emit('error');
      this.settle();
    }
    return settled;
  }

  send(data: WireData): void {
    if (!this.channel || this.status !== 'open') return;
    this.broadcast(this.channel, EVENTS.toServer, toEnvelope(this.clientId, data));
  }

  close(): void {
    const channel = this.channel;
    this.channel = undefined;
    if (channel) {
      if (this.status === 'open') this.broadcast(channel, EVENTS.bye, { from: this.clientId });
      void channel.untrack().catch(() => undefined);
      void this.client.removeChannel(channel).catch(() => undefined);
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

  private handleStatus(channel: RealtimeChannelLike, status: RealtimeSubscribeStatus): void {
    if (status === 'SUBSCRIBED') {
      void channel.track({ clientId: this.clientId }).catch(() => undefined);
      this.emit('open');
    } else if (status === 'CLOSED') {
      // supabase-js does not rejoin a closed channel: release it so `connect()` can start over.
      this.channel = undefined;
      void this.client.removeChannel(channel).catch(() => undefined);
      this.emit('closed');
    } else {
      this.emit('error');
    }
    this.settle();
  }

  private broadcast(channel: RealtimeChannelLike, event: string, payload: unknown): void {
    try {
      void channel.send({ type: 'broadcast', event, payload }).catch(() => undefined);
    } catch {
      // best effort, like a socket that is going away
    }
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
