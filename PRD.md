# sora-strings: PRD

A clean-room browser air harp. Pinch with both hands to stretch a glowing string through the air, let go to leave it hanging, then sweep a fingertip through it to pluck a note. It is set inside a pixel-art anime night scene that wakes up when someone walks in to play.

Inspiration: the Sonic Deadhorse reel (鄭各均 / @sonicdeadhorse, 18 Nov 2026) and the teardown and build plan in Notion: *Midair strings · Sonic Deadhorse reel teardown and Claude Code build plan*. This repo contains **no** footage, audio, code or assets from the reel or its creator. Every visual and audio asset is original: it is either drawn procedurally in code or generated for this project.

---

## 1. Observed vs inferred behaviour

**Evidence note.** I did not watch the reel myself in this build session, because Instagram needs a login. The "Observed" column comes from the frame-sampled teardown in Notion. Its author also says the original sound design and note mapping were never verified independently.

| Time | Observed (per teardown) | Inferred / our design decision |
| --- | --- | --- |
| 0:03–0:08 | Webcam view with a green skeleton and red joints. A pale string runs across the frame and has endpoint marks. | Tracked hands, strings and video must share **one** coordinate transform. The skeleton is an optional debug layer (off by default). |
| 0:11–0:15 | A fingertip crosses the string. The line bends and lights up, and short white sparks fly. A pinch then appears to move an endpoint. | A crossing is detected with a swept segment test. Each pluck plays one note, one bend and one burst of sparks. Grabbing an endpoint (pinch) and playing the string (sweep) are separate gestures. |
| 0:28–0:35 | Several cyan, yellow and pink strings stay in place while the hands move away. Some are diagonal and cross each other. Small ticks run along the strings. | Each string is its own object stored in camera-image space, with any angle allowed. We draw ticks along each string. |
| 0:49–1:00 | A pinch near one end moves it again and again while the other strings stay put. | Endpoint editing: one stable pinch near a single endpoint grabs it, and the opposite end stays fixed. |
| 1:03–1:07 | Several strings light up in quick succession, with brighter waves and sparks. | Strum ordering: crossings within one frame are sorted by sweep fraction, and voices can overlap. The idle look stays restrained. |
| Caption | TouchDesigner plus real-time hand tracking. String length changes pitch. | We use the browser stack instead, with shorter string = higher pitch on a pentatonic snap. The tuning choice is our own. |

Not disclosed (so everything here is our own invention): the tracking model, calibration, thresholds, synthesis, scale, graphics and node graph.

## 2. v1 scope

**In scope**
- A pointer instrument that works without a camera: draw mode, play mode, mute, clear, undo, plus keyboard shortcuts.
- A webcam mode on demand: MediaPipe Hand Landmarker (VIDEO mode, 2 hands), with the model and WASM served locally from the repo.
- Two-hand pinch to draw a string, release to commit, single-hand pinch to edit an endpoint, and fingertip sweeps to pluck or strum.
- Karplus–Strong plucked-string synthesis using native Web Audio: buffers are rendered in JS, with a filter for brightness, a generated-impulse reverb and a limiter.
- A Canvas 2D anime and pixel-art scene: a sky, a moon, sakura petals, lanterns, a chibi mascot, presence detection ("a performer approaches~") and an opt-in "yassify" mode.
- Reduced motion (follows the OS setting, with a toggle).
- Synthetic replay fixtures, Vitest unit tests, and a Playwright smoke test plus fixture e2e.

**Out of scope for v1 (explicit)**
- AR or world anchors. Strings are pinned to the **camera frame**, so if the camera moves, the strings stay put on screen.
- Depth or Z use. Landmark Z is ignored.
- Recording or exporting audio or video, sharing, accounts, any server, analytics or telemetry.
- Microphone access (`audio: false` always).
- MIDI or OSC output, custom or user-defined scales and tunings, and mobile-specific UX.
- AudioWorklet DSP. JS-rendered KS buffers are enough.
- Running the hand landmarker in a Worker (see §8). v1 runs it on the main thread with throttling.

## 3. Privacy

- The camera stays **off** until the user clicks "Wake the camera". Stopping it, or hiding or unloading the page, stops every track.
- `getUserMedia({ video: …, audio: false })` is called with no microphone, ever.
- Frames, thumbnails and landmarks are never stored, saved or sent. There are no network requests after load, and the model and WASM come from same-origin `/mediapipe/`.
- Presence detection diffs a 32×24 greyscale thumbnail, which lives only in memory and is overwritten every frame.
- Only UI preferences go to `localStorage` (mute, reduced motion, yassify, skeleton). Strings stay in memory only.
- The CSP in `index.html` sets `connect-src 'self'`, so the page cannot upload anywhere.

## 4. Coordinate transforms

There are three spaces:

1. **Image space (I)**: normalised camera-frame coordinates `[0,1]²`, **un-mirrored**, exactly as MediaPipe reports landmarks. Strings are stored here.
2. **Aspect space (A)**: `I` scaled by the source aspect, `(x·w/h, y)`. All distances, lengths, dead-bands and speeds are measured here, so a diagonal is not distorted.
3. **Display space (D)**: CSS pixels on the canvas.

`ViewTransform { srcW, srcH, dstW, dstH, mirror, fit: 'cover' | 'contain' }`:
- `scale = fit==='cover' ? max(dstW/srcW, dstH/srcH) : min(…)`
- `offX = (dstW − srcW·scale)/2`, `offY = (dstH − srcH·scale)/2`
- `toDisplay(p) = ( offX + (mirror ? 1−p.x : p.x)·srcW·scale , offY + p.y·srcH·scale )`
- `toImage(d)` is the exact inverse. Pointer input goes through `toImage`, so pointer and hand use **one** authoritative transform.
- With no camera, there is a virtual 16:9 source (1280×720).
- On resize, only `dst*` changes and the stored image-space endpoints never move. A unit test checks the round trip within `1e-9`.

## 5. Gesture state machine

Input: `HandFrame { t, hands: { landmarks[21], handedness, score }[] }`, from the webcam or a replay fixture. Both go through the same pipeline.

Per hand (stable identity comes from nearest-wrist matching across frames, because the handedness label is ignored for identity since it flickers):
- One-Euro filter on landmarks 0, 4, 8 and 9 (min cutoff 1.2, beta 0.02).
- `palm = |L0 − L9|_A`, `gap = |L4 − L8|_A / palm`.
- Pinch hysteresis: close when `gap < 0.25` and open when `gap > 0.38`, with a change accepted after **2 consecutive frames**. These are tuning seeds.
- Pinch point = midpoint(L4, L8). Fingertip = L8.

Global states:

```
            both hands stably pinched, ≥ minDraftLen apart
  Idle ─────────────────────────────────────────────▶ Draft
   │  ▲                                                │ both release (deliberate)  → Commit (len ≥ minLen) → Rearm
   │  │                                                │ len < minLen at release    → Cancel                 → Rearm
   │  │                                                │ either hand lost / stale   → Cancel (never commit)  → Rearm
   │  └──────────── Rearm (wait until no hand pinched) ◀┘
   │
   │ exactly one hand stably pinched within grabRadius of exactly one endpoint
   ▼
  Edit ── release → commit endpoint (re-pitch) → Rearm
       ── hand lost → revert endpoint → Rearm
       ── second hand pinches → stays Edit (ignored)
```

- **Pending** (the first frames of a pinch) is the 2-frame hysteresis inside each hand's pinch detector.
- Plucks only come from fingertips of hands that are **not** pinched and not taking part in Draft or Edit.
- When a hand is lost or a frame is stale (gap > 150 ms), its fingertip history is cleared, so a reacquired hand cannot sweep from an old position and pluck by accident. That would be a phantom note.

Pointer mode uses the same instrument core: in Draw mode, drag to create and drag near an endpoint to edit; in Play mode, drag to sweep.

## 6. Pluck detection

For each fingertip *f* with previous position `p0` and current `p1` (in aspect space), and each string *s* = (a, b):
- Skip zero-length strings (< 1e-6).
- Use a segment–segment intersection that returns `t` (fraction along the sweep) and `u` (fraction along the string). Hits require `t ∈ [0,1]` and `u ∈ [0.02, 0.98]`, so the very ends do not count.
- Near-parallel sweeps (|cross| < 1e-9) are rejected as grazing.
- Minimum normal speed: the speed component perpendicular to the string must be at least **0.25 aspect-units/s**. Grazes are rejected.
- Re-arm: after a hit, the pair (*f*, *s*) has to move ≥ **0.012** away from the line on the far side, or wait out the cooldown, before it can hit again. On top of that, a **90 ms cooldown** per pair.
- All hits in a frame are sorted by `t`. Each gets a time offset `t·dt` that is clamped to ≥ 0 and scheduled at `ctx.currentTime + offset`, never in the past.
- Velocity = normal speed mapped to `[0.15, 1]`. Brightness = `1 − |u − 0.5|`, so a pluck nearer the middle sounds warmer and one nearer an end sounds brighter (bounded).
- One `PluckEvent { id, stringId, fingerId, at, velocity, u, midi }` goes to **both** the audio and the render engine.

## 7. Pitch mapping

- `rawMidi = 60 + 12·log2(L_ref / L)` with `L_ref = 0.6` aspect units.
- Clamped to a 3-octave window, `[48, 84]` by default, then snapped to the nearest note of the chosen scale. **C major pentatonic** (C D E G A) is the default; Major, Minor pentatonic and Chromatic are also available. An octave shift from −2 to +1 moves the window and middle C together (−1 → C2–C5, −2 → C1–C4).
- Pitch is fixed when a string is committed and again when an edit is committed. While a draft or edit is in progress, the previewed pitch uses **hysteresis**: the shown note only changes once `|rawMidi − currentMidi| > 0.6` semitones.
- String colour is based on pitch class (an original pastel palette).

## 8. Audio

- `AudioContext` is created or resumed only after an explicit "Start instrument" click. If it is suspended, the UI shows a hint, and the camera preview keeps working without audio.
- Voices: KS buffers rendered per MIDI note (cached, 2 s, decay tuned per note). Each pluck creates one `AudioBufferSourceNode` → lowpass `BiquadFilter` (brightness) → `GainNode` (velocity) → bus. These nodes are created only on an event, never per animation frame.
- Polyphony cap of **12**. The oldest voice is stolen with a 15 ms fade.
- Bus → dry + `ConvolverNode` (procedurally generated, decaying-noise impulse response) → `DynamicsCompressor` (limiter) → master gain (mute) → destination.
- Yassify mode layers a soft sine "sparkle" an octave up and makes the reverb wetter.

## 9. Rendering

- One full-screen Canvas 2D. DPR capped at 2. The camera video is drawn into the canvas with the same `ViewTransform`.
- Scene layers: a gradient sky, a pixel starfield, a moon, pixel clouds and a skyline silhouette, then the camera feed tinted with a duotone (a toggle shows the raw camera), then the strings and particles, then the mascot and UI.
- Strings: a thin ivory core, a tinted halo and ticks every ~4% of the length. A pluck gives a damped bend whose shape is `sin(πu)`-weighted and is zero at the anchors, two travelling pulses and a spark burst.
- The particle pool has a hard cap of **180**. Petals are capped at 40.
- Reduced motion: no sparks or petals. A pluck instead gives a short highlight with the same timing.
- Presence: frame-difference energy on the 32×24 thumbnail with hysteresis. States are `empty` → `approaching` (motion) → `performing` (hands tracked). The scene brightens, lanterns glow and the mascot reacts.

## 10. Performance guardrails

- At most one inference in flight. Inference runs at most once per new video frame (`requestVideoFrameCallback` when available) and is capped at ~30 Hz. Stale results are dropped.
- Caps: 12 strings (adding a 13th removes the oldest), 12 voices, 180 particles, 40 petals.
- Instrumentation: `window.__sora.stats` exposes the p50 and p95 of *landmark timestamp → audio scheduling call* for gesture plucks. That is a software latency proxy, **not** a measure of how long a physical touch takes to reach the speaker.

## 11. Measurable acceptance

| # | Criterion | How verified |
| --- | --- | --- |
| A1 | One clean pointer swipe across a string triggers exactly 1 pluck event. A graze (parallel), a swipe off the segment and same-side jitter trigger 0. | Vitest (geometry and instrument) plus Playwright (`__sora.events`) |
| A2 | Three arbitrary-angle strings can be created by pointer. Editing one endpoint leaves the other strings byte-identical. Resizing keeps image-space endpoints the same and display positions consistent. | Vitest plus Playwright |
| A3 | A replay fixture of a two-hand draft commits exactly 1 string. The fixture with a lost hand mid-draft commits 0 strings and 0 plucks. Reacquiring a hand on the far side gives 0 plucks. | Vitest (fixtures) |
| A4 | A single-frame sweep across 3 parallel strings gives 3 plucks in crossing order with non-decreasing scheduled times. Audio and render receive the same event IDs. | Vitest plus Playwright fixture replay |
| A5 | Bounded resources: voices ≤ 12, particles ≤ 180 and strings ≤ 12 under a 2000-pluck stress fixture. | Vitest |
| A6 | Privacy: the camera stays off until clicked, no microphone is requested, and there are no network requests after load. | Playwright (request log, `getUserMedia` spy) |
| A7 | Real Mac webcam: in 10 create attempts, at least 9 commit as intended. No ghost strings and no phantom notes. | **Manual, on real hardware.** See README "Verification status". |
| A8 | p95 gesture-frame → audio scheduling < 80 ms on the test Mac. | Manual run, with `__sora.stats` read out |
| A9 | Paths: permission denied, camera off, mirrored, one hand lost and keyboard-only all work. | Playwright (denied and keyboard) plus Vitest (mirror and loss) |

The README records what was verified on a real device and what was only verified synthetically. **Synthetic fixtures and screenshots do not prove real hand tracking.**
