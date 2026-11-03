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
- [x] T2 core: Vector3/Quaternion math + tests — route: delegated
- [x] T3 core: ports + PoseFrame protocol + validation + JSON/Binary codecs — route: delegated
- [x] T3b core: codec hardening from review advisories (float32 overflow check in BinaryCodec, lone-surrogate deviceId, fatal UTF-8 decode in JsonCodec) — route: delegated
- [x] T4 client: Madgwick + Complementary filters — route: delegated
- [x] T5 client: ZuptMotionEstimator — route: delegated
- [x] T6 client: browser sensor providers — route: delegated
- [x] T7 client: PoseTracker + WebSocket transport + factory — route: delegated
- [x] T8 server: PoseServer + Pose read-model + ws transport — route: delegated
- [x] T9 Integration test client→server — route: delegated
- [x] T10 Examples + README — route: delegated

Route evidence: every task touches 2+ non-trivial files → writer trigger → delegated writer.

## Acceptance criteria
- `npm test`, `npm run build`, `npm run typecheck` pass at root.
- Integration test: fake provider scripted rotation → server Pose with matching euler/forward.

## Progress / Evidence
- T1 0864aef chore: scaffold npm workspaces monorepo
- T2 170a402 feat(core): add vector and quaternion math (25 tests)
- T3 29cde62 feat(core): add ports, pose frame protocol and codecs (30 tests; 55 total)
- T3b 61dc417 fix(core): harden binary and json codecs (3 tests; 58 core)
- T4 bd420fd feat(client): add madgwick and complementary filters (16 tests)
- T5 8fef2b3 feat(client): add zupt motion estimator (10 tests)
- T6 9379d11 feat(client): add devicemotion and generic sensor providers (14 tests)
- T7 36c6b00 feat(client): add pose tracker, websocket transport and browser factory (26 tests; 124 total)

- T8 6541cad feat(server): add pose server, pose read-model and ws transport (45 tests; 169 total)
- T9 6ee6329 test: add client-server integration tests (5 tests; mutation check: reversed gyro makes 4/5 fail)
- T10 4ed2971 docs: add examples and readme (3 cube-matrix tests; 177 total; browser-demo build OK; node-server smoke-run OK)

- Review slice 1 (0864aef..84b3ad5): medium, granted, reliability lens → approved, acknowledged (authority burned). Reviewed boundary = 84b3ad5. Advisories → T3b.

- Review slice 2 (84b3ad5..d83a6c0): medium, consent declined by user (candidate-scoped). Verification of record: writer self-check (124 tests, build, typecheck) + parent spot check npm test 124 passed. Next base = d83a6c0.

- Review slice 3 (109a63a..90a9582): medium, consent declined by user. Verification of record: writer self-check (177 tests, build, typecheck, demo build) + parent spot check npm test 177 passed.

## Next step
All tasks done. Pending (user decisions): real-phone manual test of browser demo; push/PR.
