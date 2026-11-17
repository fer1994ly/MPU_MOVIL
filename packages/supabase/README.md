# @mpu-movil/supabase

Run `PoseServer`, `PoseTracker` and `PoseViewer` over a Supabase Realtime broadcast channel instead of a WebSocket server you host. The transports implement the `@mpu-movil/core` ports, so nothing else changes.

## Quick path

1. Install it next to supabase-js (a peer dependency):

   ```bash
   npm install @mpu-movil/supabase @supabase/supabase-js
   ```

2. Server (Node or any long-lived process):

   ```ts
   import { createClient } from '@supabase/supabase-js';
   import { PoseServer } from '@mpu-movil/server';
   import { SupabaseServerTransport } from '@mpu-movil/supabase';

   const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
   const server = new PoseServer({
     transport: new SupabaseServerTransport({ client: supabase, channel: 'room-42' }),
     codec: 'auto',
   });
   server.on('pose', (pose) => console.log(pose.deviceId, pose.euler));
   await server.start(); // rejects if the channel cannot be joined; call it again to retry
   ```

3. Phone (tracker) and PC (viewer), in the browser:

   ```ts
   import { createClient } from '@supabase/supabase-js';
   import { PoseViewer } from '@mpu-movil/client';
   import { SupabaseClientTransport } from '@mpu-movil/supabase';

   const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
   const transport = new SupabaseClientTransport({ client: supabase, channel: 'room-42' });
   const viewer = new PoseViewer({ transport }); // or new PoseTracker({ transport, ... })
   await viewer.start();
   ```

4. Check: the server logs poses and the viewer emits `pose` events.

## Protocol

One channel per room, joined with `{ broadcast: { self: false }, presence: { key: clientId } }`.

| Event | Direction | Payload | Meaning |
|-------|-----------|---------|---------|
| `c2s` | client → server | `{ from, text }` or `{ from, bytes }` | Data from a tracker or viewer |
| `s2c` | server → client | `{ from, to, text }` or `{ from, to, bytes }` | Data for the client whose id is `to` |
| `bye` | client → server | `{ from }` | Sent by `close()` so the server drops the connection at once |

- `text` carries string data (JSON codec); `bytes` carries `Uint8Array` data (binary codec) as base64.
- Malformed payloads are ignored.
- The server sees one connection per client id, `sb-<clientId>`, created on its first `c2s`.
- A connection closes on `bye` or when the client's presence leaves (tab closed, network lost).
- Each client tracks presence `{ clientId }` after it joins.

## Behaviour

| Side | Rule |
|------|------|
| Client | `connect()` never rejects; it resolves once the first join settles. |
| Client | Statuses `connecting`, `open`, `error`, `closed`, emitted on change. supabase-js rejoins after `error`, so `open` can follow. |
| Client | `send()` drops data while not `open`. `connect()` works again after `close()`. |
| Server | `listen()` rejects with the failing status (`CHANNEL_ERROR`, `TIMED_OUT`, `CLOSED`) and can be retried. |
| Server | `close()` closes every connection; `send()` on a closed connection is a no-op. |

## Limits

- **Base64 overhead**: binary frames grow by about a third on the wire. The binary codec is still smaller than JSON.
- **Rate limits**: Realtime limits messages per second per project and per client. Lower `sendRateHz` on the tracker if messages are dropped.
- **Everyone on the channel receives every broadcast**: clients filter `s2c` by `to`, but the bytes still reach them. Use one channel per room.
- **Viewer authorisation**: any client on the channel can send a viewer `subscribe`. Restrict it with `PoseServer`'s `viewers` option (a predicate over the connection), and use private channels with RLS to restrict who can join.
- **One Supabase client per side**: supabase-js reuses a channel by name, so a server and a client transport on the same channel need separate `createClient()` instances.

## Testing

- `npx vitest run packages/supabase` runs unit and integration tests against an in-memory fake broker.
- The live contract test runs only when `SUPABASE_URL` and `SUPABASE_ANON_KEY` are set, for example against `supabase start`.
