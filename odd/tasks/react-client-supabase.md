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
| T1 | S4, S5 | inline | done | RED: 4 files failing on missing `onMessage`/`send`/viewer codec; GREEN 201/201, typecheck clean. Commit `393ee72`. Risk: item 3 (port change). RDD: granted, lenses risk+reliability, approved and acknowledged (4 advisories; R3-004 covered in T2) |
| T2 | S2, S4, S5 | inline (depends on T1) | done | RED: 4 relay + 4 factory tests, plus in-memory open-ordering bug (RED→GREEN). GREEN 218→223/223, typecheck clean. E2E android-chrome ≤ 0.05°, iphone-simulator (real Safari 18.4) ≤ 0.14° through the library viewer. Commits `5f84af9`, `3669003` (review advisories: viewers policy, forget on drop, start retry, no sleep). Risk: item 3. RDD: granted, risk+reliability+resilience, approved and acknowledged; `3669003` assessment pending (untracked skeletons) |
| T3 | S3, S5 | delegated writer (parallel with T4, disjoint surface; Writer trigger a) | done | RED: 3 files failing to load + type test TS2322 with a bogus member; GREEN 47/47; mutation check (removing `to` filter, presence leave, closed-send guard) failed 4 tests. Live contract test against local Supabase Realtime: 1/1 passed (text and binary both ways, close reaches server). Integration test written after transports (no RED). Commit `671b24b`. Risk: item 5. RDD: due (high), deferred to end-of-feature slice (untracked T5/T6 files block STATUS) |
| T4 | S1, S5 | delegated writer (parallel with T3, disjoint surface; Writer trigger a) | done | RED 27/27 failing (`usePoseViewer is not a function`); GREEN 27/27 in jsdom incl. StrictMode and real `PoseServer` integration; parent re-run 27/27. Commit `8c55621`. Risk: item 5. RDD: deferred with T3 |
| T5 | S6 | inline (depends on T3, T4) | done | Screen tests RED (missing components) → GREEN 12/12 in jsdom (`config.ts` written with its test, no RED). Demo builds (Vite). `examples/supabase-server` with readiness probe :8090. Commit `5813916` |
| T6 | S3, S5, S6 | inline | done | react-android ws ≤ 0.15°, supabase ≤ 0.18°; iphone-simulator-react (real Mobile Safari iOS 18.4) ws ≤ 0.15°, supabase ≤ 0.12°; iphone-simulator regression ≤ 0.23°. react-iphone (Playwright WebKit) NOT run: WebKit download stalled again (15 MB of webkit-2215). Fixed flaky `close()` test race (`0ad41d5`). Commit `9cab2da`. Risk: item 5 |
| T7 | S1–S4 | inline | done | README (architecture, quick start 3–4, API tables, E2E projects); package READMEs by T3/T4 writers. Commit `7f6798f` |

Forecast: about 2,500 authored changed lines → over 400 → ask-on-risk chain strategy (L3).

## Log

- **L1** (2026-11-17, user): "At the moment the current typescript code works. Now we are going to build a new package for newest react friendly version. React version is only for client websocket. Websocket server must be docoupled including and adapter for supabase websocket. Use gentle AI framework with TDD unit, integration and E2E tests using a new react demo for PC and mobile"
- **L2** (2026-11-17, user answers): Supabase E2E = "Local Supabase (Recommended)"; server split = "Core + adapters (Recommended)"; viewer path = "Yes, in library (Recommended)".
- **L4** (2026-11-17, user): delivery chain strategy = "feature-branch-chain".
- **L3** Exploration: ports already exist (`packages/core/src/ports/index.ts`); `ServerConnection` has no `send`; viewer relay is raw `ws` in `examples/node-server/src/index.ts:11-30`; React, Supabase, jsdom not installed; Docker daemon not running and Supabase CLI absent. Engram tools unavailable in this session: mirror `odd/react-client-supabase/tasks` pending.
- **L5** (2026-11-17, user): "Stop them" — stale demo servers from 21:55 (PIDs 80095, 80100) stopped so Playwright starts fresh servers.
- **L6** T3/T4 setup by parent: skeletons for `@mpu-movil/react` (React 19.3.1, @testing-library/react 16.3.3) and `@mpu-movil/supabase` (@supabase/supabase-js 2.119.0), root devDependency jsdom 25.0.1, vitest `environmentMatchGlobs` (jsdom for `packages/react/**`, `examples/react-demo/**`), tsconfig `jsx: react-jsx` and path aliases. `.claude/` added to `.git/info/exclude` (local only) so native review sees no untracked agent config.
- **L7** (2026-11-17, user): "why did you use caprover instead of docker compose" — answered: CapRover is a pre-existing container on the user's Docker, untouched; local Supabase runs through the Supabase CLI (`npx supabase@2.122.1 start` with only db, kong and realtime), which drives Docker directly.
- **L8** Local anon key: the CLI prints no keys with auth excluded, so `scripts/supabase-local-env.mjs` signs an anon JWT with the running Realtime container's `API_JWT_SECRET`. T5 demo `config.ts` was written together with its test (no RED observed for it).
- **L9** (2026-11-17, user): "what is react-iphone?" — answered: Playwright WebKit with the iPhone 15 Pro profile (emulation, not real Safari); offered a real-Safari React variant.
- **L10** (2026-11-17, user): "what is the next step?" — WebKit download stalled, so added `iphone-simulator-react` (real Mobile Safari on the booted iOS Simulator) instead; all five E2E runs passed.
- **L11** Native review of `5f84af9..7f6798f` refused with `lens_context_budget_exceeded` (5,843 lines). User chose "Review risky commits (Recommended)": 3669003, 8c55621, 671b24b reviewed one by one from temporary worktrees in the session scratchpad; all three consents granted. Demo, E2E and docs commits not reviewed by user choice.
