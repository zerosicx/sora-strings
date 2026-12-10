import {
  type Vec2,
  clamp,
  dist,
  intersectSegments,
  normalSpeed,
  signedLineDistance,
  toAspect,
} from './geometry';
import { DEFAULT_PITCH, type PitchConfig, colourForMidi, midiForLength } from './pitch';

export interface StringModel {
  id: number;
  /** Endpoints in image space (normalised, un-mirrored camera frame). */
  a: Vec2;
  b: Vec2;
  midi: number;
  colour: string;
  createdAt: number;
}

export interface PluckEvent {
  id: number;
  stringId: number;
  fingerId: string;
  /** Input timestamp (ms) of the frame that detected the crossing. */
  at: number;
  /** Offset (ms, >= 0) to delay scheduling so strum order inside one frame is kept. */
  offsetMs: number;
  /** Fraction along the sweep (0..1) - the sort key. */
  sweepT: number;
  /** Fraction along the string where it was hit (0..1). */
  u: number;
  velocity: number;
  brightness: number;
  midi: number;
  /** Image-space hit point. */
  point: Vec2;
}

export interface InstrumentOptions {
  maxStrings: number;
  minLength: number; // aspect units
  minNormalSpeed: number; // aspect units / s
  deadband: number; // aspect units
  cooldownMs: number;
  endMargin: number; // u margin at anchors that cannot be plucked
  maxOffsetMs: number;
  staleMs: number; // finger history older than this is discarded
}

export const DEFAULT_INSTRUMENT: InstrumentOptions = {
  maxStrings: 12,
  minLength: 0.06,
  minNormalSpeed: 0.25,
  deadband: 0.012,
  cooldownMs: 90,
  endMargin: 0.02,
  maxOffsetMs: 40,
  staleMs: 150,
};

interface PairState {
  armed: boolean;
  lastHit: number;
}

interface FingerState {
  p: Vec2; // aspect space
  t: number;
  pairs: Map<number, PairState>;
}

export interface FingerSample {
  fingerId: string;
  p: Vec2; // image space
}

export class Instrument {
  readonly opts: InstrumentOptions;
  strings: StringModel[] = [];
  aspect: number;
  /** Scale + octave window used for every string's pitch. */
  pitch: PitchConfig = { ...DEFAULT_PITCH };
  private nextStringId = 1;
  private nextEventId = 1;
  private fingers = new Map<string, FingerState>();

  constructor(aspect = 16 / 9, opts: Partial<InstrumentOptions> = {}) {
    this.aspect = aspect;
    this.opts = { ...DEFAULT_INSTRUMENT, ...opts };
  }

  /** Change scale / octave: every string is re-tuned in place (positions untouched). */
  setPitch(cfg: Partial<PitchConfig>): void {
    this.pitch = { ...this.pitch, ...cfg };
    for (const s of this.strings) this.repitch(s);
  }

  setAspect(aspect: number): void {
    if (Math.abs(aspect - this.aspect) < 1e-9) return;
    // Image-space endpoints are preserved; only measurements change. Re-pitch to match.
    this.aspect = aspect;
    for (const s of this.strings) this.repitch(s);
    this.fingers.clear();
  }

  lengthOf(a: Vec2, b: Vec2): number {
    return dist(toAspect(a, this.aspect), toAspect(b, this.aspect));
  }

  /** Returns the created string, or null if it is too short. Evicts the oldest past the cap. */
  addString(a: Vec2, b: Vec2, now = 0): StringModel | null {
    const l = this.lengthOf(a, b);
    if (!(l >= this.opts.minLength)) return null;
    const midi = midiForLength(l, this.pitch);
    const s: StringModel = { id: this.nextStringId++, a: { ...a }, b: { ...b }, midi, colour: colourForMidi(midi), createdAt: now };
    this.strings.push(s);
    while (this.strings.length > this.opts.maxStrings) this.strings.shift();
    this.resetPairs();
    return s;
  }

  get(id: number): StringModel | undefined {
    return this.strings.find((s) => s.id === id);
  }

  /** Move an endpoint (used for both live edit preview and commit). */
  setEndpoint(id: number, which: 'a' | 'b', p: Vec2, repitch: boolean): void {
    const s = this.get(id);
    if (!s) return;
    s[which] = { ...p };
    if (repitch) this.repitch(s);
    this.resetPairs(id);
  }

  repitch(s: StringModel): void {
    s.midi = midiForLength(this.lengthOf(s.a, s.b), this.pitch);
    s.colour = colourForMidi(s.midi);
  }

  undo(): StringModel | undefined {
    const s = this.strings.pop();
    this.resetPairs();
    return s;
  }

  clear(): void {
    this.strings = [];
    this.resetPairs();
  }

  /** Nearest endpoint within radius (aspect units); returns null if none or ambiguous (>1 within radius). */
  endpointNear(p: Vec2, radius: number): { id: number; which: 'a' | 'b'; d: number } | null {
    const pa = toAspect(p, this.aspect);
    const hits: { id: number; which: 'a' | 'b'; d: number }[] = [];
    for (const s of this.strings) {
      for (const which of ['a', 'b'] as const) {
        const d = dist(pa, toAspect(s[which], this.aspect));
        if (d <= radius) hits.push({ id: s.id, which, d });
      }
    }
    if (hits.length !== 1) {
      if (hits.length === 0) return null;
      // Overlapping endpoints: only accept if one is clearly closest.
      hits.sort((x, y) => x.d - y.d);
      if (hits[1].d - hits[0].d < radius * 0.35) return null;
    }
    return hits[0];
  }

  dropFinger(fingerId: string): void {
    this.fingers.delete(fingerId);
  }

  dropAllFingers(): void {
    this.fingers.clear();
  }

  activeFingers(): string[] {
    return [...this.fingers.keys()];
  }

  private resetPairs(stringId?: number): void {
    for (const f of this.fingers.values()) {
      if (stringId === undefined) f.pairs.clear();
      else f.pairs.delete(stringId);
    }
  }

  /**
   * Advance fingertips to their new positions at time t (ms) and return pluck events
   * for every finite-string crossing, sorted by crossing order within the frame.
   */
  updateFingers(samples: FingerSample[], t: number, staleMs = this.opts.staleMs): PluckEvent[] {
    const o = this.opts;
    const candidates: Omit<PluckEvent, 'id'>[] = [];

    for (const smp of samples) {
      const p1 = toAspect(smp.p, this.aspect);
      const prev = this.fingers.get(smp.fingerId);
      if (!prev || t - prev.t > staleMs || t <= prev.t) {
        // New / stale / non-monotonic: start a fresh history, never pluck from it.
        // (A captured pointer passes staleMs = Infinity: it cannot lose tracking while held still.)
        this.fingers.set(smp.fingerId, { p: p1, t, pairs: prev && t - prev.t <= staleMs ? prev.pairs : new Map() });
        continue;
      }
      const p0 = prev.p;
      const dtMs = t - prev.t;
      const dtSec = dtMs / 1000;

      for (const s of this.strings) {
        const a = toAspect(s.a, this.aspect);
        const b = toAspect(s.b, this.aspect);
        let pair = prev.pairs.get(s.id);
        if (!pair) {
          pair = { armed: true, lastHit: -Infinity };
          prev.pairs.set(s.id, pair);
        }
        // Re-arm when the finger is clear of the dead band and the cooldown has passed.
        if (!pair.armed && Math.abs(signedLineDistance(p0, a, b)) >= o.deadband && t - pair.lastHit >= o.cooldownMs) {
          pair.armed = true;
        }
        const hit = intersectSegments(p0, p1, a, b);
        if (!hit) continue;
        if (hit.u < o.endMargin || hit.u > 1 - o.endMargin) continue;
        if (!pair.armed || t - pair.lastHit < o.cooldownMs) continue;
        const sp = normalSpeed(p0, p1, a, b, dtSec);
        if (sp < o.minNormalSpeed) continue;

        pair.armed = false;
        pair.lastHit = t;
        const velocity = clamp(0.15 + (sp - o.minNormalSpeed) / 3.0, 0.15, 1);
        const brightness = clamp(0.35 + Math.abs(hit.u - 0.5) * 1.1, 0.35, 0.9);
        const hitAspect = { x: p0.x + (p1.x - p0.x) * hit.t, y: p0.y + (p1.y - p0.y) * hit.t };
        candidates.push({
          stringId: s.id,
          fingerId: smp.fingerId,
          at: t,
          offsetMs: Math.max(0, hit.t * Math.min(dtMs, o.maxOffsetMs)),
          sweepT: hit.t,
          u: hit.u,
          velocity,
          brightness,
          midi: s.midi,
          point: { x: hitAspect.x / this.aspect, y: hitAspect.y },
        });
      }
      prev.p = p1;
      prev.t = t;
    }

    candidates.sort((x, y) => x.offsetMs - y.offsetMs || x.sweepT - y.sweepT);
    return candidates.map((c) => ({ ...c, id: this.nextEventId++ }));
  }
}
