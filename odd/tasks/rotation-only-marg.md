# Feature: rotation-only-marg

## Objective
Track rotation only. Remove relative displacement estimation and add an optional magnetometer so
orientation uses Madgwick MARG (gyro + accel + mag) when available, falling back to IMU (gyro + accel).

## Problem / Why
- Displacement from a phone IMU drifts quickly and is not wanted; only rotation matters.
- Yaw currently drifts (magnetometer ignored). MARG gives absolute, drift-free yaw.
- The accelerometer stays ONLY as the gravity reference for the orientation filter (user decision).

## Scope
- Remove ZUPT motion estimator, `MotionState`, `MotionEstimator` port, motion fields in the wire
  protocol (JSON + binary codecs), server pose/session motion handling, demo viewer displacement,
  `motion` option in `createBrowserTracker`, README sections.
- Madgwick filter: 9DOF MARG update when `sample.mag` is present; 6DOF update otherwise.
- `GenericSensorProvider`: optional `Magnetometer` (Chrome flag `#enable-generic-sensor-extra-classes`);
  missing/denied magnetometer must not break tracking.
- `DeviceMotionProvider`: no magnetometer available (DeviceMotionEvent has none) — documented.

## Constraints
- Strict TDD: RED -> GREEN -> REFACTOR. Runner: `npm test` (vitest). Source: user global config.
- Generated artifacts in English. Conventional commits, no AI attribution.
- ~400 authored changed lines per task is an advisory heuristic only.

## Tasks
- [x] T1 Remove displacement/motion estimation end to end (core, client, server, demo, README).
- [x] T2 Madgwick MARG update using `mag` when present (tests: yaw converges to magnetic heading,
      6DOF behavior unchanged without mag).
- [x] T3 Optional magnetometer in `GenericSensorProvider` + README notes (tests: samples carry `mag`
      when sensor exists; provider works when it is absent or fails to start).
- [x] T4 Bump PROTOCOL_VERSION to 2 (wire layout changed in T1); JSON and binary decoders reject
      frames with any other version (tests: legacy v1 frames rejected with a clear error).
- [x] T5 Bound magnetometer reading age in GenericSensorProvider: drop `mag` from a sample when the
      last reading is older than a configurable max age (tests: stale reading omitted, fresh kept).
- [x] T6 Harden magnetometer age check in GenericSensorProvider: validate `magnetometerMaxAgeMs` and stamp
      accel and mag readings from one consistent clock.
- [x] T7 Magnetometer indicator in the demo: `PoseUpdate.magnetometer` (true when the sample carried a usable mag
      vector, shared `hasUsableMagnetometer` predicate) plus a three-state phone-side badge (not available / no data /
      active) derived by a tested pure module.
- [x] T8 Remove magnetometer support (user decision: not important). Reverts T2, T3, T5, T6, T7 and drops
      the unused `ImuSample.mag` field. Orientation is gyro + accelerometer (6DOF); yaw is relative and drifts.
      T1 (no displacement) and T4 (protocol v2) stay.

## Acceptance criteria
- No displacement/velocity/linear acceleration anywhere in public API, protocol, server or demo.
- With mag: yaw corrected toward magnetic north. Without mag: identical behavior to before.
- `npm test` and `npm run typecheck` pass.

## Checks
- `npm test`
- `npm run typecheck`

## Delivery
- Strategy: ask-on-risk (default). Forecast exceeds ~400 authored lines (T1 is mostly deletions);
  each task is its own work-unit commit / candidate slice. Chain strategy to be confirmed with the
  user before any PR is created.

## Route
- T1-T3: delegated direct (writer trigger: 2+ non-trivial files per task; mapping trigger: 4+ files).

## Progress
- Created 2026-11-12.
- T1 done: RED observed in core (17 failing: wire frames still carried linAcc/vel/disp/stationary) and
  client (6 failing: tracker still required an estimator). GREEN after removal.
  `npm test`: 19 files, 173 tests passed. `npm run typecheck`: clean.
  Binary codec layout shrank to 29-byte header (flags byte and 9 motion floats removed); PROTOCOL_VERSION stays 1.
  Commit a6c233b.
- T2 done: RED observed in filters.test.ts "MadgwickFilter MARG" (4 failing: wrong initial yaw not pulled to
  north, full orientation convergence, heading seed from mag, gyro-bias yaw drift rejection). GREEN after
  implementing the MARG gradient step (+ heading seed on init). World frame with mag: +Y = magnetic north.
  `npm test`: 19 files, 179 tests passed. `npm run typecheck`: clean. README yaw/frames notes updated.
  Commit edd88a4.
- T3 done: RED observed in providers.test.ts "GenericSensorProvider magnetometer" (5 failing: mag attached to
  samples, constructor throws, error event drops mag, start() throws, null-axis reading). GREEN after adding
  the optional Magnetometer (`magnetometer?: SensorConstructor | false` option, best-effort start). README
  documents MARG, Chrome flag `#enable-generic-sensor-extra-classes`, and DeviceMotion having no mag.
  `npm test`: 19 files, 187 tests passed. `npm run typecheck`: clean. All tasks complete.
- Parent spot check: `npm test` 187 passed, `npm run typecheck` clean.
- Native review (base 01e7733..e9bc145): risk medium, consent granted, lens review-reliability,
  approved and acknowledged (authority burned). Advisory follow-ups (non-blocking):
  - Binary/JSON wire layout changed while PROTOCOL_VERSION stays 1 (old/new peers indistinguishable).
  - GenericSensorProvider attaches last mag reading with no age bound (stale heading if sensor stalls).
- Next: decide on the follow-ups; PR chain strategy still to confirm before any PR.
- T4 done (follows T3 e9bc145): RED observed in codecs.test.ts "protocol version 2" (5 failing: PROTOCOL_VERSION is 2,
  JsonCodec/BinaryCodec reject legacy v1 frame with "version 1 ... expected 2" (binary one failed with a length mismatch
  error instead), v2 round-trip). GREEN after bumping PROTOCOL_VERSION to 2 and checking the version byte before length
  checks in BinaryCodec.decode (JSON uses validatePoseFrame). Fixtures updated to v2. README notes the version.
  `npm test`: 19 files, 191 tests passed. `npm run typecheck`: clean.
- T5 done (follows T4 1e3ef61): RED observed in providers.test.ts "GenericSensorProvider magnetometer" (3 failing: stale
  reading omitted at >500 ms, custom magnetometerMaxAgeMs respected, fallback-clock stamping when the reading has no
  timestamp; the Infinity case passed already). GREEN after adding `magnetometerMaxAgeMs` (default 500 ms) and a
  per-reading timestamp (sensor timestamp, else now()) compared with the sample t. README documents it.
  `npm test`: 19 files, 195 tests passed. `npm run typecheck`: clean.
- T6 done (follows T5 826b009; from advisory findings of the native review of 826b009): RED observed in providers.test.ts
  "GenericSensorProvider magnetometer" (7 failing: constructor accepted NaN, -1, -Infinity, '500' and null; mixed-clock
  cases accel-with-timestamp/mag-without and mag-with-timestamp/accel-without produced wrong freshness). GREEN after the
  constructor throws RangeError unless the value is a number >= 0 or Infinity (default 500 kept for undefined), and the age
  check uses one clock: sensor timestamps when both accel and mag readings carry one, otherwise now() sampled as each
  reading arrives. Sample `t` semantics unchanged (accel timestamp, else now()). The T5 fallback-clock test was adjusted to
  advance the injected clock (it relied on mixing domains). README updated.
  `npm test`: 19 files, 208 tests passed. `npm run typecheck`: clean.
- T7 done: RED observed (3 failing: PoseUpdate.magnetometer true/false in pose-tracker.test.ts, hasUsableMagnetometer in
  filters.test.ts; magnetometer.test.ts failed to load). GREEN after exporting `hasUsableMagnetometer` from the Madgwick
  module (same predicate as the filter), adding the flag to `pose` events, `examples/browser-demo/src/magnetometer.ts`
  (state derivation, 1 s window) and the badge in main.ts/index.html. PC viewer unchanged (flag is not on the wire).
  `npm test`: 20 files, 216 tests passed. `npm run typecheck`: clean. `npm run build`: ok.
- T8 done: user decided magnetometer support is not important. Reverted 42bb76c, 90e2d0d, 826b009, e9bc145
  and edd88a4 in one commit (pushed history kept, no rewrite) and removed the unused `ImuSample.mag` field.
  Route: inline (mechanical git revert + 2 one-line edits).
