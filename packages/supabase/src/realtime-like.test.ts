import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import type { RealtimeClientLike } from './realtime-like';

// Compile-time proof (checked by `tsc`): the real client satisfies the structural interface.
type Assignable<A, B> = A extends B ? true : false;
const supabaseClientIsRealtimeClientLike: Assignable<SupabaseClient, RealtimeClientLike> = true;

describe('RealtimeClientLike', () => {
  it('accepts a real SupabaseClient from createClient()', () => {
    const client: RealtimeClientLike = createClient('http://127.0.0.1:54321', 'anon-key');
    expect(supabaseClientIsRealtimeClientLike).toBe(true);
    expect(typeof client.channel).toBe('function');
    expect(typeof client.removeChannel).toBe('function');
  });
});
