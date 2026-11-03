# Feature: pose-tracking-library

## Objective
TypeScript client–server library that streams a phone's rotation (quaternion) and relative motion
from a mobile browser to a Node server, delivering ready-to-use pose data.

## Problem / Why
Consumers want phone orientation/motion on a server without implementing sensor fusion or quaternion math.

## Scope
- Hexagonal monorepo (npm workspaces): `@mpu-movil/core`, `@mpu-movil/client`, `@mpu-movil/server`, examples.
- Rotation via sensor fusion (Madgwick default, Complementary alternative).
- Relative motion only (linear accel, velocity, displacement with ZUPT, stationary flag). No absolute position.
- Browser providers (DeviceMotion, Generic Sensor API); WebSocket transport; JSON + binary codecs.

## Constraints
- TypeScript strict, ESM, zero runtime deps in core; `ws` on server only.
- Generated artifacts in English.
- pnpm unavailable → npm workspaces (deviation from plan, structure unchanged).

## TDD
- Mode: Strict TDD enabled (source: user global config "Strict TDD Mode: enabled").
- Runner: vitest (`npm test` → `vitest run`).

## Delivery
- Strategy: ask-on-risk. Forecast > 400 authored lines → chain strategy asked before slicing PRs.
- Branch: `feat/pose-tracking`.

## Tasks
- [x] T1 Monorepo scaffold (npm workspaces, tsconfig base, tsup, vitest) — route: delegated
- [ ] T2 core: Vector3/Quaternion math + tests — route: delegated
- [ ] T3 core: ports + PoseFrame protocol + validation + JSON/Binary codecs — route: delegated
- [ ] T4 client: Madgwick + Complementary filters — route: delegated
- [ ] T5 client: ZuptMotionEstimator — route: delegated
- [ ] T6 client: browser sensor providers — route: delegated
- [ ] T7 client: PoseTracker + WebSocket transport + factory — route: delegated
- [ ] T8 server: PoseServer + Pose read-model + ws transport — route: delegated
- [ ] T9 Integration test client→server — route: delegated
- [x] T10 Examples + README — route: delegated

Route evidence: every task touches 2+ non-trivial files → writer trigger → delegated writer.

## Acceptance criteria
- `npm test`, `npm run build`, `npm run typecheck` pass at root.
- Integration test: fake provider scripted rotation → server Pose with matching euler/forward.

## Progress / Evidence
(none yet)

## Next step
T1–T3 (core foundation).
