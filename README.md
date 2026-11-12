# mpu-movil

A TypeScript library that streams a phone's **rotation** from a mobile browser to a Node server and delivers ready-to-use poses: quaternion, yaw/pitch/roll in degrees, forward/up/right vectors. Consumers do no sensor fusion and no quaternion math.

## Architecture

Hexagonal (ports and adapters). `core` holds the domain, math and ports; `client` and `server` are applications with their own adapters.

```
                        @mpu-movil/core  (zero runtime deps)
        domain: Vector3, Quaternion, ImuSample
        math:   quaternion fns + `vector3` namespace
        ports:  SensorProvider  OrientationFilter
                FrameCodec      ClientTransport    ServerTransport
        protocol: PoseFrame + validation     codecs: JsonCodec, BinaryCodec
                 ^                                        ^
                 |                                        |
   @mpu-movil/client (browser)                 @mpu-movil/server (Node, dep: ws)
   app:      PoseTracker                       app:      PoseServer, DeviceSession
   adapters: DeviceMotionProvider              domain:   Pose (read-model)
             GenericSensorProvider             adapters: WsServerTransport
             MadgwickFilter                              InMemoryTransportHub
             ComplementaryFilter
             WebSocketClientTransport

   phone: sensors -> filter -> PoseFrame --codec--> WebSocket --> PoseServer -> Pose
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
import { createPoseServer } from '@mpu-movil/server';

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
tracker.on('pose', ({ orientation, magnetometer }) => { /* local preview; magnetometer = heading is magnetically corrected */ });
tracker.calibrate(); // report orientation relative to "now"
```

## API overview

Client (`@mpu-movil/client`)

| Name | Purpose |
| --- | --- |
| `createBrowserTracker(options)` | Wires provider, Madgwick filter, codec and WebSocket. Options: `url`, `deviceId`, `provider`, `filter`, `codec`, `sendRateHz`. |
| `PoseTracker` | `start()`, `stop()`, `calibrate()`, `on('pose' \| 'status' \| 'error')`. Depends only on ports. |
| `MadgwickFilter`, `ComplementaryFilter` | `OrientationFilter` implementations. |
| `DeviceMotionProvider`, `GenericSensorProvider` | Browser `SensorProvider` adapters. `GenericSensorProvider` also reads an optional `Magnetometer` (see below). |
| `WebSocketClientTransport` | Reconnecting `ClientTransport`. |

Server (`@mpu-movil/server`)

| Name | Purpose |
| --- | --- |
| `createPoseServer({ port, path?, host?, smoothing? })` | `PoseServer` over `ws` with automatic JSON/binary decoding. Call `await server.start()`; `server.port` is the bound port. |
| `PoseServer({ transport, codec, smoothing? })` | Use case. `on('connect' \| 'pose' \| 'disconnect' \| 'error')`, `getSession(id)`, `sessions()`, `start()`, `stop()`. `codec` is a `FrameCodec` or `'auto'` (text is JSON, bytes are binary). |
| `Pose` | Immutable, computed once per frame: `deviceId, seq, t, quaternion, euler (deg), eulerRad, forward, up, right, deltaRotationDeg, angularVelocityDegPerSec, relativeTo(ref)`. |
| `DeviceSession` | Last pose, `smoothing`, `interpolateAt(t)`, `setReference()` / `clearReference()` (server-side calibration). Frames with `seq <= last` are dropped. |
| `WsServerTransport({ port } \| { server }, path?)` | `ServerTransport` over `ws`. |
| `InMemoryTransportHub` | Linked client and server transports for tests and simulations. |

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

Custom transports implement `ClientTransport` (client) or `ServerTransport` / `ServerConnection` (server); custom wire formats implement `FrameCodec` (`encode`, and a `decode` that throws `InvalidFrameError` on bad input).

## Magnetometer (optional, better yaw)

`MadgwickFilter` uses a magnetometer reading (`ImuSample.mag`, any unit, direction only) to anchor yaw to magnetic north. `GenericSensorProvider` creates a `Magnetometer` automatically when the browser exposes one and attaches the latest reading (microtesla) to each sample.

- **Chrome (Android):** `Magnetometer` is hidden behind a flag. Open `chrome://flags/#enable-generic-sensor-extra-classes`, enable it and relaunch. Without the flag the class does not exist and tracking runs in 6DOF mode.
- **Optional by design:** if the class is missing, permission is denied, the constructor throws or the sensor reports an error, tracking continues and samples simply omit `mag` (errors go to the provider's `onError`).
- **Stale readings are dropped:** if the magnetometer stalls without an error event, its last reading is attached for at most `magnetometerMaxAgeMs` (default 500 ms, measured in the sensor timestamps when both sensors report them, otherwise in the provider's `now()` clock sampled as each reading arrives, so clock domains are never mixed); after that samples omit `mag` and the filter falls back to IMU mode until readings resume. Must be a number >= 0 or `Infinity` (disables expiry); NaN, negative or non-number values throw a `RangeError`.
- **Opt out:** `new GenericSensorProvider({ magnetometer: false })`; or inject your own constructor with `magnetometer: MyMagnetometer`.
- **`DeviceMotionProvider` has no magnetometer.** `DeviceMotionEvent` exposes none (so iOS Safari and the DeviceMotion fallback always run in 6DOF mode with relative yaw).
- **Calibration and interference:** magnetometers are disturbed by metal and electronics nearby; move the phone in a figure-8 if the heading looks off. `ComplementaryFilter` is 6DOF only and ignores `mag`.

## Coordinate frames and units

- **World frame:** right-handed, **Z up**. With magnetometer data, +Y is magnetic north (X east); yaw 0 means the top edge points north. Without it, yaw is zero at the orientation the filter started in (gyro-relative, no compass).
- **Device frame** (W3C convention): +X right of the screen, +Y towards the top edge, +Z out of the screen.
- **Protocol version** is `2` (`PROTOCOL_VERSION`). Both codecs reject any frame with a different version (for example legacy v1 frames that carried motion fields) with an error naming the expected and received versions; upgrade clients and servers together.
- **Quaternions** are `[x, y, z, w]` on the wire and `{ x, y, z, w }` in code, rotating device vectors into the world frame.
- **Euler:** intrinsic Z-Y'-X'' (yaw, pitch, roll). `pose.euler` is in **degrees**, `pose.eulerRad` in radians. Counter-clockwise yaw seen from above is positive.
- **`pose.forward`** is the direction the phone's **top edge** points (device +Y), `pose.up` the **screen normal** (device +Z), `pose.right` device +X, all in world coordinates. A phone flat on a table, screen up, at identity gives forward `(0, 1, 0)`, up `(0, 0, 1)`, right `(1, 0, 0)`.
- **Units:** gyro rad/s, acceleration m/s^2, timestamps milliseconds, angular velocity deg/s.

## Limitations

- **Rotation only.** The library reports orientation, not position or displacement: double-integrating a phone IMU drifts within seconds, so it is deliberately not offered. The accelerometer is used only as the gravity reference for the orientation filters.
- **Yaw drifts without a magnetometer.** `MadgwickFilter` runs MARG (gyro + accelerometer + magnetometer) when samples carry `mag`, which anchors yaw to magnetic north. Without `mag` it falls back to IMU mode: heading comes from gyro integration only and slowly drifts, while pitch and roll stay anchored by gravity. `ComplementaryFilter` is always 6DOF and ignores `mag`. Use calibrate to re-zero.
- **HTTPS is required on mobile.** Sensor APIs only work in secure contexts, and an HTTPS page can only open `wss://` sockets (hence the Vite proxy in the demo).
- **iOS needs a user gesture.** `DeviceMotionEvent.requestPermission()` must be called from a tap handler; call `tracker.start()` from a click.
- Frames are dropped, not queued, while the connection is down.

## Development

```bash
npm test            # vitest (all packages and examples)
npm run typecheck
npm run build
```

Strict TDD, TypeScript strict, ESM. Server runtime deps are limited to `@mpu-movil/core` and `ws`.
