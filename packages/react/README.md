# @mpu-movil/react

React 19 hooks over `@mpu-movil/client`: `usePoseTracker` streams a phone's orientation, `usePoseViewer` shows every phone's pose on a PC. They work over the built-in WebSocket transport or any custom `ClientTransport`, such as a Supabase one.

## Quick path

```bash
npm install @mpu-movil/react react
```

**Phone:**

```tsx
import { usePoseTracker } from '@mpu-movil/react';

export function Phone() {
  const { status, pose, error, running, start, stop, calibrate } = usePoseTracker({ url: 'wss://my-host:8080' });
  return (
    <>
      {/* iOS only grants sensor access inside a user gesture: call start() from a click handler. */}
      <button onClick={running ? stop : start}>{running ? 'Stop' : 'Start'}</button>
      <button onClick={calibrate} disabled={!pose}>Calibrate</button>
      <p>{status} {error ? String(error) : ''}</p>
    </>
  );
}
```

**PC:**

```tsx
import { usePoseViewer } from '@mpu-movil/react';

export function Screen() {
  const { status, devices, error } = usePoseViewer({ url: 'wss://my-host:8080' });
  return (
    <ul>
      {devices.map((d) => (
        <li key={d.deviceId}>{d.deviceId}: yaw {d.euler.yaw.toFixed(1)}°</li>
      ))}
    </ul>
  );
}
```

## Hooks

| Hook | Arguments | Returns |
|------|-----------|---------|
| `usePoseTracker(source, { onPose? })` | `source`: `BrowserTrackerOptions` (`url` or `transport`, `provider`, `filter`, ...) or a factory `() => PoseTracker` | `{ status, pose, error, running, start, stop, calibrate }` |
| `usePoseViewer(source, { enabled?, onPose? })` | `source`: `ConnectionOptions` (`url` or `transport`) or a factory `() => PoseViewer` | `{ status, devices, error }` |

| Field | Meaning |
|-------|---------|
| `status` | `'idle'` before the first connection, then the transport status: `'connecting'`, `'open'`, `'closed'`, `'error'`. |
| `pose` | Latest local `PoseUpdate` (`t`, `orientation`), or `undefined`. |
| `devices` | Latest `ViewerPose` of every connected phone (`deviceId`, `seq`, `t`, `orientation`, `euler`). |
| `error` | Last error, e.g. a `PermissionDeniedError` when the user denies sensor access. |
| `running` | `true` between a successful `start()` and `stop()` or unmount. |
| `start()` | Builds the tracker from the latest options and starts it. Calling it again restarts. Never rejects: resolves `true` on success, `false` on failure (read `error`). |
| `stop()` | Stops sensors and closes the transport. |
| `calibrate()` | Uses the current orientation as the reference. Returns `false` before the first sample. |

## Behaviour to know

| Topic | Behaviour |
|-------|-----------|
| iOS permission | `start()` asks for motion permission synchronously, so call it directly from `onClick`. Do not `await` anything before it. |
| Render rate | Sensors emit about 60 Hz. `pose` and `devices` update at most once per animation frame. For every sample (for example to drive a three.js object through a ref), pass `onPose`; it runs outside React state. |
| Tracker lifetime | Nothing connects until `start()`. Changing options does not restart a running tracker; call `start()` again. Unmount stops it. |
| Viewer lifetime | Connects on mount, stops on unmount. Recreated only when `url`, the `transport` identity or `enabled` changes. A factory is called once per mount or `enabled` change. |
| `enabled: false` | The viewer does not connect; an existing one is stopped. Use it to wait for a URL or a login. |
| StrictMode | Safe. The tracker creates nothing before `start()`. The viewer's mount, cleanup and remount leave exactly one live subscription. |
| Dropped connection | The viewer forgets all devices when its transport closes or fails, and they reappear as poses arrive again. |

## Custom transport (e.g. Supabase)

A new transport object means a new viewer, so create it once:

```tsx
import { useMemo } from 'react';
import { usePoseViewer } from '@mpu-movil/react';

function Screen({ client, room }: { client: SupabaseClient; room: string }) {
  const transport = useMemo(() => createSupabaseClientTransport(client, room), [client, room]);
  const { devices } = usePoseViewer({ transport });
  // ...
}
```

`createSupabaseClientTransport` stands for whatever builds your `ClientTransport`. An inline `transport: new X()` reconnects on every render.

For the tracker, the transport is read only when `start()` runs, so memoising it is optional there.
