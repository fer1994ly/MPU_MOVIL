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
