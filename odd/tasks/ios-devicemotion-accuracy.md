# Feature: ios-devicemotion-accuracy

Objective: make iPhone orientation tracking as accurate as Android, proven end to end on this Mac by simulating an iPhone.
Branch: `fix/ios-devicemotion-axes`, based on `feat/pose-tracking` (L13). Delivery: ask-on-risk → user chose single PR (push branch, one PR into main). Test runners: vitest (`npm test`), Playwright (`npm run test:e2e`).

## Specs

- **S1** — "do E2E simulating and iphone here" on the Mac. Acceptance: a Playwright test drives the real demo page in an emulated iPhone (WebKit, iOS user agent) with iOS-format `devicemotion` events, and checks the poses the real Node server delivers against ground truth. An Android (Chromium) control runs the same script.
- **S2** — "iphone positioning is connected to computer is not accurate. Android one it is do it fix it". Acceptance: with iOS-format input, the orientation reaching the server stays within the same tolerance as Android (simulation < 3° worst case; E2E < 4° after each movement). Android behaviour is unchanged.
- **S3** — "then git push back". Acceptance: the commits are pushed to `origin` once checks pass (the push target is the user's call under ask-on-risk).
- Assumption (A1): "positioning" means the phone's orientation shown on the PC viewer. This branch (`feat/pose-tracking`) is rotation-only: displacement estimation was removed in `a6c233b`.

## Tasks

| ID | Specs | Route | Status | Evidence |
| --- | --- | --- | --- | --- |
| T1 | S2 | inline (one understood change; no writer trigger) | done | RED: iOS simulation 113.6° off vs Android passing; GREEN: 183/183 vitest on `feat/pose-tracking`, typecheck clean. Commit `8df7e7f` (was `b4c9f12` on main); RDD assess: medium, `under_budget` (pending in slice) |
| T2 | S1, S2 | inline (depends on T1; no writer trigger) | done | Real iOS Simulator Safari 18.4: before fix 180/155.3/178.6/111.8/108.1°, after fix ≤ 0.08° (2/2 runs). Android Chromium ≤ 0.15° (3/3 + 2/2 runs). Playwright WebKit project not run: browser download stalled twice at 81 MB. Risk: item 5 (new devDependency) → independent verifier ran (L10). Commit `bd31159` (was `d33f1e2` on main) |
| T3 | S3 | inline | done | `fix/ios-devicemotion-axes` rebased onto `feat/pose-tracking`, force-pushed with lease; PR https://github.com/fer1994ly/MPU_MOVIL/pull/2 retargeted to `feat/pose-tracking` |

Forecast: about 470 authored changed lines (T1 ≈ 300 incl. tests and simulator, T2 ≈ 170) → over 400 → ask-on-risk applies at publish time.

## Log

- **L1** (2026-11-17, user): "now you have a MAC do E2E simulating and iphone here as iphone positioning is connected to computer is not accurate. Android one it is do it fix it then git push back"
- **L2** (2026-11-17, user): "you must do it with this gentle ai https://github.com/Gentleman-Programming/gentle-ai" — then "use gentle ai ODD to perform this task". gentle-ai 4.5.0 installed via Homebrew; skills installed at workspace scope (`.claude/`, not committed).
- **L3** Late tracking: this document was created after T1's RED test and fix, because the ODD request (L2) arrived mid-task. The RED evidence was observed before the fix.
- **L4** Root cause (verified in WebKit main): `WebCoreMotionManager.mm` passes CoreMotion values unchanged — `totalAccel.x * kGravity` (no negation; flat screen-up reads z = −9.81, the spec says +9.81) and `rad2deg(rotationRate.x), rad2deg(rotationRate.y), rad2deg(rotationRate.z)` into `DeviceMotionData::RotationRate::create(alpha, beta, gamma)`. So on iOS alpha/beta/gamma are the X/Y/Z rates, while the spec (and Android) uses Z/X/Y. `DeviceMotionProvider` assumed the spec: on iPhone the gyro axes were permuted and gravity was inverted, so Madgwick fought the accelerometer. Android uses `GenericSensorProvider` (spec-correct), which is why it looked fine.
- **L5** Fix: `DeviceMotionProvider` gains `convention: 'auto' | 'w3c' | 'ios'`. `'auto'` picks `'ios'` on iPhone/iPad/iPod (including iPadOS desktop mode: Mac UA with touch); every iOS browser is WebKit. `createBrowserTracker` forwards `deviceMotionConvention`.
- **L6** Engram mirror `odd/ios-devicemotion-accuracy/tasks`: pending (Engram not installed on this machine).
- **L7** (2026-11-17, user): "you need to us vscode as you are in a mac and test it yourself" — read as Xcode's iOS Simulator (Xcode 16.4, iPhone 16 Pro, iOS 18.4). Added the `iphone-simulator` E2E project: real Mobile Safari driven by `safaridriver`; motion events injected (the Simulator has no sensors), the iOS permission prompt is answered by stubbing `DeviceMotionEvent.requestPermission`.
- **L8** Simulator findings: safaridriver's Element Click never reaches page listeners on the iOS Simulator, so the test taps in-page; and it must wait for the demo script to attach handlers (URL field filled) or the tap is lost.
- **L9** Before/after on the real Simulator, per step (flat, tilt 60°, roll 45°, turn 90°, tilt back 30°): main = 180 / 155.28 / 178.61 / 111.82 / 108.07°; fix = 0 / 0.08 / 0.08 / 0.02 / 0.06°. Android control (Chromium, W3C): 0 / 0.03 / 0.06 / 0.18 / 0.08°.
- **L10** Independent verifier (Risk item 5): S2 met; S1 blocked by an E2E harness flaw: the viewer relay broadcasts every phone, and a real phone (192.168.1.34) streaming at the same time made android-chrome fail 3/3. Fixed: the viewer keeps poses per device, ignores devices already streaming before Start (after a 1 s listen), and each check waits for a pose newer than its slice. Also pinned `@playwright/test` to exact `1.56.1` and documented `npx playwright install webkit chromium`. Re-run with the real phone still streaming: iphone-simulator 2/2, android-chrome 3/3 + 2/2 pass. Not fixed (advisory): the `'ios'` mapping is not tied to an iOS version; the `'w3c'` override is documented.
- **L11** T2 committed as `d33f1e2`. RDD assess of the slice main..d33f1e2 (untracked `.claude/` excluded): medium, `review_due: false`, `under_budget` (707 changed lines). No RDD review started.
- **L12** Delivery: single PR #2 (user choice). Open checks: Playwright WebKit project not run (download stalled); no physical-iPhone test yet. Next step: user tests on a real iPhone, then merges PR #2.
- **L13** (2026-11-17, user): "Everything you did you did it from main feature but you should have done it from feat/pose-traking branch from github" — `feat/pose-tracking` = main + 8 commits (displacement removed, protocol v2, magnetometer added then reverted). Rebased the 3 commits onto `origin/feat/pose-tracking` (`7a44904`); one README conflict (API table: kept the branch's rotation-only rows, added the `deviceMotionConvention` notes). Backup of the old branch: local `backup/ios-fix-on-main`. A1 updated (no displacement on this branch). Re-verified on the new base: 183/183 vitest, typecheck clean; demo servers restarted (protocol v2). Real iOS Simulator before fix (client src from `feat/pose-tracking`): 180 / 155.09 / 178.61 / 111.76 / 108.26°; after: ≤ 0.18° (2/2). Android Chromium ≤ 0.18° (2/2).
