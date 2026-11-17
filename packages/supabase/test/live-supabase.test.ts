/**
 * Contract test against a real Supabase Realtime server (e.g. `supabase start`).
 * Skipped unless SUPABASE_URL and SUPABASE_ANON_KEY are set:
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=... npx vitest run packages/supabase/test
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerConnection, TransportStatus, WireData } from '@mpu-movil/core';
import { SupabaseClientTransport, SupabaseServerTransport } from '@mpu-movil/supabase';

const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const TIMEOUT = 30_000;

async function until(cond: () => boolean, what: string, ms = 15_000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

const clients: SupabaseClient[] = [];
const cleanups: Array<() => Promise<unknown> | unknown> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  for (const client of clients.splice(0)) await client.removeAllChannels();
});

function newClient(): SupabaseClient {
  const client = createClient(url!, anonKey!, { auth: { persistSession: false, autoRefreshToken: false } });
  clients.push(client);
  return client;
}

describe.skipIf(!url || !anonKey)('Supabase Realtime transports (live)', () => {
  it(
    'carries text and binary both ways and reports close() as a connection close',
    async () => {
      const channel = `mpu-live-${Math.random().toString(36).slice(2)}`;
      const server = new SupabaseServerTransport({ client: newClient(), channel });
      const connections: ServerConnection[] = [];
      const atServer: WireData[] = [];
      let closed = false;
      server.onConnection((c) => {
        connections.push(c);
        c.onMessage((d) => atServer.push(d));
        c.onClose(() => (closed = true));
      });
      await server.listen();
      cleanups.push(() => server.close());

      const client = new SupabaseClientTransport({ client: newClient(), channel, clientId: 'live-phone' });
      const statuses: TransportStatus[] = [];
      const atClient: WireData[] = [];
      client.onStatus((s) => statuses.push(s));
      client.onMessage((d) => atClient.push(d));
      await client.connect();
      cleanups.push(() => client.close());
      expect(statuses).toEqual(['connecting', 'open']);

      client.send('hello server');
      client.send(new Uint8Array([0, 1, 127, 128, 255]));
      await until(() => atServer.length === 2, 'client -> server messages');
      expect(connections.map((c) => c.id)).toEqual(['sb-live-phone']);
      expect(atServer).toEqual(['hello server', new Uint8Array([0, 1, 127, 128, 255])]);

      connections[0]!.send('hello client');
      connections[0]!.send(new Uint8Array([9, 8, 7]));
      await until(() => atClient.length === 2, 'server -> client messages');
      expect(atClient).toEqual(['hello client', new Uint8Array([9, 8, 7])]);

      client.close();
      await until(() => closed, 'connection close on the server');
    },
    TIMEOUT,
  );
});
