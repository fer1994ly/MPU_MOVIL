# mpu-movil

A TypeScript library that streams a phone's **rotation** from a mobile browser to a server (WebSocket or Supabase Realtime) and delivers ready-to-use poses: quaternion, yaw/pitch/roll in degrees, forward/up/right vectors. Consumers do no sensor fusion and no quaternion math.

## Architecture

Hexagonal (ports and adapters). `core` holds the domain, math and ports; `client` and `server` are applications that depend only on ports. Transports are separate adapters: `server-ws` (Node `ws`) for the server side, `WebSocketClientTransport` for the browser.

```
                        @mpu-movil/core  (zero runtime deps)
        domain: Vector3, Quaternion, ImuSample
        math:   quaternion fns + `vector3` namespace
        ports:  SensorProvider  OrientationFilter
                FrameCodec      ClientTransport    ServerTransport
        protocol: PoseFrame + validation     codecs: JsonCodec, BinaryCodec
                 ^                                        ^
                 |                                        |
   @mpu-movil/client (browser)                 @mpu-movil/server (no transport deps)
   app:      PoseTracker, PoseViewer           app:      PoseServer (+ viewer relay), DeviceSession
   adapters: DeviceMotionProvider              domain:   Pose (read-model)
             GenericSensorProvider             adapters: InMemoryTransportHub
             MadgwickFilter                                   ^
             ComplementaryFilter               @mpu-movil/server-ws (Node, dep: ws)
             WebSocketClientTransport          adapters: WsServerTransport, createPoseServer

   phone: sensors -> filter -> PoseFrame --codec--> transport --> PoseServer -> Pose
   PC:    PoseViewer <-- viewer messages <-- transport <-- PoseServer (relays to subscribed viewers)
```

## Quick start

```bash
npm install
npm run build
```

**1. Server**

```bash
npm start -w @mpu-movil/example-node-server      # ws://0.0.0.0:8080/pose
```

```ts
import { createPoseServer } from '@mpu-movil/server-ws';

const server = createPoseServer({ port: 8080, path: '/pose', smoothing: 0.2 });
server.on('pose', (pose) => console.log(pose.deviceId, pose.euler.yaw, pose.forward));
await server.start();
```

**2. Browser (phone)**

```bash
npm run dev -w @mpu-movil/example-browser-demo   # https://<your-lan-ip>:5173
```

Open the printed network URL on the phone (accept the self-signed certificate), tap **Start** and grant motion access. Vite proxies `wss://<host>:5173/pose` to the Node server on `localhost:8080`, so the phone only talks to one HTTPS origin. The page shows live yaw/pitch/roll and a CSS 3D cube; **Calibrate** zeroes the current orientation.

In your own page:

```ts
import { createBrowserTracker } from '@mpu-movil/client';

const tracker = createBrowserTracker({ url: 'wss://my-host/pose', codec: 'binary' });
button.onclick = () => tracker.start(); // must run inside a user gesture (iOS)
tracker.on('pose', ({ orientation }) => { /* local preview */ });
tracker.calibrate(); // report orientation relative to "now"
```

On the PC, mirror every phone through the same server endpoint:

```ts
import { createBrowserViewer } from '@mpu-movil/client';

const viewer = createBrowserViewer({ url: 'wss://my-host/pose' });
viewer.on('pose', ({ deviceId, orientation, euler }) => { /* render */ });
await viewer.start(); // sends a viewer `subscribe`, again after every reconnect
```

**3. React demo (PC and mobile)**

```bash
npm start -w @mpu-movil/example-node-server     # ws backend on :8080
npm run dev -w @mpu-movil/example-react-demo    # https://localhost:5174 on the PC
```

Open `https://localhost:5174` on the PC: it is the viewer, with a QR code per LAN address. Scan it with the phone, tap **Start**, and the PC shows one cube and yaw/pitch/roll readout per phone. `?role=phone|viewer`, `?backend=ws|supabase` and `?room=<name>` override the defaults (localhost is the viewer, any other host is the phone). The React package is documented in [`packages/react/README.md`](packages/react/README.md).

**4. Supabase Realtime instead of a WebSocket server**

```bash
npm run supabase:start                                   # local Supabase in Docker (db, kong, realtime only)
eval "$(node scripts/supabase-local-env.mjs)"            # SUPABASE_URL + a local anon key
export SUPABASE_URL SUPABASE_ANON_KEY
npm start -w @mpu-movil/example-supabase-server          # PoseServer on channel "demo" (ROOM=...)
npm run dev -w @mpu-movil/example-react-demo             # then open https://localhost:5174/?backend=supabase
npm run supabase:stop
```

The demo proxies `/supabase` to the Supabase API, so the phone reaches Realtime over the page's own HTTPS origin. For a hosted project, set `SUPABASE_URL` and `SUPABASE_ANON_KEY` from its API settings instead. See [`packages/supabase/README.md`](packages/supabase/README.md) for the channel protocol.

## API overview

Client (`@mpu-movil/client`)

| Name | Purpose |
| --- | --- |
| `createBrowserTracker(options)` | Wires provider, Madgwick filter, codec and WebSocket. Options: `url` or `transport` (any `ClientTransport`, which takes precedence), `deviceId`, `provider`, `filter`, `codec`, `sendRateHz`, `deviceMotionConvention`, `smoothing`. |
| `createBrowserViewer({ url } \| { transport })` | Builds a `PoseViewer` over a WebSocket or a custom transport. |
| `PoseViewer` | Display side: `start()` subscribes, `stop()`, `devices()`, `getDevice(id)`, `on('pose' \| 'disconnect' \| 'status' \| 'error')`. Poses carry `deviceId, seq, t, orientation, euler` (degrees). When its transport drops, and on `stop()`, it forgets every device (emitting `disconnect`), then rebuilds the list from fresh poses after reconnecting. |
| `PoseTracker` | `start()`, `stop()`, `calibrate()`, `on('pose' \| 'status' \| 'error')`. Depends only on ports. |
| `MadgwickFilter`, `ComplementaryFilter` | `OrientationFilter` implementations. |
| `DeviceMotionProvider`, `GenericSensorProvider` | Browser `SensorProvider` adapters. `DeviceMotionProvider({ convention })` normalises iOS WebKit's axis order and sign (`'auto'` default, `'ios'`, `'w3c'`). |
| `SmoothingSensorProvider` | Wraps any `SensorProvider`: low-pass filters accel and gyro, detects rest, learns the gyro offset and holds the pose still while the phone does not move. Used by `createBrowserTracker` by default (`smoothing: false` to disable, or pass options to tune it). |
| `WebSocketClientTransport` | Reconnecting `ClientTransport`. |

Server (`@mpu-movil/server`, transport-agnostic)

| Name | Purpose |
| --- | --- |
| `PoseServer({ transport, codec, smoothing?, viewers? })` | Use case. `on('connect' \| 'pose' \| 'disconnect' \| 'subscribe' \| 'error')`, `getSession(id)`, `sessions()`, `start()`, `stop()`. `codec` is a `FrameCodec` or `'auto'` (text is JSON, bytes are binary). Connections that send a viewer `subscribe` receive every pose and device disconnect; `viewers` is `true` (default), `false` (relay off) or a predicate `(connection) => boolean` to authorise viewers. |
| `Pose` | Immutable, computed once per frame: `deviceId, seq, t, quaternion, euler (deg), eulerRad, forward, up, right, deltaRotationDeg, angularVelocityDegPerSec, relativeTo(ref)`. |
| `DeviceSession` | Last pose, `smoothing`, `interpolateAt(t)`, `setReference()` / `clearReference()` (server-side calibration). Frames with `seq <= last` are dropped. |
| `InMemoryTransportHub` | Linked client and server transports for tests and simulations. |

React (`@mpu-movil/react`, React 19)

| Name | Purpose |
| --- | --- |
| `usePoseTracker(options \| factory, { onPose? })` | Phone side: `{ status, pose, error, running, start, stop, calibrate }`. Call `start()` from a tap; it resolves `false` and sets `error` instead of throwing. |
| `usePoseViewer(options \| factory, { enabled?, onPose? })` | PC side: `{ status, devices, error }`. Reconnects when `url` or the `transport` identity changes, so memoise custom transports. |

Supabase Realtime (`@mpu-movil/supabase`, peer `@supabase/supabase-js`)

| Name | Purpose |
| --- | --- |
| `SupabaseClientTransport({ client, channel, clientId? })` | `ClientTransport` over a Realtime broadcast channel; pass it as `transport` to trackers, viewers and hooks. |
| `SupabaseServerTransport({ client, channel })` | `ServerTransport` for `PoseServer`: one connection per remote client, closed on `bye` or presence leave. Use a separate `createClient()` per transport. |

WebSocket server adapter (`@mpu-movil/server-ws`)

| Name | Purpose |
| --- | --- |
| `createPoseServer({ port, path?, host?, smoothing? })` | `PoseServer` over `ws` with automatic JSON/binary decoding. Call `await server.start()`; `server.port` is the bound port. |
| `WsServerTransport({ port } \| { server }, path?)` | `ServerTransport` over `ws`. |

**Breaking change:** `createPoseServer` and `WsServerTransport` moved from `@mpu-movil/server` to `@mpu-movil/server-ws`; `@mpu-movil/server` no longer depends on `ws`.

Invalid frames raise the `error` event; the connection stays open. Each connection carries one `deviceId`, bound on its first valid frame.

## Writing your own provider, filter, transport

Everything pluggable is an interface in `@mpu-movil/core`. Implement the port and pass it in.

```ts
import type { SensorProvider, OrientationFilter, ImuSample, Quaternion } from '@mpu-movil/core';
import { PoseTracker } from '@mpu-movil/client';

class MyProvider implements SensorProvider {
  async requestPermission() { return true; }
  async start() { /* begin emitting */ }
  stop() {}
  onSample(cb: (s: ImuSample) => void) { /* call cb({ t, gyro, accel }) */ return () => {}; }
}

class MyFilter implements OrientationFilter {
  update(sample: ImuSample): Quaternion { /* ... */ return { x: 0, y: 0, z: 0, w: 1 }; }
  reset(initial?: Quaternion) {}
}

new PoseTracker({ provider: new MyProvider(), filter: new MyFilter(),
                  codec, transport, deviceId: 'my-device' });
```

Custom transports implement `ClientTransport` (client: `connect`, `send`, `close`, `onStatus`, `onMessage`) or `ServerTransport` / `ServerConnection` (server: each connection has `send`, `onMessage`, `onClose`); custom wire formats implement `FrameCodec` (`encode`, and a `decode` that throws `InvalidFrameError` on bad input).

## Coordinate frames and units

- **World frame:** right-handed, **Z up**. Yaw is zero at the orientation the filter started in (gyro-relative, no compass).
- **Device frame** (W3C convention): +X right of the screen, +Y towards the top edge, +Z out of the screen.
- **Viewer protocol** (`VIEWER_PROTOCOL_VERSION = 1`): JSON text messages with a `type` field, `subscribe` (viewer to server), `pose` and `disconnect` (server to viewer); validated by `decodeViewerMessage`.
- **Protocol version** is `2` (`PROTOCOL_VERSION`). Both codecs reject any frame with a different version (for example legacy v1 frames that carried motion fields) with an error naming the expected and received versions; upgrade clients and servers together.
- **Quaternions** are `[x, y, z, w]` on the wire and `{ x, y, z, w }` in code, rotating device vectors into the world frame.
- **Euler:** intrinsic Z-Y'-X'' (yaw, pitch, roll). `pose.euler` is in **degrees**, `pose.eulerRad` in radians. Counter-clockwise yaw seen from above is positive.
- **`pose.forward`** is the direction the phone's **top edge** points (device +Y), `pose.up` the **screen normal** (device +Z), `pose.right` device +X, all in world coordinates. A phone flat on a table, screen up, at identity gives forward `(0, 1, 0)`, up `(0, 0, 1)`, right `(1, 0, 0)`.
- **Units:** gyro rad/s, acceleration m/s^2, timestamps milliseconds, angular velocity deg/s.

## Limitations

- **Rotation only.** The library reports orientation, not position or displacement: double-integrating a phone IMU drifts within seconds, so it is deliberately not offered. The accelerometer is used only as the gravity reference for the orientation filters.
- **Yaw drifts.** Without a magnetometer, heading comes from gyro integration only and slowly drifts. Pitch and roll are anchored by gravity and stay stable. Use calibrate to re-zero.
- **HTTPS is required on mobile.** Sensor APIs only work in secure contexts, and an HTTPS page can only open `wss://` sockets (hence the Vite proxy in the demo).
- **Smoothing has a dead band.** To keep a resting phone perfectly still, `createBrowserTracker` treats rotation slower than about 3°/s that starts from rest as rest. Tune `smoothing: { stillGyroThreshold }` (rad/s) or pass `smoothing: false`.
- **iOS reports `devicemotion` differently.** WebKit forwards CoreMotion unchanged: `accelerationIncludingGravity` has the opposite sign to the spec, and `rotationRate.alpha/beta/gamma` are the rates about device X/Y/Z (the spec uses Z/X/Y). `DeviceMotionProvider` detects iPhone/iPad (including iPadOS desktop mode) and normalises this; pass `deviceMotionConvention: 'w3c'` if a future iOS release follows the spec.
- **iOS needs a user gesture.** `DeviceMotionEvent.requestPermission()` must be called from a tap handler; call `tracker.start()` from a click.
- Frames are dropped, not queued, while the connection is down.

## Development

```bash
npm test            # vitest (all packages and examples)
npm run typecheck
npm run build
```

End-to-end (`npm run test:e2e`, builds first) runs the real demo page and Node server with a simulated phone: synthetic `devicemotion` events, laid out exactly as each platform reports them, are compared with the ground-truth orientation that reaches a subscribed viewer (tolerance 4°).

| Project | Browser |
| --- | --- |
| `iphone-safari` | Playwright WebKit with an iPhone profile |
| `android-chrome` | Playwright Chromium with an Android profile |
| `iphone-simulator` | Real Mobile Safari in the Xcode iOS Simulator via `safaridriver` (macOS; boot an iPhone Simulator first or set `SIM_UDID`; skipped otherwise) |
| `react-iphone`, `react-android` | React demo: PC viewer in desktop Chromium plus the phone page on an emulated iPhone (WebKit) or Android (Chromium), checked over the `ws` backend, and over Supabase when `SUPABASE_URL` and `SUPABASE_ANON_KEY` are set |
| `iphone-simulator-react` | React demo with the phone page in real Mobile Safari on the iOS Simulator and the PC viewer in desktop Chromium, over both backends (Simulator required, like `iphone-simulator`) |

`npm run test:e2e:supabase` starts local Supabase (needs Docker), mints a local anon key and runs the three React projects over both backends; Playwright then also starts `examples/supabase-server` on channel `e2e`.

Install the browsers once with `npx playwright install webkit chromium`. The page must be opened through a LAN address (localhost is the PC viewer), so the Mac needs a non-loopback IPv4 address. The Simulator has no motion sensors, which is why the events are injected. Other phones streaming to the same server are ignored: each check follows only the device the test started.

Strict TDD, TypeScript strict, ESM. `@mpu-movil/server` depends only on `@mpu-movil/core`; `ws` lives in `@mpu-movil/server-ws`, React and Supabase are peer dependencies of their own packages.
