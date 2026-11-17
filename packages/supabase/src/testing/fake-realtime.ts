import type {
  BroadcastMessageLike,
  PresenceLeaveLike,
  RealtimeChannelLike,
  RealtimeChannelOptionsLike,
  RealtimeClientLike,
  RealtimeSubscribeStatus,
} from '../realtime-like';

/** One broadcast recorded by the broker. */
export interface SentBroadcast {
  channel: string;
  event: string;
  payload: unknown;
}

type Listener =
  | { type: 'broadcast'; event: string; callback: (message: BroadcastMessageLike) => void }
  | { type: 'presence'; event: string; callback: (payload: PresenceLeaveLike) => void };

let presenceRefs = 0;

/**
 * Test double for one Realtime channel. Mirrors supabase-js: `subscribe()` reports its status
 * asynchronously (on a microtask), may be called only once, and `removeChannel()` reports `CLOSED`.
 */
export class FakeRealtimeChannel implements RealtimeChannelLike {
  joined = false;
  removed = false;
  private readonly listeners: Listener[] = [];
  private statusCallback: ((status: RealtimeSubscribeStatus, err?: Error) => void) | undefined;
  private subscribed = false;
  private presence: Record<string, any> | undefined;

  constructor(
    private readonly broker: FakeRealtime,
    readonly name: string,
    readonly options: RealtimeChannelOptionsLike | undefined,
  ) {}

  get presenceKey(): string {
    return this.options?.config.presence?.key ?? '';
  }

  /** Whether this channel currently tracks a presence state. */
  get tracked(): boolean {
    return this.presence !== undefined;
  }

  /** The tracked presence state (with its `presence_ref`), if any. */
  get presenceState(): Record<string, any> | undefined {
    return this.presence;
  }

  on(type: 'broadcast' | 'presence', filter: { event: string }, callback: (payload: any) => void): RealtimeChannelLike {
    this.listeners.push({ type, event: filter.event, callback } as Listener);
    return this;
  }

  subscribe(callback?: (status: RealtimeSubscribeStatus, err?: Error) => void): RealtimeChannelLike {
    if (this.subscribed) throw new Error('tried to subscribe multiple times');
    this.subscribed = true;
    this.statusCallback = callback;
    const status = this.broker.takeSubscribeOutcome();
    queueMicrotask(() => {
      if (!this.removed) this.setStatus(status);
    });
    return this;
  }

  async send(args: { type: 'broadcast'; event: string; payload: unknown }): Promise<unknown> {
    if (!this.joined) return 'error';
    this.broker.broadcast(this, args.event, args.payload);
    return 'ok';
  }

  async track(state: Record<string, any>): Promise<unknown> {
    if (!this.joined) return 'error';
    this.presence = { ...state, presence_ref: `ref-${++presenceRefs}` };
    return 'ok';
  }

  async untrack(): Promise<unknown> {
    this.leave();
    return 'ok';
  }

  /**
   * Test helper: forces a subscribe status, as the Realtime server or socket would.
   * `SUBSCRIBED` (re)joins the channel; any other status leaves it, dropping tracked presence.
   */
  setStatus(status: RealtimeSubscribeStatus): void {
    if (status === 'SUBSCRIBED') {
      this.joined = true;
    } else {
      this.leave();
      this.joined = false;
    }
    this.statusCallback?.(status, status === 'SUBSCRIBED' ? undefined : new Error(status));
  }

  /** Called by the broker. */
  deliver(type: 'broadcast' | 'presence', event: string, payload: unknown): void {
    for (const listener of [...this.listeners]) {
      if (listener.type === type && listener.event === event) (listener.callback as (p: unknown) => void)(payload);
    }
  }

  /** Called by the owning client. */
  remove(): void {
    if (this.removed) return;
    this.leave();
    this.joined = false;
    this.removed = true;
    this.statusCallback?.('CLOSED');
    this.broker.forget(this);
  }

  private leave(): void {
    const presence = this.presence;
    if (!presence) return;
    this.presence = undefined;
    this.broker.presenceLeave(this, presence);
  }
}

/** Test double for a Supabase client. Like supabase-js, `channel()` reuses a live channel of the same name. */
export class FakeRealtimeClient implements RealtimeClientLike {
  private readonly open = new Map<string, FakeRealtimeChannel>();

  constructor(private readonly broker: FakeRealtime) {}

  channel(name: string, opts?: RealtimeChannelOptionsLike): FakeRealtimeChannel {
    const existing = this.open.get(name);
    if (existing) return existing;
    const channel = this.broker.createChannel(name, opts);
    this.open.set(name, channel);
    return channel;
  }

  async removeChannel(channel: RealtimeChannelLike): Promise<unknown> {
    const fake = channel as FakeRealtimeChannel;
    if (this.open.get(fake.name) === fake) this.open.delete(fake.name);
    fake.remove();
    return 'ok';
  }

  /** Live channels of this client. */
  channels(): FakeRealtimeChannel[] {
    return [...this.open.values()];
  }

  /**
   * Test helper: simulates a lost network. Every channel errors (`CHANNEL_ERROR`) and its
   * presence leaves the room, but no `bye` is sent. `setStatus('SUBSCRIBED')` rejoins.
   */
  drop(): void {
    for (const channel of this.channels()) channel.setStatus('CHANNEL_ERROR');
  }
}

/**
 * In-memory Realtime broker shared by any number of fake clients. Broadcast delivery is
 * synchronous and payloads are JSON round-tripped like on the wire; `broadcast.self: false`
 * is honoured. Records every broadcast in `sent`.
 */
export class FakeRealtime {
  readonly sent: SentBroadcast[] = [];
  private readonly channels = new Set<FakeRealtimeChannel>();
  private readonly subscribeOutcomes: RealtimeSubscribeStatus[] = [];

  createClient(): FakeRealtimeClient {
    return new FakeRealtimeClient(this);
  }

  /** Test helper: the next `subscribe()` (on any client) reports `status` instead of `SUBSCRIBED`. */
  failNextSubscribe(status: Exclude<RealtimeSubscribeStatus, 'SUBSCRIBED'> = 'CHANNEL_ERROR'): void {
    this.subscribeOutcomes.push(status);
  }

  /** Live channels with this name, across all clients. */
  channelsNamed(name: string): FakeRealtimeChannel[] {
    return [...this.channels].filter((c) => c.name === name);
  }

  /** Recorded broadcasts for one event. */
  sentEvents(event: string): SentBroadcast[] {
    return this.sent.filter((s) => s.event === event);
  }

  /** Test helper: delivers a raw payload to every joined channel with this name, as if sent by an outsider. */
  inject(channel: string, event: string, payload: unknown): void {
    this.sent.push({ channel, event, payload });
    for (const target of this.channelsNamed(channel)) {
      if (target.joined) target.deliver('broadcast', event, { type: 'broadcast', event, payload });
    }
  }

  /** @internal */
  createChannel(name: string, opts: RealtimeChannelOptionsLike | undefined): FakeRealtimeChannel {
    const channel = new FakeRealtimeChannel(this, name, opts);
    this.channels.add(channel);
    return channel;
  }

  /** @internal */
  forget(channel: FakeRealtimeChannel): void {
    this.channels.delete(channel);
  }

  /** @internal */
  takeSubscribeOutcome(): RealtimeSubscribeStatus {
    return this.subscribeOutcomes.shift() ?? 'SUBSCRIBED';
  }

  /** @internal */
  broadcast(from: FakeRealtimeChannel, event: string, payload: unknown): void {
    const wire = payload === undefined ? undefined : JSON.parse(JSON.stringify(payload));
    this.sent.push({ channel: from.name, event, payload: wire });
    const self = from.options?.config.broadcast?.self ?? false;
    for (const target of this.channelsNamed(from.name)) {
      if (!target.joined || (target === from && !self)) continue;
      target.deliver('broadcast', event, { type: 'broadcast', event, payload: wire });
    }
  }

  /** @internal */
  presenceLeave(from: FakeRealtimeChannel, presence: Record<string, any>): void {
    const peers = this.channelsNamed(from.name);
    const currentPresences = peers
      .filter((c) => c !== from && c.presenceKey === from.presenceKey && c.presenceState)
      .map((c) => c.presenceState!);
    const leave: PresenceLeaveLike = { key: from.presenceKey, currentPresences, leftPresences: [presence] };
    for (const target of peers) {
      if (target !== from && target.joined) target.deliver('presence', 'leave', leave);
    }
  }
}
