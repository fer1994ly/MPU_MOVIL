import { createClient } from '@supabase/supabase-js';
import type { ConnectionOptions } from '@mpu-movil/react';
import { SupabaseClientTransport } from '@mpu-movil/supabase';
import { wsUrl, type DemoConfig } from './config';

declare const __SUPABASE_ANON_KEY__: string;

/**
 * How this page reaches the pose server.
 * - `ws`: same-origin WebSocket; Vite proxies `/pose` to the Node server (`examples/node-server`).
 * - `supabase`: a Realtime channel named after the room; Vite proxies `/supabase` to the Supabase API,
 *   so a phone on the LAN reaches it over the page's own HTTPS origin. `examples/supabase-server`
 *   runs the PoseServer on the same channel.
 * Build it once per page (it owns a socket); the hooks reconnect when its identity changes.
 */
export function createConnection(config: DemoConfig, loc: URL): ConnectionOptions {
  if (config.backend === 'ws') return { url: wsUrl(loc) };
  const anonKey = typeof __SUPABASE_ANON_KEY__ === 'string' ? __SUPABASE_ANON_KEY__ : '';
  if (!anonKey) throw new Error('Supabase backend needs SUPABASE_ANON_KEY when starting the dev server');
  const client = createClient(`${loc.origin}/supabase`, anonKey, { auth: { persistSession: false } });
  return { transport: new SupabaseClientTransport({ client, channel: config.room }) };
}
