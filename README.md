# sora strings ☁︎ an air harp under the moon

A browser air harp you play with your hands. Pinch with both hands to stretch a glowing string through the air, let go to leave it hanging there, then sweep a fingertip through it to pluck a note. It's set on a pixel-art rooftop at night: when someone walks into frame, the scene wakes up, a sleepy cloud-sheep greets them, and they appear in the scene as a pixel-art spirit. There's a **💅 Yassify** mode for when you want hearts, glitter, a crown and a bit of praise.

![sora strings](docs/screenshot.png)

This is a clean-room project inspired by the [Sonic Deadhorse reel](https://www.instagram.com/sonicdeadhorse/reel/Df6dCTnMZkX/) (鄭各均 / @sonicdeadhorse). The original was built in TouchDesigner. This repo uses none of its footage, audio, code or assets. See [PRD.md](PRD.md) for what was observed in the reel and what was inferred, the v1 scope, the gesture state machine, the coordinate transforms, the pitch mapping and the acceptance criteria.

**Stack:** TypeScript · Vite · MediaPipe Hand Landmarker (+ Selfie Segmenter) · Canvas 2D · native Web Audio (Karplus–Strong) · Vitest · Playwright. No server, no accounts, no SDK uploads, no microphone.

## Quick start

```bash
npm ci          # locked install; postinstall copies the MediaPipe WASM into public/
npm run dev     # http://localhost:5173
```

Click **♪ Start instrument**. You can play straight away with the mouse or trackpad on the sample lyre. Click **📷 Wake camera** to play with your hands. The camera needs `localhost` or HTTPS.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server |
| `npm run build` / `npm run preview` | Typecheck, production build, serve on :4173 |
| `npm test` | Vitest unit and fixture tests: geometry, transforms, pitch, instrument, gesture fixtures, KS tuning |
| `npm run smoke` | Playwright smoke test: load → start → one swipe = exactly one pluck, heard and seen |
| `npm run test:e2e` | All Playwright specs: pointer, privacy, keyboard, bounds and synthetic replay |
| `npm run test:model` | **Model in the loop** (informational in CI: GPU-less runners are too slow): builds fake-webcam clips from generated hand photos (needs `ffmpeg`), then runs the real MediaPipe model in Chromium |
| `npm run demo:capture -- --seconds 60 [--chrome] [--yass]` | **Real-device capture:** headed browser, real webcam, records `demo/raw/*.webm` and a telemetry log `demo/session-*.json` |

## How to play

| Gesture | Effect |
| --- | --- |
| Pinch with **both** hands, pull apart | Stretches a new string between the pinches, with a live note preview |
| Let go (either hand) | Leaves the string where it is. Its pitch comes from its length (shorter = higher), snapped to the chosen scale |
| Pinch **one** hand on a string's end | Grabs that end. Drag it and let go to re-tune. The other end stays fixed |
| Sweep an open fingertip through a string | Plucks it. A fast sweep across several strings strums them in order |
| Hands leave the frame | Any draft or edit is cancelled. Losing tracking never creates a string or plays a note |

Mouse and keyboard: **Play** mode (drag across strings), **Draw** mode (drag to create, drag an end to move it; Shift-drag also draws while in Play mode), keys `1`–`9` pluck strings, `Z` undo, `X` clear, `M` mute, `Y` yassify, `R` reduced motion, `K` hand skeleton, `C` camera, `V` camera look, `Esc` cancel.

**Scale and range** (toolbar `🎼` button or `S`, then `◀ ▶` or `[` `]`): choose **Pentatonic** (C D E G A, the default, where nothing clashes), **Major** (adds F and B), **Minor pent** or **Chromatic** (all 12 notes). Shift the 3-octave window from C3–C6 down to **C2–C5** or **C1–C4**, or up to C4–C7. Existing strings re-tune in place. Low notes get a small level boost, but laptop speakers can barely reproduce C1–C2, so use headphones for those.

**Camera look** (toolbar button or `V`): **👾 Pixel** draws you as a dithered pixel-art spirit (the default). **✨ Smooth** shows the real, unpixelated camera image with a soft pastel grade, cut out by the person mask and lit with a glowing rim. **📷 Plain** shows the camera feed as-is, with no mask.

## How it works

```
camera (rVFC) ─▶ HandTracker (MediaPipe, ≤30 Hz, one inference in flight) ─▶ HandFrame
                                                                               │
pointer / keys ───────────────────────────────┐                                ▼
                                              ▼                         GestureEngine
                               Instrument (strings in image space,   (identity, One-Euro,
                               swept crossings, dead band, cooldown,  pinch hysteresis,
                               strum order) ──▶ PluckEvent ──┬──▶ AudioEngine (KS voices ≤12, reverb, limiter)
                                                             └──▶ Renderer   (bend, pulses, sparks ≤180)
```

- `src/core/`: pure, framework-free geometry, the single `ViewTransform` (mirror, cover/contain letterboxing and its exact inverse), pitch, and the instrument.
- `src/input/gestures.ts`: the gesture state machine (Idle → Draft → Commit/Cancel → Rearm, plus Edit). Its stale-frame threshold adapts to the tracker's measured frame rate, so slow devices still work.
- `src/audio/`: Karplus–Strong buffers rendered in JS and cached per note. This avoids the 128-sample `DelayNode` feedback limit without needing an AudioWorklet. Tuning is unit-tested to within 15 cents across C3–C6.
- `src/render/`: the Canvas 2D scene. The webcam is drawn as a palette-mapped, dithered pixel silhouette using the selfie mask, with a rim light.
- `src/fixtures/synthetic.ts`: deterministic hand traces covering a draft commit, a lost hand mid-draft, reacquiring a hand without a phantom note, a fast leap, same-side jitter, an ordered strum, simultaneous hits, an endpoint edit and a zero-length draft.

## Verification status (honest)

| Area | Status | Evidence |
| --- | --- | --- |
| Geometry, transforms, pitch, instrument logic | ✅ Verified (synthetic) | 62 Vitest tests |
| Gesture state machine | ✅ Verified on **synthetic** traces | Fixture tests in Vitest, plus in-browser replay in Playwright |
| Pointer instrument, privacy, keyboard path, resource caps | ✅ Verified in headless Chromium | Playwright e2e |
| Real MediaPipe model → gestures → instrument | ✅ Pipeline verified using **generated hand photos** played through Chromium's fake camera: 2 hands found, a draft entered and then cancelled when the hands vanished, a sweep plucked strings | `npm run test:model`. These photos are AI-generated stills, **not a live person**, so this doesn't prove real tracking |
| KS synthesis tuning | ✅ Verified numerically | `tests/unit/ks.test.ts` (autocorrelation pitch) |
| **Live hand tracking on a real Mac webcam** | ⚠️ **Partly observed, A7 not yet measured** | One informal live session (11 Dec 2026, MacBook Pro camera, Chrome 158, GPU delegate): inference took about 7.9 ms and ran at 18 Hz; 1 two-hand draft gave 1 committed string; 48 plucks came from tracked fingertips; the person mask was found (about 29% coverage). There was no structured 10-attempt run, no video was recorded, and ghost/phantom counts weren't measured. `npm run demo:capture -- --chrome` records a proper run |
| **Audio during that live session** | ❌ **Silent, bug found and fixed** | The page was started by script, so the AudioContext stayed suspended and all 48 plucks were dropped. Audio now unlocks on any click, key or tap anywhere, and a "sound is asleep" pill shows until it does. Regression test: `tests/e2e/audio-unlock.spec.ts` |
| **Gesture → audio latency p95 < 80 ms (A8)** | ❌ Not verified on device | `__sora.stats().latency` measures it. Headless Chromium has no GPU and ran inference at about 6 Hz, so it isn't representative |
| How it actually sounds and looks to a person | ⚠️ Only partly checked | I checked the visuals from screenshots. I haven't listened to the audio: the tests only prove it is scheduled and in tune |
| Ten-minute soak test | ❌ Not run | Caps are enforced in code and stress-tested in Vitest |

**Synthetic tests and screenshots are not proof of real hand tracking.** The one thing that would close A7/A8 is a recorded live session: run `npm run demo:capture`, and the JSON log reports `samplesWithHands`, `commits`, `plucks` and latency.

## Privacy

- The camera stays off until you click. Stopping it, hiding the tab or leaving the page stops every track. `getUserMedia` is always called with `audio: false`.
- No frames, landmarks or masks are stored or sent. The presence thumbnail (32×24) and the person mask live in memory and are overwritten every frame.
- The models and WASM are served from this origin, and the CSP sets `connect-src 'self'`. A Playwright test checks that no requests go out while you play.
- Only UI preferences go to `localStorage`.
- `demo:capture` is the one thing that writes video, and only when you run it yourself.

## Assets and licences

- Code: MIT.
- `public/assets/bg.webp`, `mascot*.webp` and `tests/fixtures/media/*.jpg` are original images generated for this project with an image model (via the Codex CLI), from prompts that ask for no existing franchise, character or artist. The magenta key was removed with ffmpeg.
- The reverb impulse response, the pluck synthesis and all particles are procedural.
- `public/mediapipe/hand_landmarker.task` and `selfie_segmenter.tflite` come from Google MediaPipe (Apache-2.0). See [public/mediapipe/NOTICE.md](public/mediapipe/NOTICE.md). The WASM is copied from `@mediapipe/tasks-vision` (Apache-2.0) at install time.
