import type { Vec2 } from '../core/geometry';
import type { PluckEvent, StringModel } from '../core/instrument';
import { colourForMidi, midiName } from '../core/pitch';
import type { ViewTransform } from '../core/transform';
import type { TrackedHand } from '../input/gestures';
import type { Presence } from '../presence';
import type { PersonMask } from '../tracking/segmenter';
import { ParticlePool, drawParticles } from './particles';

export type CamStyle = 'pixel' | 'smooth' | 'plain';
export const CAM_STYLES: CamStyle[] = ['pixel', 'smooth', 'plain'];

export interface Settings {
  reducedMotion: boolean;
  yassify: boolean;
  skeleton: boolean;
  /** How the performer is drawn: pixel-art spirit, smooth (unpixelated) cut-out, or the plain camera. */
  camStyle: CamStyle;
  muted: boolean;
}

export interface ViewState {
  transform: ViewTransform;
  strings: StringModel[];
  draft: { a: Vec2; b: Vec2; midi: number } | null;
  editingId: number | null;
  hands: TrackedHand[];
  presence: Presence;
  video: HTMLVideoElement | null;
  mask: PersonMask | null;
  settings: Settings;
  pointer: Vec2 | null; // display px
  mode: 'play' | 'draw';
  hint: string;
}

interface StringFx {
  amp: number; // display px
  hitU: number;
  t0: number;
  flash: number;
  pulses: { t0: number; u0: number }[];
}

const HAND_LINKS = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

// Lantern / light positions in the background art (1536x864 source pixels), for glow overlays.
const LIGHTS = [
  { x: 158, y: 388, r: 70 }, { x: 1474, y: 384, r: 70 }, { x: 1410, y: 452, r: 52 },
  { x: 160, y: 680, r: 60 }, { x: 1487, y: 650, r: 60 }, { x: 1290, y: 125, r: 150 },
];

const PRAISE = ['slay ✧', 'iconic!!', 'serving harmonies', 'mother is mothering', 'ate that', 'main character energy', 'so pretty', 'the vibes ♡', 'gorgeous', 'yesss ✧'];
const CUTE = ['♪', '♫', '✧', '♡', '☆'];

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.5);
const GREETINGS = ['ooh! a performer approaches ✧', 'welcome to the rooftop ♪', 'hi hi! come play~', 'the moon was waiting for you ☾'];

const DUO_NORMAL: [number, number, number][] = [[24, 16, 52], [72, 56, 140], [160, 140, 230], [236, 214, 255]];
const DUO_YASS: [number, number, number][] = [[52, 10, 48], [170, 50, 130], [255, 140, 200], [255, 236, 190]];

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  w = 0;
  h = 0;
  dpr = 1;
  private bg = new Image();
  private mascot = new Image();
  private mascotCheer = new Image();
  private fx = new Map<number, StringFx>();
  readonly particles = new ParticlePool();
  private petals: { x: number; y: number; vx: number; vy: number; s: number; ph: number }[] = [];
  private camSmall: HTMLCanvasElement;
  private camCtx: CanvasRenderingContext2D;
  private lastT = 0;
  private wake = 0; // 0 asleep .. 1 fully awake
  private cheerUntil = 0;
  private bounce = 0;
  private combo = 0;
  private lastPluckT = -Infinity;
  private popups: { text: string; x: number; y: number; t0: number; colour: string }[] = [];
  private bubble = { text: '', t0: 0 };
  /** Ids of events drawn - lets tests confirm audio and visuals share events. */
  readonly drawnIds: number[] = [];
  frameMs: number[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    const base = import.meta.env.BASE_URL;
    this.bg.src = `${base}assets/bg.webp`;
    this.mascot.src = `${base}assets/mascot.webp`;
    this.mascotCheer.src = `${base}assets/mascot_cheer.webp`;
    this.camSmall = document.createElement('canvas');
    this.camCtx = this.camSmall.getContext('2d', { willReadFrequently: true })!;
    this.resize();
  }

  resize(): void {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
  }

  private greetUntil = 0;
  private greeting = '';
  /** Someone just walked into frame: little celebration. */
  greet(now = performance.now()): void {
    this.greeting = GREETINGS[Math.floor(Math.random() * GREETINGS.length)];
    this.greetUntil = now + 3200;
    this.cheerUntil = now + 1400;
    this.bounce = 1;
    for (let i = 0; i < 24; i++) {
      this.particles.spawn({
        x: this.w - 90, y: this.h - 120, vx: (Math.random() - 0.5) * 420, vy: -150 - Math.random() * 300,
        life: 0.6 + Math.random() * 0.6, max: 1.2, size: 9 + Math.random() * 5,
        colour: ['#ffd6f0', '#ffe9a8', '#b8a2ff', '#7ef0ff'][i % 4], shape: i % 2 ? 'star' : 'heart', spin: 0,
      });
    }
  }

  say(text: string, now = performance.now()): void {
    if (this.bubble.text === text) return;
    this.bubble = { text, t0: now };
  }

  /** Visual half of a pluck. The audio half receives the very same event. */
  pluck(e: PluckEvent, s: StringModel | undefined, view: ViewState, now = performance.now()): void {
    this.drawnIds.push(e.id);
    if (this.drawnIds.length > 512) this.drawnIds.splice(0, 256);
    if (!s) return;
    const T = view.transform;
    const a = T.toDisplay(s.a);
    const b = T.toDisplay(s.b);
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const st = this.fx.get(s.id) ?? { amp: 0, hitU: 0.5, t0: now, flash: 0, pulses: [] };
    st.amp = Math.min(L * 0.08, 10 + e.velocity * 26);
    st.hitU = e.u;
    st.t0 = now + e.offsetMs;
    st.flash = 1;
    st.pulses.push({ t0: now + e.offsetMs, u0: e.u });
    if (st.pulses.length > 4) st.pulses.shift();
    this.fx.set(s.id, st);

    this.combo = now - this.lastPluckT < 1400 ? this.combo + 1 : 1;
    this.lastPluckT = now;
    this.cheerUntil = now + 650;
    this.bounce = 1;

    const p = T.toDisplay(e.point);
    const yass = view.settings.yassify;
    if (!view.settings.reducedMotion) {
      const nx = -(b.y - a.y) / (L || 1);
      const ny = (b.x - a.x) / (L || 1);
      const n = yass ? 16 : 11;
      for (let i = 0; i < n; i++) {
        const side = i % 2 ? 1 : -1;
        const sp = 120 + Math.random() * 260 * (0.5 + e.velocity);
        const jitter = (Math.random() - 0.5) * 1.2;
        const shape = yass ? (i % 3 === 0 ? 'heart' : i % 3 === 1 ? 'star' : 'square') : i % 4 === 0 ? 'streak' : 'square';
        this.particles.spawn({
          x: p.x,
          y: p.y,
          vx: (nx * side + jitter * (b.x - a.x) / (L || 1)) * sp,
          vy: (ny * side + jitter * (b.y - a.y) / (L || 1)) * sp - 40,
          life: 0.35 + Math.random() * 0.4,
          max: 0.75,
          size: shape === 'square' ? 3 + Math.random() * 3 : 9 + Math.random() * 6,
          colour: yass ? ['#ffd6f0', '#ffe9a8', '#ff8fd0', '#ffffff'][i % 4] : i % 3 === 0 ? '#ffffff' : s.colour,
          shape,
          spin: 0,
        });
      }
    }
    if (yass && (this.combo % 6 === 0 || Math.random() < 0.12)) {
      this.popups.push({ text: PRAISE[Math.floor(Math.random() * PRAISE.length)], x: p.x, y: p.y - 30, t0: now, colour: '#fff0fa' });
    } else if (!yass && Math.random() < 0.35) {
      this.popups.push({ text: CUTE[Math.floor(Math.random() * CUTE.length)], x: p.x + (Math.random() - 0.5) * 30, y: p.y - 14, t0: now, colour: s.colour });
    }
    if (this.popups.length > 12) this.popups.shift();
  }

  forget(stringIds: Set<number>): void {
    for (const id of this.fx.keys()) if (!stringIds.has(id)) this.fx.delete(id);
  }

  frame(now: number, v: ViewState): void {
    const dt = Math.min(0.05, this.lastT ? (now - this.lastT) / 1000 : 0.016);
    this.lastT = now;
    const t0 = performance.now();
    const ctx = this.ctx;
    const { dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const target = v.presence === 'performing' ? 1 : v.presence === 'approaching' ? 0.6 : 0.15;
    this.wake += (target - this.wake) * Math.min(1, dt * 1.6);

    this.drawBackground(ctx, now, v);
    this.drawCamera(ctx, v);
    if (!v.settings.reducedMotion) this.drawPetals(ctx, dt, v);
    this.drawStrings(ctx, now, v);
    this.particles.step(dt);
    drawParticles(ctx, this.particles, 2);
    this.drawHands(ctx, v);
    this.drawPopups(ctx, now);
    this.drawMascot(ctx, now, dt, v);
    if (v.settings.yassify) this.drawYassOverlay(ctx, now, v);

    this.frameMs.push(performance.now() - t0);
    if (this.frameMs.length > 120) this.frameMs.shift();
  }

  // ---------- layers ----------

  private bgRect(): { x: number; y: number; s: number } {
    const iw = this.bg.naturalWidth || 1536;
    const ih = this.bg.naturalHeight || 864;
    const s = Math.max(this.w / iw, this.h / ih);
    return { x: (this.w - iw * s) / 2, y: (this.h - ih * s) / 2, s };
  }

  private drawBackground(ctx: CanvasRenderingContext2D, now: number, v: ViewState): void {
    ctx.fillStyle = '#1a1033';
    ctx.fillRect(0, 0, this.w, this.h);
    const r = this.bgRect();
    if (this.bg.complete && this.bg.naturalWidth) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.bg, r.x, r.y, this.bg.naturalWidth * r.s, this.bg.naturalHeight * r.s);
    }
    // Lantern + moon glow breathe and brighten as the scene wakes.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const pulse = Math.exp(-(now - this.lastPluckT) / 400);
    for (const [i, L] of LIGHTS.entries()) {
      const x = r.x + L.x * r.s;
      const y = r.y + L.y * r.s;
      const rad = L.r * r.s * (1 + 0.06 * Math.sin(now / 900 + i));
      const a = (0.1 + 0.22 * this.wake + 0.2 * pulse) * (v.settings.yassify ? 1.3 : 1);
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, i === 5 ? `rgba(220,200,255,${a * 0.6})` : `rgba(255,190,140,${a})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    // Twinkling pixel sparkles in the sky.
    if (!v.settings.reducedMotion) {
      for (let i = 0; i < 18; i++) {
        const sx = r.x + ((i * 397) % 1536) * r.s;
        const sy = r.y + ((i * 211) % 300) * r.s;
        const tw = Math.max(0, Math.sin(now / 700 + i * 1.7));
        if (tw < 0.6) continue;
        const s = Math.round(2 * r.s + 1);
        ctx.fillStyle = `rgba(255,255,255,${(tw - 0.6) * 2})`;
        ctx.fillRect(sx - s, sy, s * 3, s);
        ctx.fillRect(sx, sy - s, s, s * 3);
      }
    }
    ctx.restore();
    // Sleepy dimming: the night deepens when nobody is around.
    ctx.fillStyle = `rgba(10,6,30,${0.5 * (1 - this.wake)})`;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  private drawCamera(ctx: CanvasRenderingContext2D, v: ViewState): void {
    const vid = v.video;
    if (!vid || vid.readyState < 2 || !vid.videoWidth) return;
    const fr = v.transform.frameRect;
    ctx.save();
    if (v.transform.p.mirror) {
      ctx.translate(fr.x + fr.w, fr.y);
      ctx.scale(-1, 1);
    } else ctx.translate(fr.x, fr.y);
    if (v.settings.camStyle === 'plain') {
      ctx.globalAlpha = 0.92;
      ctx.drawImage(vid, 0, 0, fr.w, fr.h);
      ctx.restore();
      return;
    }
    if (v.settings.camStyle === 'smooth') {
      this.drawSmoothCamera(ctx, vid, v, fr);
      ctx.restore();
      return;
    }
    // Pixel-art "spirit" of the performer: tiny, posterised, palette-mapped.
    const cw = 160;
    const ch = Math.round((cw * vid.videoHeight) / vid.videoWidth);
    if (this.camSmall.width !== cw || this.camSmall.height !== ch) {
      this.camSmall.width = cw;
      this.camSmall.height = ch;
    }
    this.camCtx.clearRect(0, 0, cw, ch);
    this.camCtx.drawImage(vid, 0, 0, cw, ch);
    const img = this.camCtx.getImageData(0, 0, cw, ch);
    const d = img.data;
    const pal = v.settings.yassify ? DUO_YASS : DUO_NORMAL;
    const rim = v.settings.yassify ? [255, 200, 120] : [140, 240, 255];
    const m = v.mask;
    const alphaAt = (x: number, y: number): number => {
      if (!m) return 1;
      const mx = Math.min(m.w - 1, Math.max(0, Math.floor((x / cw) * m.w)));
      const my = Math.min(m.h - 1, Math.max(0, Math.floor((y / ch) * m.h)));
      const c = m.data[my * m.w + mx];
      return Math.max(0, Math.min(1, (c - 0.35) / 0.3));
    };
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const i = (y * cw + x) * 4;
        const a = alphaAt(x, y);
        if (a <= 0) {
          d[i + 3] = 0;
          continue;
        }
        const l = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
        const k = Math.max(0, Math.min(3, Math.floor((l + BAYER4[(y & 3) * 4 + (x & 3)] * 0.12) * 4)));
        // Edge of the silhouette gets an anime rim light.
        const edge = m && (alphaAt(x - 1, y) === 0 || alphaAt(x + 1, y) === 0 || alphaAt(x, y - 1) === 0 || alphaAt(x, y + 1) === 0);
        const c = edge ? rim : pal[k];
        d[i] = c[0];
        d[i + 1] = c[1];
        d[i + 2] = c[2];
        d[i + 3] = Math.round(255 * (edge ? 1 : a));
      }
    }
    this.camCtx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    if (m) {
      // Soft glow behind the spirit, then the crisp pixel figure.
      ctx.globalAlpha = 0.35 * this.wake;
      ctx.filter = 'blur(10px)';
      ctx.drawImage(this.camSmall, 0, 0, fr.w, fr.h);
      ctx.filter = 'none';
      ctx.globalAlpha = 0.25 + 0.65 * this.wake;
      ctx.drawImage(this.camSmall, 0, 0, fr.w, fr.h);
    } else {
      // No person mask (segmenter not ready / too slow): a faint screened echo of the camera.
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.12 + 0.22 * this.wake;
      ctx.drawImage(this.camSmall, 0, 0, fr.w, fr.h);
    }
    ctx.restore();
  }

  private camFull = document.createElement('canvas');
  private camFullCtx = this.camFull.getContext('2d')!;
  private maskCanvas = document.createElement('canvas');
  private maskCtx = this.maskCanvas.getContext('2d')!;
  private rimCanvas = document.createElement('canvas');
  private rimCtx = this.rimCanvas.getContext('2d')!;
  private maskT = -1;

  /** Smooth style: the real (unpixelated) camera image, softly graded and cut out by the person mask. */
  private drawSmoothCamera(ctx: CanvasRenderingContext2D, vid: HTMLVideoElement, v: ViewState, fr: { w: number; h: number }): void {
    const W = Math.min(960, vid.videoWidth);
    const H = Math.round((W * vid.videoHeight) / vid.videoWidth);
    for (const c of [this.camFull, this.rimCanvas]) if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const m = v.mask;
    if (m && m.t !== this.maskT) {
      // Person mask -> soft alpha image (refreshed only when the segmenter produces a new mask).
      if (this.maskCanvas.width !== m.w || this.maskCanvas.height !== m.h) {
        this.maskCanvas.width = m.w;
        this.maskCanvas.height = m.h;
      }
      const img = this.maskCtx.createImageData(m.w, m.h);
      for (let i = 0; i < m.data.length; i++) {
        const a = Math.max(0, Math.min(1, (m.data[i] - 0.3) / 0.4));
        img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255;
        img.data[i * 4 + 3] = Math.round(a * 255);
      }
      this.maskCtx.putImageData(img, 0, 0);
      this.maskT = m.t;
    }
    const f = this.camFullCtx;
    f.globalCompositeOperation = 'source-over';
    f.globalAlpha = 1;
    f.imageSmoothingEnabled = true;
    f.drawImage(vid, 0, 0, W, H);
    // Gentle anime grade: pastel soft-light tint and a lifted, dreamy haze.
    f.globalCompositeOperation = 'soft-light';
    f.globalAlpha = 0.45;
    f.fillStyle = v.settings.yassify ? '#ff9ed8' : '#b8a2ff';
    f.fillRect(0, 0, W, H);
    f.globalCompositeOperation = 'screen';
    f.globalAlpha = 0.08;
    f.fillStyle = '#ffe9f6';
    f.fillRect(0, 0, W, H);
    f.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    if (m) {
      f.globalCompositeOperation = 'destination-in';
      f.drawImage(this.maskCanvas, 0, 0, W, H);
      f.globalCompositeOperation = 'source-over';
      // Rim glow: the silhouette in a light colour, blurred, behind the person.
      const r = this.rimCtx;
      r.globalCompositeOperation = 'source-over';
      r.clearRect(0, 0, W, H);
      r.drawImage(this.maskCanvas, 0, 0, W, H);
      r.globalCompositeOperation = 'source-in';
      r.fillStyle = v.settings.yassify ? '#ffd68a' : '#8cf0ff';
      r.fillRect(0, 0, W, H);
      ctx.globalAlpha = 0.55 * this.wake;
      ctx.filter = 'blur(12px)';
      ctx.drawImage(this.rimCanvas, 0, 0, fr.w, fr.h);
      ctx.filter = 'none';
      ctx.globalAlpha = 0.3 + 0.65 * this.wake;
      ctx.drawImage(this.camFull, 0, 0, fr.w, fr.h);
    } else {
      // No mask yet: a translucent graded camera so the performer still sees themselves.
      ctx.globalAlpha = 0.25 + 0.45 * this.wake;
      ctx.drawImage(this.camFull, 0, 0, fr.w, fr.h);
    }
  }

  private drawPetals(ctx: CanvasRenderingContext2D, dt: number, v: ViewState): void {
    const want = Math.round(10 + 30 * this.wake);
    while (this.petals.length < Math.min(40, want)) {
      this.petals.push({ x: Math.random() * this.w * 0.6 - this.w * 0.1, y: -10 - Math.random() * this.h * 0.4, vx: 18 + Math.random() * 30, vy: 26 + Math.random() * 30, s: 2 + Math.floor(Math.random() * 2), ph: Math.random() * 6 });
    }
    ctx.save();
    for (const p of this.petals) {
      p.ph += dt * 2;
      p.x += (p.vx + Math.sin(p.ph) * 20) * dt;
      p.y += p.vy * dt;
      const c = v.settings.yassify ? '#ffd1ec' : '#ffb7d9';
      ctx.fillStyle = c;
      const s = p.s * 2;
      ctx.fillRect(Math.round(p.x), Math.round(p.y), s, s);
      ctx.fillStyle = '#ffe3f1';
      ctx.fillRect(Math.round(p.x) + (Math.sin(p.ph) > 0 ? s : -s / 2), Math.round(p.y) + s / 2, s / 2, s / 2);
    }
    this.petals = this.petals.filter((p) => p.y < this.h + 20 && p.x < this.w + 20);
    ctx.restore();
  }

  private stringPath(a: Vec2, b: Vec2, st: StringFx | undefined, now: number, segs = 28): Vec2[] {
    const pts: Vec2[] = [];
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / L;
    const ny = (b.x - a.x) / L;
    let disp = 0;
    let hu = 0.5;
    if (st && now >= st.t0) {
      const tt = (now - st.t0) / 1000;
      disp = st.amp * Math.exp(-tt * 5.5) * Math.cos(tt * 2 * Math.PI * 11);
      hu = Math.min(0.98, Math.max(0.02, st.hitU));
    }
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      // Plucked-string triangle shape: zero at both anchors, peak at the hit point.
      const shape = u <= hu ? u / hu : (1 - u) / (1 - hu);
      const off = disp * shape;
      pts.push({ x: a.x + (b.x - a.x) * u + nx * off, y: a.y + (b.y - a.y) * u + ny * off });
    }
    return pts;
  }

  private drawStrings(ctx: CanvasRenderingContext2D, now: number, v: ViewState): void {
    const T = v.transform;
    const yass = v.settings.yassify;
    ctx.save();
    ctx.lineCap = 'round';
    for (const s of v.strings) {
      const a = T.toDisplay(s.a);
      const b = T.toDisplay(s.b);
      const st = this.fx.get(s.id);
      const flash = st ? Math.max(0, 1 - (now - st.t0) / 450) : 0;
      if (st && flash <= 0 && now - st.t0 > 2500) this.fx.delete(s.id);
      const pts = this.stringPath(a, b, v.settings.reducedMotion ? undefined : st, now);
      const trace = () => {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      };
      const editing = v.editingId === s.id;
      // halo
      ctx.globalCompositeOperation = 'lighter';
      trace();
      ctx.strokeStyle = s.colour;
      ctx.globalAlpha = 0.1 + 0.4 * flash + (editing ? 0.2 : 0);
      ctx.lineWidth = (yass ? 14 : 9) + 10 * flash;
      ctx.stroke();
      trace();
      ctx.globalAlpha = 0.28 + 0.5 * flash;
      ctx.lineWidth = 3.5 + 2 * flash;
      ctx.stroke();
      // ivory core
      ctx.globalCompositeOperation = 'source-over';
      trace();
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = flash > 0.2 ? '#ffffff' : '#fff6e6';
      ctx.lineWidth = 1.4 + flash;
      ctx.stroke();
      // ticks along the string
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const nx = -(b.y - a.y) / L;
      const ny = (b.x - a.x) / L;
      ctx.globalAlpha = 0.45;
      ctx.strokeStyle = s.colour;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const n = Math.max(4, Math.floor(L / 26));
      for (let i = 1; i < n; i++) {
        const p = pts[Math.round((i / n) * (pts.length - 1))];
        const k = i % 4 === 0 ? 5 : 2.5;
        ctx.moveTo(p.x - nx * k, p.y - ny * k);
        ctx.lineTo(p.x + nx * k, p.y + ny * k);
      }
      ctx.stroke();
      // travelling pulses
      if (st && !v.settings.reducedMotion) {
        ctx.globalCompositeOperation = 'lighter';
        for (const pu of st.pulses) {
          const tt = (now - pu.t0) / 380;
          if (tt < 0 || tt > 1) continue;
          for (const dir of [-1, 1]) {
            const u = pu.u0 + dir * tt * Math.max(pu.u0, 1 - pu.u0);
            if (u < 0 || u > 1) continue;
            const p = pts[Math.round(u * (pts.length - 1))];
            ctx.globalAlpha = 1 - tt;
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        st.pulses = st.pulses.filter((pu) => now - pu.t0 < 400);
      }
      // reduced-motion: a calm highlight ring at the hit point instead of sparks
      if (st && v.settings.reducedMotion && flash > 0) {
        const p = pts[Math.round(st.hitU * (pts.length - 1))];
        ctx.globalAlpha = flash;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
        ctx.stroke();
      }
      // pixel diamond endpoints
      ctx.globalCompositeOperation = 'source-over';
      for (const p of [a, b]) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = s.colour;
        ctx.save();
        ctx.translate(Math.round(p.x), Math.round(p.y));
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-4, -4, 8, 8);
        ctx.fillStyle = '#fffaf0';
        ctx.fillRect(-2, -2, 4, 4);
        ctx.restore();
      }
      // note tag near the upper endpoint
      const top = a.y < b.y ? a : b;
      ctx.globalAlpha = 0.75 + 0.25 * flash;
      ctx.font = '600 11px ui-rounded, "SF Pro Rounded", system-ui, sans-serif';
      ctx.fillStyle = s.colour;
      ctx.fillText(midiName(s.midi), top.x + 8, top.y - 8);
    }
    // draft preview
    if (v.draft) {
      const a = T.toDisplay(v.draft.a);
      const b = T.toDisplay(v.draft.b);
      const c = colourForMidi(v.draft.midi);
      ctx.globalCompositeOperation = 'lighter';
      ctx.setLineDash([6, 6]);
      ctx.lineDashOffset = -now / 30;
      ctx.strokeStyle = c;
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalCompositeOperation = 'source-over';
      ctx.font = '700 14px ui-rounded, "SF Pro Rounded", system-ui, sans-serif';
      ctx.fillStyle = c;
      ctx.fillText(`${midiName(v.draft.midi)} ♪`, (a.x + b.x) / 2 + 10, (a.y + b.y) / 2 - 10);
    }
    ctx.restore();
  }

  private trail(x: number, y: number): void {
    if (Math.random() > 0.45) return;
    this.particles.spawn({
      x: x + (Math.random() - 0.5) * 10, y: y + (Math.random() - 0.5) * 10,
      vx: (Math.random() - 0.5) * 40, vy: -20 - Math.random() * 40,
      life: 0.5, max: 0.6, size: Math.random() < 0.3 ? 8 : 3,
      colour: ['#ffe9a8', '#ffd6f0', '#ffffff'][Math.floor(Math.random() * 3)],
      shape: Math.random() < 0.3 ? 'star' : 'square', spin: 0,
    });
  }

  private drawHands(ctx: CanvasRenderingContext2D, v: ViewState): void {
    const T = v.transform;
    if (v.settings.yassify && !v.settings.reducedMotion) {
      for (const h of v.hands) {
        const p = T.toDisplay(h.pinched ? h.pinch : h.tip);
        this.trail(p.x, p.y);
      }
      if (v.pointer) this.trail(v.pointer.x, v.pointer.y);
    }
    ctx.save();
    for (const h of v.hands) {
      if (v.settings.skeleton && h.landmarks.length >= 21) {
        ctx.strokeStyle = 'rgba(157,255,184,0.8)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (const [i, j] of HAND_LINKS) {
          const p = T.toDisplay(h.landmarks[i]);
          const q = T.toDisplay(h.landmarks[j]);
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(q.x, q.y);
        }
        ctx.stroke();
        ctx.fillStyle = '#ff7aa8';
        for (const lm of h.landmarks) {
          const p = T.toDisplay(lm);
          ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
        }
      }
      const tip = T.toDisplay(h.pinched ? h.pinch : h.tip);
      const close = Math.max(0, Math.min(1, (0.9 - h.gap) / 0.65));
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(tip.x, tip.y, 0, tip.x, tip.y, 22);
      g.addColorStop(0, h.pinched ? 'rgba(255,214,240,0.9)' : 'rgba(200,240,255,0.7)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(tip.x - 22, tip.y - 22, 44, 44);
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = h.pinched ? '#ffd6f0' : 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, h.pinched ? 7 : 12, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (h.pinched ? 1 : close));
      ctx.stroke();
    }
    if (v.pointer && v.mode === 'draw') {
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(v.pointer.x, v.pointer.y, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  private drawPopups(ctx: CanvasRenderingContext2D, now: number): void {
    ctx.save();
    ctx.textAlign = 'center';
    for (const p of this.popups) {
      const tt = (now - p.t0) / 1100;
      if (tt > 1) continue;
      ctx.globalAlpha = 1 - tt * tt;
      ctx.font = `800 ${p.text.length > 2 ? 18 : 22}px ui-rounded, "SF Pro Rounded", system-ui, sans-serif`;
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(60,20,80,0.7)';
      const y = p.y - tt * 40;
      ctx.strokeText(p.text, p.x, y);
      ctx.fillStyle = p.colour;
      ctx.fillText(p.text, p.x, y);
    }
    this.popups = this.popups.filter((p) => now - p.t0 < 1100);
    ctx.restore();
  }

  private drawMascot(ctx: CanvasRenderingContext2D, now: number, dt: number, v: ViewState): void {
    const size = Math.round(Math.min(150, Math.max(90, this.h * 0.17)));
    const cheering = now < this.cheerUntil || (v.presence === 'approaching' && Math.sin(now / 300) > 0.6);
    const img = cheering ? this.mascotCheer : this.mascot;
    this.bounce = Math.max(0, this.bounce - dt * 3);
    const bob = v.settings.reducedMotion ? 0 : Math.sin(now / 520) * 4 * (0.4 + this.wake) - this.bounce * 14;
    const x = this.w - size - 22;
    const y = this.h - size - 18 + bob;
    ctx.save();
    // soft shadow
    ctx.fillStyle = 'rgba(20,8,40,0.35)';
    ctx.beginPath();
    ctx.ellipse(x + size / 2, this.h - 20, size * 0.32, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    if (img.complete && img.naturalWidth) {
      ctx.imageSmoothingEnabled = false;
      if (this.wake < 0.3 && !cheering) ctx.globalAlpha = 0.85;
      ctx.drawImage(img, x, y, size, size);
      ctx.globalAlpha = 1;
    }
    if (v.settings.yassify) this.drawShades(ctx, x, y, size, cheering);
    if (this.wake < 0.3 && !cheering && !v.settings.reducedMotion) {
      ctx.font = '700 16px ui-rounded, system-ui';
      ctx.fillStyle = 'rgba(230,220,255,0.8)';
      const k = (now / 900) % 1;
      ctx.fillText('z', x + size * 0.75 + k * 14, y + size * 0.2 - k * 20);
      ctx.fillText('Z', x + size * 0.85 + k * 10, y + size * 0.05 - k * 16);
    }
    // speech bubble
    const text =
      this.combo >= 4 && now - this.lastPluckT < 1400
        ? `${this.combo} note combo! ${v.settings.yassify ? '💅' : '✧'}`
        : now < this.greetUntil
          ? this.greeting
          : v.hint;
    if (text) this.drawBubble(ctx, text, x + size * 0.5, y + 4, now);
    ctx.restore();
  }

  /** Pixel sunglasses + tiny crown, drawn procedurally for yassify mode. */
  private drawShades(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, cheering: boolean): void {
    const u = size / 64;
    ctx.save();
    ctx.translate(x, y);
    if (!cheering) {
      ctx.fillStyle = '#1b1030';
      ctx.fillRect(Math.round(21 * u), Math.round(22 * u), Math.round(9 * u), Math.round(6 * u));
      ctx.fillRect(Math.round(34 * u), Math.round(22 * u), Math.round(9 * u), Math.round(6 * u));
      ctx.fillRect(Math.round(29 * u), Math.round(23 * u), Math.round(6 * u), Math.max(1, Math.round(1.5 * u)));
      ctx.fillStyle = '#ff9ed8';
      ctx.fillRect(Math.round(22 * u), Math.round(23 * u), Math.round(3 * u), Math.max(1, Math.round(1.5 * u)));
      ctx.fillRect(Math.round(35 * u), Math.round(23 * u), Math.round(3 * u), Math.max(1, Math.round(1.5 * u)));
    }
    // crown
    ctx.fillStyle = '#ffd86b';
    const cx = 32 * u;
    const cy = 3 * u;
    ctx.fillRect(cx - 7 * u, cy + 4 * u, 14 * u, 4 * u);
    ctx.fillRect(cx - 7 * u, cy, 3 * u, 4 * u);
    ctx.fillRect(cx - 1.5 * u, cy - 2 * u, 3 * u, 6 * u);
    ctx.fillRect(cx + 4 * u, cy, 3 * u, 4 * u);
    ctx.fillStyle = '#ff6fb5';
    ctx.fillRect(cx - 1 * u, cy + 5 * u, 2 * u, 2 * u);
    ctx.restore();
  }

  private drawBubble(ctx: CanvasRenderingContext2D, text: string, ax: number, ay: number, now: number): void {
    if (text !== this.bubble.text) this.bubble = { text, t0: now };
    const pop = Math.min(1, (now - this.bubble.t0) / 180);
    ctx.save();
    ctx.font = '700 14px ui-rounded, "SF Pro Rounded", system-ui, sans-serif';
    const tw = ctx.measureText(text).width;
    const w = tw + 26;
    const h = 32;
    let x = ax - w + 30;
    x = Math.max(10, Math.min(this.w - w - 10, x));
    const y = ay - h - 12;
    ctx.globalAlpha = pop;
    ctx.translate(x + w / 2, y + h / 2);
    ctx.scale(0.85 + 0.15 * pop, 0.85 + 0.15 * pop);
    ctx.translate(-w / 2, -h / 2);
    // pixel-cornered bubble
    ctx.fillStyle = '#3a2366';
    ctx.fillRect(2, 0, w - 4, h);
    ctx.fillRect(0, 2, w, h - 4);
    ctx.fillStyle = '#fff7fd';
    ctx.fillRect(4, 2, w - 8, h - 4);
    ctx.fillRect(2, 4, w - 4, h - 8);
    // tail
    ctx.fillStyle = '#3a2366';
    ctx.fillRect(w - 46, h, 10, 4);
    ctx.fillRect(w - 44, h + 4, 6, 4);
    ctx.fillStyle = '#fff7fd';
    ctx.fillRect(w - 44, h - 2, 6, 4);
    ctx.fillRect(w - 42, h + 2, 2, 3);
    ctx.fillStyle = '#5b3a8c';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 13, h / 2 + 1);
    ctx.restore();
  }

  private drawYassOverlay(ctx: CanvasRenderingContext2D, now: number, v: ViewState): void {
    ctx.save();
    // dreamy pink-gold vignette
    const g = ctx.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * 0.35, this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.75);
    g.addColorStop(0, 'rgba(255,170,220,0)');
    g.addColorStop(1, 'rgba(255,120,200,0.28)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
    if (!v.settings.reducedMotion) {
      // floating glitter
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 26; i++) {
        const x = ((i * 733 + now * 0.012 * (1 + (i % 3))) % (this.w + 40)) - 20;
        const y = this.h - (((i * 389 + now * 0.03 * (1 + (i % 4))) % (this.h + 40)) - 20);
        const tw = Math.max(0, Math.sin(now / 260 + i * 2.1));
        ctx.fillStyle = i % 2 ? `rgba(255,230,160,${tw})` : `rgba(255,200,240,${tw})`;
        const s = 2 + (i % 3);
        ctx.fillRect(x - s, y, s * 3, s);
        ctx.fillRect(x, y - s, s, s * 3);
      }
    }
    ctx.restore();
  }
}
