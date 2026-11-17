# Feature: react-client-supabase

Objective: React-friendly client package, a transport-agnostic server with `ws` and Supabase Realtime adapters, a library-owned viewer path, and a new React demo for PC and mobile.
Branch: `feat/react-supabase`, based on `fix/ios-devicemotion-axes` (`3b1a3d2`). Delivery: ask-on-risk (forecast exceeds 400 lines, chain strategy asked at L3). Test runners: vitest (`npm test`, jsdom per React test file), Playwright (`npm run test:e2e`).

## Specs

- **S1** — "build a new package for newest react friendly version. React version is only for client websocket". Acceptance: new `@mpu-movil/react` (React 19 peer dependency) exposes hooks for the phone side (`usePoseTracker`) and the PC side (`usePoseViewer`), wrapping the existing client library; unit tests run in jsdom.
- **S2** — "Websocket server must be docoupled". Acceptance (L2 choice "Core + adapters"): `@mpu-movil/server` has no `ws` dependency; new `@mpu-movil/server-ws` holds `WsServerTransport` and `createPoseServer`. Breaking change, documented.
- **S3** — "including and adapter for supabase websocket". Acceptance: new `@mpu-movil/supabase` with client and server transports over Supabase Realtime broadcast channels implementing the core ports, so `PoseServer`, the tracker and the viewer run unchanged over it. E2E against local Supabase (L2 choice "Local Supabase": Supabase CLI + Docker); skipped when local Supabase is not running.
- **S4** — Viewer path in the library (L2 choice "Yes, in library"): versioned viewer message in core, `send` on server connections and receive on client transports, viewer relay inside `PoseServer`, `PoseViewer` in the client. The example's hand-written relay is replaced; the existing browser demo and its E2E keep working.
- **S5** — "Use gentle AI framework with TDD unit, integration and E2E tests". Acceptance: RED observed before each behaviour; unit tests per package, integration tests tracker→server→viewer over in-memory and fake Supabase, Playwright E2E.
- **S6** — "using a new react demo for PC and mobile". Acceptance: new `examples/react-demo` (Vite + React): PC shows the viewer (QR code + cube), phone shows the tracker; backend selectable `ws` or `supabase`; E2E drives it as iPhone and Android.
- Assumption (A1): the existing vanilla `examples/browser-demo` stays, migrated onto the library viewer.

## Tasks

| ID | Specs | Route | Status | Evidence |
| --- | --- | --- | --- | --- |
| T1 | S4, S5 | inline | pending | core viewer protocol + port changes (`ClientTransport.onMessage`, `ServerConnection.send`); in-memory and ws adapters. Risk: item 3 (port change) |
| T2 | S2, S4, S5 | inline (depends on T1) | pending | viewer relay in `PoseServer`; `PoseViewer` client; split `@mpu-movil/server-ws`; migrate node-server + browser-demo; existing E2E green. Risk: item 3 |
| T3 | S3, S5 | delegated writer (parallel with T4, disjoint surface) | pending | `@mpu-movil/supabase` + fake realtime + integration. Risk: item 5 (new dependency) |
| T4 | S1, S5 | delegated writer (parallel with T3, disjoint surface) | pending | `@mpu-movil/react` hooks + jsdom tests. Risk: item 5 |
| T5 | S6 | inline (depends on T3, T4) | pending | `examples/react-demo` + Supabase server example |
| T6 | S3, S5, S6 | inline | pending | Playwright: React demo over ws (iPhone, Android) and over local Supabase. Risk: item 5 (Supabase CLI config) |
| T7 | S1–S4 | inline | pending | README + package docs |

Forecast: about 2,500 authored changed lines → over 400 → ask-on-risk chain strategy (L3).

## Log

- **L1** (2026-11-17, user): "At the moment the current typescript code works. Now we are going to build a new package for newest react friendly version. React version is only for client websocket. Websocket server must be docoupled including and adapter for supabase websocket. Use gentle AI framework with TDD unit, integration and E2E tests using a new react demo for PC and mobile"
- **L2** (2026-11-17, user answers): Supabase E2E = "Local Supabase (Recommended)"; server split = "Core + adapters (Recommended)"; viewer path = "Yes, in library (Recommended)".
- **L4** (2026-11-17, user): delivery chain strategy = "feature-branch-chain".
- **L3** Exploration: ports already exist (`packages/core/src/ports/index.ts`); `ServerConnection` has no `send`; viewer relay is raw `ws` in `examples/node-server/src/index.ts:11-30`; React, Supabase, jsdom not installed; Docker daemon not running and Supabase CLI absent. Engram tools unavailable in this session: mirror `odd/react-client-supabase/tasks` pending.
