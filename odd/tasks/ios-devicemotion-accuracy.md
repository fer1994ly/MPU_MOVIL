# Feature: ios-devicemotion-accuracy

Objective: make iPhone orientation tracking as accurate as Android, proven end to end on this Mac by simulating an iPhone.
Branch: `fix/ios-devicemotion-axes`. Delivery: ask-on-risk. Test runners: vitest (`npm test`), Playwright (`npm run test:e2e`).

## Specs

- **S1** — "do E2E simulating and iphone here" on the Mac. Acceptance: a Playwright test drives the real demo page in an emulated iPhone (WebKit, iOS user agent) with iOS-format `devicemotion` events, and checks the poses the real Node server delivers against ground truth. An Android (Chromium) control runs the same script.
- **S2** — "iphone positioning is connected to computer is not accurate. Android one it is do it fix it". Acceptance: with iOS-format input, the orientation reaching the server stays within the same tolerance as Android (simulation < 3° worst case; E2E < 4° after each movement). Android behaviour is unchanged.
- **S3** — "then git push back". Acceptance: the commits are pushed to `origin` once checks pass (the push target is the user's call under ask-on-risk).
- Assumption (A1): "positioning" means the phone's orientation shown on the PC viewer. This branch (`feat/pose-tracking`) is rotation-only: displacement estimation was removed in `a6c233b`.

## Tasks

| ID | Specs | Route | Status | Evidence |
| --- | --- | --- | --- | --- |
| T1 | S2 | inline (one understood change; no writer trigger) | done | RED: iOS simulation 113.6° off vs Android passing; GREEN: 193/193 vitest, typecheck clean. Commit: _pending_ |
| T2 | S1 | inline (depends on T1; no writer trigger) | in progress | Commit: _pending_ |
| T3 | S3 | inline | pending | Push after the user picks a target |

Forecast: about 470 authored changed lines (T1 ≈ 300 incl. tests and simulator, T2 ≈ 170) → over 400 → ask-on-risk applies at publish time.

## Log

- **L1** (2026-11-17, user): "now you have a MAC do E2E simulating and iphone here as iphone positioning is connected to computer is not accurate. Android one it is do it fix it then git push back"
- **L2** (2026-11-17, user): "you must do it with this gentle ai https://github.com/Gentleman-Programming/gentle-ai" — then "use gentle ai ODD to perform this task". gentle-ai 4.5.0 installed via Homebrew; skills installed at workspace scope (`.claude/`, not committed).
- **L3** Late tracking: this document was created after T1's RED test and fix, because the ODD request (L2) arrived mid-task. The RED evidence was observed before the fix.
- **L4** Root cause (verified in WebKit main): `WebCoreMotionManager.mm` passes CoreMotion values unchanged — `totalAccel.x * kGravity` (no negation; flat screen-up reads z = −9.81, the spec says +9.81) and `rad2deg(rotationRate.x), rad2deg(rotationRate.y), rad2deg(rotationRate.z)` into `DeviceMotionData::RotationRate::create(alpha, beta, gamma)`. So on iOS alpha/beta/gamma are the X/Y/Z rates, while the spec (and Android) uses Z/X/Y. `DeviceMotionProvider` assumed the spec: on iPhone the gyro axes were permuted and gravity was inverted, so Madgwick fought the accelerometer. Android uses `GenericSensorProvider` (spec-correct), which is why it looked fine.
- **L5** Fix: `DeviceMotionProvider` gains `convention: 'auto' | 'w3c' | 'ios'`. `'auto'` picks `'ios'` on iPhone/iPad/iPod (including iPadOS desktop mode: Mac UA with touch); every iOS browser is WebKit. `createBrowserTracker` forwards `deviceMotionConvention`.
- **L6** Engram mirror `odd/ios-devicemotion-accuracy/tasks`: pending (Engram not installed on this machine).
