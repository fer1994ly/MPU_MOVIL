import { createServer } from 'node:http';
import { createClient } from '@supabase/supabase-js';
import { PoseServer } from '@mpu-movil/server';
import { SupabaseServerTransport } from '@mpu-movil/supabase';

// Runs the transport-agnostic PoseServer on a Supabase Realtime channel instead of a WebSocket port.
// Phones and viewers join the same channel (the room) through @mpu-movil/supabase client transports.
const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const room = process.env.ROOM ?? 'demo';
if (!url || !anonKey) {
  console.error('Set SUPABASE_URL and SUPABASE_ANON_KEY (for local Supabase: eval "$(node scripts/supabase-local-env.mjs)")');
  process.exit(1);
}

const client = createClient(url, anonKey, { auth: { persistSession: false } });
const server = new PoseServer({
  transport: new SupabaseServerTransport({ client, channel: room }),
  codec: 'auto',
  smoothing: 0.2,
});

server.on('connect', (deviceId) => console.log(`[connect] ${deviceId}`));
server.on('subscribe', (id) => console.log(`[viewer] ${id}`));
server.on('disconnect', (deviceId) => console.log(`[disconnect] ${deviceId}`));
server.on('error', (error, id) => console.error(`[error] ${id}:`, error));

await server.start();
console.log(`Pose server listening on Supabase Realtime channel "${room}" at ${url}`);

// Readiness probe (used by Playwright): answers once the channel is subscribed.
const healthPort = Number(process.env.HEALTH_PORT ?? 8090);
createServer((_req, res) => res.end('ok')).listen(healthPort, '127.0.0.1');
