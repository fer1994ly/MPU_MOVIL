/**
 * Minimal structural view of the Supabase Realtime client used by the transports.
 * A `SupabaseClient` from `@supabase/supabase-js` satisfies it; this package never imports
 * supabase-js at runtime, so it stays a peer dependency.
 */

/** Statuses reported by `RealtimeChannel.subscribe()`. */
export type RealtimeSubscribeStatus = 'SUBSCRIBED' | 'TIMED_OUT' | 'CLOSED' | 'CHANNEL_ERROR';

export interface RealtimeChannelOptionsLike {
  config: {
    broadcast?: { self?: boolean };
    presence?: { key?: string };
  };
}

/** What a `broadcast` listener receives. The application data is in `payload`. */
export interface BroadcastMessageLike {
  payload?: unknown;
}

/** What a presence `leave` listener receives. */
export interface PresenceLeaveLike {
  key: string;
  currentPresences: Array<Record<string, any>>;
  leftPresences: Array<Record<string, any>>;
}

export interface RealtimeChannelLike {
  on(type: 'broadcast', filter: { event: string }, callback: (message: BroadcastMessageLike) => void): RealtimeChannelLike;
  on(type: 'presence', filter: { event: 'leave' }, callback: (payload: PresenceLeaveLike) => void): RealtimeChannelLike;
  subscribe(callback?: (status: RealtimeSubscribeStatus, err?: Error) => void): RealtimeChannelLike;
  send(args: { type: 'broadcast'; event: string; payload: unknown }): Promise<unknown>;
  track(state: Record<string, any>): Promise<unknown>;
  untrack(): Promise<unknown>;
}

export interface RealtimeClientLike {
  channel(name: string, opts?: RealtimeChannelOptionsLike): RealtimeChannelLike;
  removeChannel(channel: RealtimeChannelLike): Promise<unknown>;
}
