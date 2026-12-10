import { type Vec2, dist, mid, toAspect } from '../core/geometry';
import { type Instrument, type PluckEvent, type StringModel } from '../core/instrument';
import { hysteresisMidi } from '../core/pitch';
import { OneEuro2D } from './oneEuro';

/** One detected hand, as delivered by the tracker or a replay fixture. Image space, un-mirrored. */
export interface RawHand {
  landmarks: { x: number; y: number; z?: number }[];
  handedness?: string;
  score?: number;
}

export interface HandFrame {
  /** Timestamp in ms (monotonic within a session). */
  t: number;
  hands: RawHand[];
}

export const LM = { WRIST: 0, THUMB_TIP: 4, INDEX_TIP: 8, MIDDLE_MCP: 9 } as const;

export interface GestureOptions {
  pinchClose: number;
  pinchOpen: number;
  stableFrames: number;
  matchRadius: number; // aspect units, for hand identity
  staleMs: number;
  minDraftStart: number; // aspect units between pinches to start a draft
  grabRadius: number; // aspect units, endpoint grab
  smoothMinCutoff: number;
  smoothBeta: number;
}

export const DEFAULT_GESTURES: GestureOptions = {
  pinchClose: 0.25,
  pinchOpen: 0.38,
  stableFrames: 2,
  matchRadius: 0.9,
  staleMs: 150,
  minDraftStart: 0.08,
  grabRadius: 0.06,
  smoothMinCutoff: 1.5,
  smoothBeta: 3,
};

export interface TrackedHand {
  id: number;
  wrist: Vec2;
  pinch: Vec2;
  tip: Vec2;
  gap: number;
  pinched: boolean;
  justClosed: boolean;
  justOpened: boolean;
  landmarks: { x: number; y: number }[];
  handedness?: string;
  lastT: number;
}

interface HandInternal extends TrackedHand {
  filters: { wrist: OneEuro2D; thumb: OneEuro2D; index: OneEuro2D; mcp: OneEuro2D };
  streak: number; // consecutive frames disagreeing with current pinch state
  /** Recent pinch points, newest last (for release commit). */
  pinchHistory: Vec2[];
}

export type GestureState =
  | { kind: 'idle' }
  | { kind: 'draft'; handA: number; handB: number; a: Vec2; b: Vec2; midi: number; history: [Vec2, Vec2][] }
  | { kind: 'edit'; hand: number; stringId: number; which: 'a' | 'b'; original: Vec2; midi: number }
  | { kind: 'rearm' };

export type GestureEvent =
  | { type: 'draft-start'; t: number }
  | { type: 'commit'; t: number; string: StringModel }
  | { type: 'cancel'; t: number; reason: 'short' | 'lost' }
  | { type: 'edit-start'; t: number; stringId: number }
  | { type: 'edit-commit'; t: number; stringId: number }
  | { type: 'edit-cancel'; t: number; stringId: number };

export interface GestureOutput {
  plucks: PluckEvent[];
  events: GestureEvent[];
  state: GestureState;
  hands: TrackedHand[];
}

export class GestureEngine {
  readonly opts: GestureOptions;
  state: GestureState = { kind: 'idle' };
  private hands: HandInternal[] = [];
  private nextHandId = 1;
  private lastFrameT: number | null = null;
  /** EMA of the inter-frame interval, so slow trackers aren't treated as permanently stale. */
  private frameEma: number | null = null;

  /** Stale threshold: max(staleMs, 3 x typical frame interval), capped at 600 ms. */
  get staleThreshold(): number {
    const ema = this.frameEma ?? 0;
    return Math.min(600, Math.max(this.opts.staleMs, ema * 3));
  }

  constructor(
    private instrument: Instrument,
    opts: Partial<GestureOptions> = {},
  ) {
    this.opts = { ...DEFAULT_GESTURES, ...opts };
  }

  get trackedHands(): TrackedHand[] {
    return this.hands;
  }

  /** Drop everything (camera stopped, device switched). Never commits. */
  reset(): GestureEvent[] {
    const events: GestureEvent[] = [];
    this.cancelActive(this.lastFrameT ?? 0, events);
    for (const h of this.hands) this.instrument.dropFinger(`h${h.id}`);
    this.hands = [];
    this.lastFrameT = null;
    this.state = { kind: 'idle' };
    return events;
  }

  process(frame: HandFrame): GestureOutput {
    const events: GestureEvent[] = [];
    const t = frame.t;
    const aspect = this.instrument.aspect;

    // Stale or out-of-order frame -> treat as total tracking loss first.
    const stale = this.staleThreshold;
    if (this.lastFrameT !== null && t > this.lastFrameT && t - this.lastFrameT <= 600) {
      const dt = t - this.lastFrameT;
      this.frameEma = this.frameEma === null ? dt : this.frameEma * 0.9 + dt * 0.1;
    }
    if (this.lastFrameT !== null && (t - this.lastFrameT > stale || t <= this.lastFrameT)) {
      this.cancelActive(t, events);
      for (const h of this.hands) this.instrument.dropFinger(`h${h.id}`);
      this.hands = [];
      if (this.state.kind !== 'idle') this.state = { kind: 'rearm' };
    }
    this.lastFrameT = t;

    // --- Identity: greedy nearest-wrist matching in aspect space ---
    const incoming = frame.hands.filter((h) => h.landmarks && h.landmarks.length >= 21);
    const pairs: { i: number; j: number; d: number }[] = [];
    incoming.forEach((rh, i) => {
      const w = toAspect(rh.landmarks[LM.WRIST], aspect);
      this.hands.forEach((h, j) => {
        const d = dist(w, toAspect(h.wrist, aspect));
        if (d <= this.opts.matchRadius) pairs.push({ i, j, d });
      });
    });
    pairs.sort((a, b) => a.d - b.d);
    const usedI = new Set<number>();
    const usedJ = new Set<number>();
    const assignment = new Map<number, HandInternal>();
    for (const p of pairs) {
      if (usedI.has(p.i) || usedJ.has(p.j)) continue;
      usedI.add(p.i);
      usedJ.add(p.j);
      assignment.set(p.i, this.hands[p.j]);
    }
    const lost = this.hands.filter((_, j) => !usedJ.has(j));
    const next: HandInternal[] = [];
    incoming.forEach((rh, i) => {
      let h = assignment.get(i);
      if (!h) h = this.newHand(rh, t);
      this.updateHand(h, rh, t);
      next.push(h);
    });

    // --- Lost hands: cancel anything they participate in; clear finger history ---
    for (const h of lost) {
      this.instrument.dropFinger(`h${h.id}`);
      if (this.involves(h.id)) this.cancelActive(t, events);
    }
    this.hands = next;

    // --- State machine ---
    this.step(t, events);

    // --- Plucks from free (non-pinched, non-busy) fingertips ---
    const samples = [];
    for (const h of this.hands) {
      const busy = this.involves(h.id);
      if (h.pinched || busy || h.justOpened) {
        this.instrument.dropFinger(`h${h.id}`);
        continue;
      }
      samples.push({ fingerId: `h${h.id}`, p: h.tip });
    }
    const plucks = this.instrument.updateFingers(samples, t, stale);
    return { plucks, events, state: this.state, hands: this.hands };
  }

  private newHand(rh: RawHand, t: number): HandInternal {
    const f = () => new OneEuro2D(this.opts.smoothMinCutoff, this.opts.smoothBeta);
    const w = rh.landmarks[LM.WRIST];
    return {
      id: this.nextHandId++,
      wrist: { x: w.x, y: w.y },
      pinch: { x: w.x, y: w.y },
      tip: { x: w.x, y: w.y },
      gap: 1,
      pinched: false,
      justClosed: false,
      justOpened: false,
      landmarks: [],
      lastT: t,
      filters: { wrist: f(), thumb: f(), index: f(), mcp: f() },
      streak: 0,
      pinchHistory: [],
    };
  }

  private updateHand(h: HandInternal, rh: RawHand, t: number): void {
    const aspect = this.instrument.aspect;
    const L = rh.landmarks;
    const wrist = h.filters.wrist.filter(L[LM.WRIST], t);
    const thumb = h.filters.thumb.filter(L[LM.THUMB_TIP], t);
    const index = h.filters.index.filter(L[LM.INDEX_TIP], t);
    const mcp = h.filters.mcp.filter(L[LM.MIDDLE_MCP], t);
    const palm = Math.max(dist(toAspect(wrist, aspect), toAspect(mcp, aspect)), 1e-4);
    const gap = dist(toAspect(thumb, aspect), toAspect(index, aspect)) / palm;

    h.wrist = wrist;
    h.tip = index;
    h.pinch = mid(thumb, index);
    h.gap = gap;
    h.landmarks = L.map((p) => ({ x: p.x, y: p.y }));
    h.handedness = rh.handedness;
    h.lastT = t;
    h.justClosed = false;
    h.justOpened = false;

    const wants = h.pinched ? gap < this.opts.pinchOpen : gap < this.opts.pinchClose;
    if (wants !== h.pinched) {
      h.streak++;
      if (h.streak >= this.opts.stableFrames) {
        h.pinched = wants;
        h.streak = 0;
        if (wants) h.justClosed = true;
        else h.justOpened = true;
      }
    } else {
      h.streak = 0;
    }
    if (h.pinched) {
      h.pinchHistory.push(h.pinch);
      if (h.pinchHistory.length > 4) h.pinchHistory.shift();
    } else if (!h.justOpened) {
      h.pinchHistory = [];
    }
  }

  private involves(handId: number): boolean {
    const s = this.state;
    if (s.kind === 'draft') return s.handA === handId || s.handB === handId;
    if (s.kind === 'edit') return s.hand === handId;
    return false;
  }

  private hand(id: number): HandInternal | undefined {
    return this.hands.find((h) => h.id === id);
  }

  private cancelActive(t: number, events: GestureEvent[]): void {
    const s = this.state;
    if (s.kind === 'draft') {
      events.push({ type: 'cancel', t, reason: 'lost' });
      this.state = { kind: 'rearm' };
    } else if (s.kind === 'edit') {
      this.instrument.setEndpoint(s.stringId, s.which, s.original, true);
      events.push({ type: 'edit-cancel', t, stringId: s.stringId });
      this.state = { kind: 'rearm' };
    }
  }

  /** The pinch position from just before the release began (release motion moves the pinch point). */
  private preRelease(h: HandInternal): Vec2 {
    const hist = h.pinchHistory;
    if (hist.length === 0) return h.pinch;
    return hist[Math.max(0, hist.length - 1 - this.opts.stableFrames)] ?? hist[0];
  }

  private step(t: number, events: GestureEvent[]): void {
    const s = this.state;
    const pinched = this.hands.filter((h) => h.pinched);

    if (s.kind === 'rearm') {
      if (pinched.length === 0) this.state = { kind: 'idle' };
      return;
    }

    if (s.kind === 'idle') {
      if (pinched.length >= 2) {
        const [h1, h2] = pinched;
        if (dist(toAspect(h1.pinch, this.instrument.aspect), toAspect(h2.pinch, this.instrument.aspect)) >= this.opts.minDraftStart) {
          const l = this.instrument.lengthOf(h1.pinch, h2.pinch);
          this.state = { kind: 'draft', handA: h1.id, handB: h2.id, a: h1.pinch, b: h2.pinch, midi: hysteresisMidi(l, null, this.instrument.pitch), history: [[h1.pinch, h2.pinch]] };
          events.push({ type: 'draft-start', t });
        }
        return;
      }
      if (pinched.length === 1 && pinched[0].justClosed) {
        const h = pinched[0];
        const near = this.instrument.endpointNear(h.pinch, this.opts.grabRadius);
        if (near) {
          const str = this.instrument.get(near.id)!;
          this.state = { kind: 'edit', hand: h.id, stringId: near.id, which: near.which, original: { ...str[near.which] }, midi: str.midi };
          events.push({ type: 'edit-start', t, stringId: near.id });
        }
      }
      return;
    }

    if (s.kind === 'draft') {
      const hA = this.hand(s.handA);
      const hB = this.hand(s.handB);
      if (!hA || !hB) {
        this.cancelActive(t, events);
        return;
      }
      if (hA.pinched && hB.pinched) {
        s.a = hA.pinch;
        s.b = hB.pinch;
        s.history.push([s.a, s.b]);
        if (s.history.length > 4) s.history.shift();
        s.midi = hysteresisMidi(this.instrument.lengthOf(s.a, s.b), s.midi, this.instrument.pitch);
        return;
      }
      // Deliberate release by either hand commits once, from the pre-release positions.
      const idx = Math.max(0, s.history.length - 1 - this.opts.stableFrames);
      const [a, b] = s.history[idx] ?? [s.a, s.b];
      const str = this.instrument.addString(a, b, t);
      if (str) events.push({ type: 'commit', t, string: str });
      else events.push({ type: 'cancel', t, reason: 'short' });
      this.state = { kind: 'rearm' };
      return;
    }

    if (s.kind === 'edit') {
      const h = this.hand(s.hand);
      if (!h) {
        this.cancelActive(t, events);
        return;
      }
      if (h.pinched) {
        this.instrument.setEndpoint(s.stringId, s.which, h.pinch, false);
        const str = this.instrument.get(s.stringId);
        if (str) s.midi = hysteresisMidi(this.instrument.lengthOf(str.a, str.b), s.midi, this.instrument.pitch);
        return;
      }
      const p = this.preRelease(h);
      const str = this.instrument.get(s.stringId);
      if (str) {
        const other = s.which === 'a' ? str.b : str.a;
        if (this.instrument.lengthOf(p, other) >= this.instrument.opts.minLength) {
          this.instrument.setEndpoint(s.stringId, s.which, p, true);
          events.push({ type: 'edit-commit', t, stringId: s.stringId });
        } else {
          this.instrument.setEndpoint(s.stringId, s.which, s.original, true);
          events.push({ type: 'edit-cancel', t, stringId: s.stringId });
        }
      }
      this.state = { kind: 'rearm' };
    }
  }
}
