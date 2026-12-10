import { AudioEngine } from './audio/engine';
import { Camera } from './camera';
import { type Vec2, dist } from './core/geometry';
import { Instrument, type PluckEvent } from './core/instrument';
import { OCTAVE_MAX, OCTAVE_MIN, SCALES, SCALE_ORDER, type ScaleName, hysteresisMidi, midiName, rangeFor } from './core/pitch';
import { VIRTUAL_SOURCE, ViewTransform } from './core/transform';
import { ALL_FIXTURES, type Fixture } from './fixtures/synthetic';
import { GestureEngine, type GestureEvent, type HandFrame } from './input/gestures';
import { type Presence, PresenceDetector } from './presence';
import { CAM_STYLES, type CamStyle, Renderer, type Settings, type ViewState } from './render/scene';
import { HandTracker } from './tracking/handTracker';
import { Segmenter } from './tracking/segmenter';

// ---------- state ----------
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('stage');
const renderer = new Renderer(canvas);
const audio = new AudioEngine();
const camera = new Camera();
const tracker = new HandTracker();
const presence = new PresenceDetector();
const segmenter = new Segmenter();

const PREFS_KEY = 'sora-strings:prefs';
const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Settings & { mirror: boolean; rawCam: boolean; scale: ScaleName; octave: number }>;
  } catch {
    return {};
  }
})();
const settings: Settings = {
  reducedMotion: saved.reducedMotion ?? prefersReduced,
  yassify: saved.yassify ?? false,
  skeleton: saved.skeleton ?? false,
  camStyle: CAM_STYLES.includes(saved.camStyle as CamStyle) ? (saved.camStyle as CamStyle) : saved.rawCam ? 'plain' : 'pixel',
  muted: saved.muted ?? false,
};
let mirror = saved.mirror ?? true;
const pitchPref = {
  scale: (SCALE_ORDER.includes(saved.scale as ScaleName) ? saved.scale : 'pentatonic') as ScaleName,
  octave: Math.max(OCTAVE_MIN, Math.min(OCTAVE_MAX, Math.round(Number(saved.octave ?? 0)) || 0)),
};
const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify({ ...settings, mirror, ...instrument.pitch }));

let transform = new ViewTransform({ ...VIRTUAL_SOURCE, dstW: window.innerWidth, dstH: window.innerHeight, mirror, fit: 'cover' });
const instrument = new Instrument(transform.aspect);
const gestures = new GestureEngine(instrument);
instrument.setPitch(pitchPref);
let mode: 'play' | 'draw' = 'play';
let pointerDraft: { a: Vec2; b: Vec2; midi: number } | null = null;
let pointerEdit: { id: number; which: 'a' | 'b'; original: Vec2; midi: number } | null = null;
let pointerDisplay: Vec2 | null = null;
let presenceState: Presence = 'empty';
let started = false;
let lastGesture: ReturnType<GestureEngine['process']> | null = null;
let replaying = false;
const debug = { forceSegment: new URLSearchParams(location.search).has('seg') };

// A small sample harp so there is something to strum immediately (pointer works without a camera).
function seedHarp(): void {
  // Five strings fanning out like a little lyre: longest (lowest) on the left.
  const lens = [0.62, 0.52, 0.44, 0.37, 0.31];
  lens.forEach((l, i) => {
    const x = 0.66 - i * 0.075; // image space is un-mirrored; the default view is mirrored, so this reads low -> high left to right
    const yMid = 0.5;
    instrument.addString({ x: x - 0.015, y: yMid - l / 2 }, { x: x + 0.015, y: yMid + l / 2 }, 0);
  });
}
seedHarp();

// ---------- events log (debug + tests) ----------
const log: { pluck: PluckEvent[]; gesture: GestureEvent[] } = { pluck: [], gesture: [] };
function handlePlucks(plucks: PluckEvent[]): void {
  for (const e of plucks) {
    const audible = audio.play(e);
    renderer.pluck(e, instrument.get(e.stringId), view());
    log.pluck.push({ ...e, ...(audible ? {} : {}) });
    if (log.pluck.length > 500) log.pluck.splice(0, 250);
  }
}
function handleGestureEvents(evs: GestureEvent[]): void {
  for (const e of evs) {
    log.gesture.push(e);
    if (e.type === 'commit') renderer.say(`ooh, a ${noteName(e.string.midi)} string ✧`);
    if (e.type === 'cancel' && e.reason === 'short') renderer.say('too tiny~ stretch it wider!');
  }
  if (log.gesture.length > 300) log.gesture.splice(0, 150);
}
const noteName = (m: number) => ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][m % 12];

// ---------- view ----------
function hint(): string {
  if (!started) return '';
  if (replaying) return 'replaying a synthetic trace ✧';
  if (!audio.started) return 'psst… tap anywhere so I can sing ♪';
  if (camera.status === 'on' && !tracker.ready) return tracker.error ? 'hand tracker failed to load :(' : 'waking up the hand tracker…';
  if (camera.status === 'on') {
    if (presenceState === 'empty') return 'zzz… come play with me~';
    if (presenceState === 'approaching') return 'ooh! a performer approaches ✧ show me your hands!';
    const st = gestures.state.kind;
    if (st === 'draft') return 'stretch… and let go to place it ♪';
    if (st === 'edit') return 'moving the end~ let go to set it';
    if (instrument.strings.length === 0) return 'pinch with BOTH hands to string the sky ♪';
    return 'sweep a fingertip through a string ♫';
  }
  if (camera.status === 'denied') return 'camera said no — you can still play with the mouse ♪';
  return mode === 'draw' ? 'drag to stretch a new string ✎' : 'drag across the strings to play ♪';
}

function view(): ViewState {
  const gs = gestures.state;
  let draft = pointerDraft;
  if (!draft && gs.kind === 'draft') draft = { a: gs.a, b: gs.b, midi: gs.midi };
  const editingId = pointerEdit?.id ?? (gs.kind === 'edit' ? gs.stringId : null);
  return {
    transform,
    strings: instrument.strings,
    draft,
    editingId,
    hands: lastGesture?.hands ?? [],
    presence: camera.status === 'on' || replaying ? presenceState : started ? 'approaching' : 'empty',
    video: camera.ready ? camera.video : null,
    mask: camera.ready && segmenter.ready ? segmenter.mask : null,
    settings,
    pointer: pointerDisplay,
    mode,
    hint: hint(),
  };
}

function updateTransform(): void {
  const src = camera.ready ? { srcW: camera.width, srcH: camera.height } : VIRTUAL_SOURCE;
  transform = new ViewTransform({ ...src, dstW: window.innerWidth, dstH: window.innerHeight, mirror, fit: 'cover' });
  instrument.setAspect(transform.aspect);
}

window.addEventListener('resize', () => {
  renderer.resize();
  updateTransform();
});

// ---------- render loop ----------
function loop(now: number): void {
  renderer.forget(new Set(instrument.strings.map((s) => s.id)));
  renderer.frame(now, view());
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- camera + tracking ----------
let stopFrames: (() => void) | null = null;
let presenceTick = 0;

function onCameraFrame(now: number): void {
  if (replaying) return;
  let frame: HandFrame | null = null;
  if (tracker.ready) frame = tracker.detect(camera.video, now);
  // The person mask is cheap (~250 KB model) but optional: run it on alternate frames, and skip it
  // entirely when hand inference is already slow on this device.
  const avgInfer = tracker.inferMs.length ? tracker.inferMs[tracker.inferMs.length - 1] : 0;
  if (segmenter.ready && settings.camStyle !== 'plain' && presenceTick % 2 === 1 && (avgInfer < 25 || debug.forceSegment)) segmenter.run(camera.video, now);
  if (frame) {
    lastGesture = gestures.process(frame);
    handleGestureEvents(lastGesture.events);
    handlePlucks(lastGesture.plucks);
  }
  if (presenceTick++ % 2 === 0) {
    const prev = presenceState;
    presenceState = presence.update(camera.video, lastGesture?.hands.length ?? 0, now, segmenter.mask?.coverage);
    if (prev === 'empty' && presenceState !== 'empty') renderer.greet(now);
  }
}

async function startCamera(): Promise<void> {
  setStatus('asking for the camera…');
  const st = await camera.start();
  if (st !== 'on') {
    setStatus(st === 'denied' ? 'Camera permission denied — mouse & keyboard still work ♪' : `Camera unavailable: ${camera.error}`);
    syncButtons();
    return;
  }
  updateTransform();
  presence.reset();
  stopFrames = camera.onFrame(onCameraFrame);
  setStatus('');
  syncButtons();
  try {
    await tracker.load();
    setStatus(`hand tracker ready (${tracker.delegate})`, 2500);
  } catch {
    setStatus(`Hand tracker failed: ${tracker.error}`);
  }
  // The person mask is a visual nicety: if it fails, the instrument still works.
  segmenter.load().catch(() => undefined);
}

function stopCamera(): void {
  stopFrames?.();
  stopFrames = null;
  camera.stop();
  handleGestureEvents(gestures.reset());
  lastGesture = null;
  presence.reset();
  presenceState = 'empty';
  updateTransform();
  syncButtons();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && camera.status === 'on') {
    stopCamera();
    setStatus('camera paused while the tab was hidden — wake it again any time');
  }
});
window.addEventListener('pagehide', () => camera.stop());

// ---------- pointer instrument ----------
const GRAB_PX = 22;
function toImg(e: PointerEvent): Vec2 {
  const r = canvas.getBoundingClientRect();
  return transform.toImage({ x: e.clientX - r.left, y: e.clientY - r.top });
}
let pointerDown = false;
let drawThisDrag = false;

canvas.addEventListener('pointerdown', (e) => {
  if (!started) return;
  canvas.setPointerCapture(e.pointerId);
  pointerDown = true;
  drawThisDrag = mode === 'draw' || e.shiftKey;
  const p = toImg(e);
  if (drawThisDrag) {
    // Near an endpoint (in display px)? -> edit it, else start a new draft.
    let best: { id: number; which: 'a' | 'b'; d: number } | null = null;
    for (const s of instrument.strings)
      for (const which of ['a', 'b'] as const) {
        const d = dist(transform.toDisplay(s[which]), { x: e.clientX, y: e.clientY });
        if (d <= GRAB_PX && (!best || d < best.d)) best = { id: s.id, which, d };
      }
    if (best) {
      const s = instrument.get(best.id)!;
      pointerEdit = { id: best.id, which: best.which, original: { ...s[best.which] }, midi: s.midi };
    } else pointerDraft = { a: p, b: p, midi: hysteresisMidi(0.001, null, instrument.pitch) };
  } else {
    instrument.dropFinger('ptr');
    handlePlucks(instrument.updateFingers([{ fingerId: 'ptr', p }], e.timeStamp, Infinity));
  }
});

canvas.addEventListener('pointermove', (e) => {
  pointerDisplay = { x: e.clientX, y: e.clientY };
  if (!pointerDown) return;
  if (pointerDraft) {
    pointerDraft.b = toImg(e);
    pointerDraft.midi = hysteresisMidi(instrument.lengthOf(pointerDraft.a, pointerDraft.b), pointerDraft.midi, instrument.pitch);
  } else if (pointerEdit) {
    instrument.setEndpoint(pointerEdit.id, pointerEdit.which, toImg(e), false);
  } else if (!drawThisDrag) {
    const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const list = evs.length ? evs : [e];
    for (const ce of list) handlePlucks(instrument.updateFingers([{ fingerId: 'ptr', p: toImg(ce) }], ce.timeStamp, Infinity));
  }
});

function endPointer(e: PointerEvent, cancel = false): void {
  if (!pointerDown) return;
  pointerDown = false;
  if (pointerDraft) {
    const d = pointerDraft;
    pointerDraft = null;
    if (!cancel) {
      const s = instrument.addString(d.a, toImg(e), e.timeStamp);
      if (s) handleGestureEvents([{ type: 'commit', t: e.timeStamp, string: s }]);
      else if (instrument.lengthOf(d.a, d.b) > 0.01) handleGestureEvents([{ type: 'cancel', t: e.timeStamp, reason: 'short' }]);
    }
  } else if (pointerEdit) {
    const ed = pointerEdit;
    pointerEdit = null;
    const s = instrument.get(ed.id);
    if (s) {
      const other = ed.which === 'a' ? s.b : s.a;
      const p = toImg(e);
      if (!cancel && instrument.lengthOf(p, other) >= instrument.opts.minLength) instrument.setEndpoint(ed.id, ed.which, p, true);
      else instrument.setEndpoint(ed.id, ed.which, ed.original, true);
    }
  }
  instrument.dropFinger('ptr');
}
canvas.addEventListener('pointerup', (e) => endPointer(e));
canvas.addEventListener('pointercancel', (e) => endPointer(e, true));
canvas.addEventListener('pointerleave', () => (pointerDisplay = null));

// ---------- keyboard ----------
function pluckByIndex(i: number): void {
  const s = instrument.strings[i];
  if (!s) return;
  const t = performance.now();
  // A synthetic perpendicular micro-sweep through the middle of the string: same code path as a real pluck.
  const m = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
  const asp = transform.aspect;
  const dx = (s.b.x - s.a.x) * asp;
  const dy = s.b.y - s.a.y;
  const L = Math.hypot(dx, dy) || 1;
  const n = { x: -dy / L / asp, y: dx / L };
  const k = 0.03;
  instrument.dropFinger('key');
  instrument.updateFingers([{ fingerId: 'key', p: { x: m.x - n.x * k, y: m.y - n.y * k } }], t - 30);
  handlePlucks(instrument.updateFingers([{ fingerId: 'key', p: { x: m.x + n.x * k, y: m.y + n.y * k } }], t));
  instrument.dropFinger('key');
}

window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
  if (!started) {
    if (e.key === 'Enter') begin();
    return;
  }
  const k = e.key.toLowerCase();
  if (k >= '1' && k <= '9') pluckByIndex(Number(k) - 1);
  else if (k === 'p') setMode('play');
  else if (k === 'd') setMode('draw');
  else if (k === 'z' || ((e.metaKey || e.ctrlKey) && k === 'z')) undo();
  else if (k === 'x') clearAll();
  else if (k === 'm') toggleMute();
  else if (k === 'y') toggleYass();
  else if (k === 'r') toggleSetting('reducedMotion');
  else if (k === 'k') toggleSetting('skeleton');
  else if (k === 'v') cycleCamStyle();
  else if (k === 's') cycleScale();
  else if (k === '[' || k === '-') shiftOctave(-1);
  else if (k === ']' || k === '=') shiftOctave(1);
  else if (k === 'c') (camera.status === 'on' ? stopCamera() : startCamera());
  else if (k === 'escape') {
    pointerDraft = null;
    if (pointerEdit) {
      instrument.setEndpoint(pointerEdit.id, pointerEdit.which, pointerEdit.original, true);
      pointerEdit = null;
    }
  }
});

// ---------- UI ----------
let statusTimer = 0;
function setStatus(msg: string, ms = 0): void {
  $('status').textContent = msg;
  clearTimeout(statusTimer);
  if (ms) statusTimer = window.setTimeout(() => ($('status').textContent = ''), ms);
}
function setMode(m: 'play' | 'draw'): void {
  mode = m;
  syncButtons();
}
function undo(): void {
  instrument.undo();
}
function clearAll(): void {
  instrument.clear();
}
function toggleMute(): void {
  settings.muted = !settings.muted;
  audio.muted = settings.muted;
  savePrefs();
  syncButtons();
}
function toggleYass(): void {
  settings.yassify = !settings.yassify;
  audio.yassify = settings.yassify;
  savePrefs();
  syncButtons();
  renderer.say(settings.yassify ? 'yasss we are SERVING ✧💅' : 'back to cozy mode ☁︎');
}
const CAM_LABEL: Record<CamStyle, string> = { pixel: '👾 Pixel', smooth: '✨ Smooth', plain: '📷 Plain' };
const CAM_SAY: Record<CamStyle, string> = { pixel: 'pixel spirit mode ✧', smooth: 'smooth & dreamy ✨', plain: 'plain camera, no filter ☁︎' };
function cycleCamStyle(): void {
  settings.camStyle = CAM_STYLES[(CAM_STYLES.indexOf(settings.camStyle) + 1) % CAM_STYLES.length];
  savePrefs();
  syncButtons();
  renderer.say(CAM_SAY[settings.camStyle]);
}
const SCALE_SHORT: Record<ScaleName, string> = { pentatonic: 'Pentatonic', major: 'Major', minor: 'Minor pent', chromatic: 'Chromatic' };
function playableNotes(): number[] {
  const { lo, hi } = rangeFor(instrument.pitch);
  const pcs = SCALES[instrument.pitch.scale].pcs;
  const out: number[] = [];
  for (let m = lo; m <= hi; m++) if (pcs.includes(m % 12)) out.push(m);
  return out;
}
function rangeLabel(): string {
  const { lo, hi } = rangeFor(instrument.pitch);
  return `${midiName(lo)}–${midiName(hi)}`;
}
function pitchChanged(msg: string): void {
  audio.setPlayable(playableNotes());
  savePrefs();
  syncButtons();
  renderer.say(msg);
}
function cycleScale(): void {
  const next = SCALE_ORDER[(SCALE_ORDER.indexOf(instrument.pitch.scale) + 1) % SCALE_ORDER.length];
  instrument.setPitch({ scale: next });
  pitchChanged(next === 'major' ? 'C major — F and B are back ♪' : next === 'chromatic' ? 'every note, all 12 ✧' : `${SCALES[next].label} ♪`);
}
function shiftOctave(d: number): void {
  const o = Math.max(OCTAVE_MIN, Math.min(OCTAVE_MAX, instrument.pitch.octave + d));
  if (o === instrument.pitch.octave) return renderer.say(d < 0 ? "that's as low as I go~" : "that's as high as I go~");
  instrument.setPitch({ octave: o });
  pitchChanged(`range ${rangeLabel()} ${d < 0 ? '↓ deep' : '↑ bright'}`);
}
function toggleSetting(k: 'reducedMotion' | 'skeleton'): void {
  settings[k] = !settings[k];
  savePrefs();
  syncButtons();
}
function syncButtons(): void {
  $('btn-play').setAttribute('aria-pressed', String(mode === 'play'));
  $('btn-draw').setAttribute('aria-pressed', String(mode === 'draw'));
  $('btn-mute').textContent = settings.muted ? '🔇' : '🔊';
  $('btn-mute').setAttribute('aria-pressed', String(settings.muted));
  $('btn-mute').setAttribute('aria-label', settings.muted ? 'Unmute' : 'Mute');
  $('btn-yass').setAttribute('aria-pressed', String(settings.yassify));
  $('btn-cam').textContent = camera.status === 'on' ? '⏹ Stop camera' : camera.status === 'starting' ? '… starting' : '📷 Wake camera';
  $('btn-cam').classList.toggle('on', camera.status === 'on');
  ($('opt-motion') as HTMLInputElement).checked = settings.reducedMotion;
  ($('opt-skeleton') as HTMLInputElement).checked = settings.skeleton;
  $('btn-scale').textContent = `🎼 ${SCALE_SHORT[instrument.pitch.scale]}`;
  $('btn-scale').setAttribute('aria-label', `Scale: ${SCALES[instrument.pitch.scale].label}. Click to change.`);
  $('range-label').textContent = rangeLabel();
  ($('btn-oct-down') as HTMLButtonElement).disabled = instrument.pitch.octave <= OCTAVE_MIN;
  ($('btn-oct-up') as HTMLButtonElement).disabled = instrument.pitch.octave >= OCTAVE_MAX;
  $('btn-camstyle').textContent = CAM_LABEL[settings.camStyle];
  $('btn-camstyle').setAttribute('aria-label', `Camera look: ${settings.camStyle}. Click to change.`);
  ($('opt-mirror') as HTMLInputElement).checked = mirror;
  document.body.classList.toggle('yass', settings.yassify);
  canvas.style.cursor = mode === 'draw' ? 'cell' : 'crosshair';
}

async function begin(): Promise<void> {
  if (started) return;
  started = true;
  $('title').classList.add('hidden');
  document.body.classList.add('started');
  try {
    await audio.start();
  } catch {
    setStatus('Audio could not start — visuals still work.');
  }
  audio.muted = settings.muted;
  audio.yassify = settings.yassify;
  audio.setPlayable(playableNotes());
  syncSoundPill();
  renderer.say('hi hi! drag across my strings ♪');
}

// Browsers only allow audio after a real user gesture (hand gestures in the camera don't count).
// Unlock on ANY click / key / touch anywhere, and show a pill while sound is still asleep.
function unlockAudio(): void {
  if (!started || audio.started) return;
  audio.start().then(() => {
    audio.muted = settings.muted;
    audio.yassify = settings.yassify;
    syncSoundPill();
  });
}
for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) window.addEventListener(ev, unlockAudio, { capture: true });
function syncSoundPill(): void {
  $('sound-pill').hidden = !started || audio.started;
}
setInterval(syncSoundPill, 500);
$('sound-pill').addEventListener('click', unlockAudio);

$('btn-begin').addEventListener('click', begin);
$('btn-cam').addEventListener('click', () => (camera.status === 'on' ? stopCamera() : startCamera()));
$('btn-play').addEventListener('click', () => setMode('play'));
$('btn-draw').addEventListener('click', () => setMode('draw'));
$('btn-undo').addEventListener('click', undo);
$('btn-clear').addEventListener('click', clearAll);
$('btn-mute').addEventListener('click', toggleMute);
$('btn-yass').addEventListener('click', toggleYass);
$('opt-motion').addEventListener('change', () => toggleSetting('reducedMotion'));
$('opt-skeleton').addEventListener('change', () => toggleSetting('skeleton'));
$('btn-camstyle').addEventListener('click', cycleCamStyle);
$('btn-scale').addEventListener('click', cycleScale);
$('btn-oct-down').addEventListener('click', () => shiftOctave(-1));
$('btn-oct-up').addEventListener('click', () => shiftOctave(1));
$('opt-mirror').addEventListener('change', () => {
  mirror = !mirror;
  savePrefs();
  updateTransform();
});
syncButtons();

// ---------- synthetic replay (tests + demo; NOT evidence of real tracking) ----------
async function replay(name: string, opts: { realtime?: boolean; keepStrings?: boolean } = {}): Promise<{ plucks: number; commits: number }> {
  const make = ALL_FIXTURES.find((f) => f().name === name);
  if (!make) throw new Error(`no fixture ${name}`);
  const fx: Fixture = make();
  replaying = true;
  presenceState = 'performing';
  gestures.reset();
  if (!opts.keepStrings) instrument.clear();
  for (const [a, b] of fx.strings) instrument.addString(a, b, 0);
  const before = { p: log.pluck.length, c: log.gesture.filter((g) => g.type === 'commit').length };
  const base = performance.now() - fx.frames[0].t;
  for (const f of fx.frames) {
    if (opts.realtime) await new Promise((r) => setTimeout(r, 33));
    const out = gestures.process({ t: f.t + base, hands: f.hands });
    lastGesture = out;
    handleGestureEvents(out.events);
    handlePlucks(out.plucks);
  }
  handleGestureEvents(gestures.reset());
  lastGesture = null;
  replaying = false;
  return { plucks: log.pluck.length - before.p, commits: log.gesture.filter((g) => g.type === 'commit').length - before.c };
}

declare global {
  interface Window {
    __sora: unknown;
  }
}
window.__sora = {
  log,
  instrument,
  get transform() {
    return transform;
  },
  get started() {
    return started;
  },
  audio: {
    get state() {
      return audio.state;
    },
    get voices() {
      return audio.activeVoices;
    },
    scheduledIds: audio.scheduledIds,
  },
  render: { drawnIds: renderer.drawnIds, get particles() {
    return renderer.particles.count;
  } },
  camera: { get status() {
    return camera.status;
  } },
  stats() {
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
    return {
      latency: audio.latencyStats(),
      inferMsAvg: avg(tracker.inferMs.slice(-30)),
      inferHz: tracker.rate(),
      renderMsAvg: avg(renderer.frameMs),
      voices: audio.activeVoices,
      particles: renderer.particles.count,
      strings: instrument.strings.length,
      presence: presenceState,
      camStyle: settings.camStyle,
      pitch: { ...instrument.pitch, range: rangeLabel() },
      personCoverage: +(segmenter.mask?.coverage ?? 0).toFixed(3),
      gesture: gestures.state.kind,
      hands: lastGesture?.hands.length ?? 0,
      handDetail: (lastGesture?.hands ?? []).map((h) => ({ id: h.id, gap: +h.gap.toFixed(3), pinched: h.pinched, tip: { x: +h.tip.x.toFixed(3), y: +h.tip.y.toFixed(3) } })),
      delegate: tracker.delegate,
    };
  },
  fixtures: ALL_FIXTURES.map((f) => f().name),
  replay,
  pluckByIndex,
};
