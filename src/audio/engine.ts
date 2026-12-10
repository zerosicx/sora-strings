import type { PluckEvent } from '../core/instrument';
import { midiToHz } from '../core/pitch';
import { renderKS, rng } from './ks';

export const MAX_VOICES = 12;

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  start: number;
  end: number;
  eventId: number;
}

/**
 * Native Web Audio pluck engine. No nodes are created per animation frame - only per pluck event.
 * Chain: voice(src -> lowpass -> gain) -> bus -> [dry, convolver(reverb)] -> limiter -> master -> out
 */
export class AudioEngine {
  ctx: AudioContext | null = null;
  private bus!: GainNode;
  private wet!: GainNode;
  private master!: GainNode;
  private cache = new Map<number, AudioBuffer>();
  private sparkleCache = new Map<number, AudioBuffer>();
  private voices: Voice[] = [];
  private _muted = false;
  private _yass = false;
  /** Ids of events actually scheduled - lets tests confirm audio and visuals share events. */
  readonly scheduledIds: number[] = [];
  /** Latency proxy samples (ms): event input timestamp -> scheduling call. */
  readonly latencies: number[] = [];

  get started(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  get state(): AudioContextState | 'none' {
    return this.ctx?.state ?? 'none';
  }

  get activeVoices(): number {
    this.reap();
    return this.voices.length;
  }

  /** Must be called from a user gesture. */
  async start(): Promise<void> {
    if (!this.ctx) {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      this.ctx = ctx;
      this.bus = ctx.createGain();
      this.bus.gain.value = 0.9;
      const dry = ctx.createGain();
      dry.gain.value = 0.85;
      this.wet = ctx.createGain();
      this.wet.gain.value = 0.28;
      const verb = ctx.createConvolver();
      verb.buffer = this.makeImpulse(ctx, 2.6);
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -10;
      limiter.knee.value = 4;
      limiter.ratio.value = 16;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.15;
      this.master = ctx.createGain();
      this.master.gain.value = this._muted ? 0 : 0.8;
      this.bus.connect(dry).connect(limiter);
      this.bus.connect(verb).connect(this.wet).connect(limiter);
      limiter.connect(this.master).connect(ctx.destination);
      // Pre-render the playable range during idle time so the first pluck is instant.
      queueMicrotask(() => this.prewarm());
    }
    // resume() stays pending forever if the browser hasn't seen a user gesture yet;
    // never let callers hang on it. A later gesture calls start() again.
    if (this.ctx.state !== 'running') await Promise.race([this.ctx.resume(), new Promise((r) => setTimeout(r, 250))]);
  }

  private prewarmQueue: number[] = [];
  private prewarm(): void {
    if (!this.prewarmQueue.length) this.prewarmQueue = this.wanted.filter((m) => !this.cache.has(m));
    // Render a few notes per idle slice so switching scale/octave never stalls a frame.
    const step = () => {
      for (let k = 0; k < 3 && this.prewarmQueue.length; k++) this.bufferFor(this.prewarmQueue.shift()!);
      if (this.prewarmQueue.length) setTimeout(step, 16);
    };
    step();
  }

  private wanted: number[] = [48, 50, 52, 55, 57, 60, 62, 64, 67, 69, 72, 74, 76, 79, 81, 84];
  /** Tell the engine which notes are playable now (scale/octave change) so it can pre-render them. */
  setPlayable(midis: number[]): void {
    this.wanted = midis;
    this.prewarmQueue = midis.filter((m) => !this.cache.has(m));
    if (this.ctx) this.prewarm();
  }

  set muted(v: boolean) {
    this._muted = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v ? 0 : 0.8, this.ctx.currentTime, 0.02);
  }
  get muted(): boolean {
    return this._muted;
  }

  set yassify(v: boolean) {
    this._yass = v;
    if (this.ctx) this.wet.gain.setTargetAtTime(v ? 0.45 : 0.28, this.ctx.currentTime, 0.1);
  }

  /** Original procedural reverb: stereo exponentially-decaying filtered noise. */
  private makeImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
    const n = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      const r = rng(101 + ch);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const tt = i / ctx.sampleRate;
        lp += 0.35 * (r() * 2 - 1 - lp);
        d[i] = lp * Math.exp(-tt * 2.7) * (i < 200 ? i / 200 : 1);
      }
    }
    return buf;
  }

  private bufferFor(midi: number): AudioBuffer {
    let b = this.cache.get(midi);
    if (b) return b;
    const ctx = this.ctx!;
    const f = midiToHz(midi);
    // Low notes ring longer.
    const t60 = Math.max(0.9, Math.min(4.2, 3.2 - ((midi - 48) / 36) * 2.0));
    const data = renderKS(f, ctx.sampleRate, { seconds: t60 * 0.9 + 0.2, brightness: 0.75, t60, pluckPos: 0.18, seed: midi * 31 + 5 });
    b = ctx.createBuffer(1, data.length, ctx.sampleRate);
    b.copyToChannel(data, 0);
    this.cache.set(midi, b);
    return b;
  }

  /** A soft bell-ish shimmer one octave up, for yassify mode. Rendered once per note. */
  private sparkleFor(midi: number): AudioBuffer {
    let b = this.sparkleCache.get(midi);
    if (b) return b;
    const ctx = this.ctx!;
    const n = Math.floor(ctx.sampleRate * 0.9);
    const f = midiToHz(midi + 12);
    const data = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const tt = i / ctx.sampleRate;
      const env = Math.min(1, tt * 400) * Math.exp(-tt * 5);
      data[i] = env * (0.6 * Math.sin(2 * Math.PI * f * tt) + 0.25 * Math.sin(2 * Math.PI * f * 2.01 * tt) + 0.1 * Math.sin(2 * Math.PI * f * 3.98 * tt));
    }
    b = ctx.createBuffer(1, n, ctx.sampleRate);
    b.copyToChannel(data, 0);
    this.sparkleCache.set(midi, b);
    return b;
  }

  private reap(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.voices = this.voices.filter((v) => v.end > now);
  }

  /** Schedule one pluck. Returns false if audio is not running (visuals still play). */
  play(e: PluckEvent, nowMs: number = performance.now()): boolean {
    if (!this.ctx || this.ctx.state !== 'running') return false;
    const ctx = this.ctx;
    this.reap();
    const when = ctx.currentTime + Math.max(0, e.offsetMs) / 1000 + 0.005;

    // Voice stealing: fade the oldest out quickly.
    while (this.voices.length >= MAX_VOICES) {
      const old = this.voices.shift()!;
      try {
        old.gain.gain.cancelScheduledValues(ctx.currentTime);
        old.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.005);
        old.src.stop(ctx.currentTime + 0.03);
      } catch {
        /* already stopped */
      }
    }

    const buf = this.bufferFor(e.midi);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900 + e.brightness * e.brightness * 9000;
    // Laptop speakers barely reproduce < 100 Hz: give low notes a little extra level.
    const lowBoost = e.midi < 48 ? 1 + (48 - e.midi) * 0.035 : 1;
    lp.Q.value = 0.5;
    const g = ctx.createGain();
    g.gain.value = (0.18 + e.velocity * 0.55) * lowBoost;
    src.connect(lp).connect(g).connect(this.bus);
    src.start(when);
    const end = when + buf.duration;
    src.stop(end);
    this.voices.push({ src, gain: g, start: when, end, eventId: e.id });

    if (this._yass && this.voices.length < MAX_VOICES) {
      const s = ctx.createBufferSource();
      s.buffer = this.sparkleFor(e.midi);
      const sg = ctx.createGain();
      sg.gain.value = 0.05 + e.velocity * 0.07;
      s.connect(sg).connect(this.bus);
      s.start(when + 0.01);
      s.stop(when + 0.01 + s.buffer.duration);
    }

    this.scheduledIds.push(e.id);
    if (this.scheduledIds.length > 512) this.scheduledIds.splice(0, 256);
    this.latencies.push(nowMs - e.at);
    if (this.latencies.length > 2000) this.latencies.splice(0, 1000);
    return true;
  }

  latencyStats(): { n: number; p50: number; p95: number } {
    const xs = [...this.latencies].sort((a, b) => a - b);
    const q = (p: number) => (xs.length ? xs[Math.min(xs.length - 1, Math.floor(p * xs.length))] : NaN);
    return { n: xs.length, p50: q(0.5), p95: q(0.95) };
  }

  async stop(): Promise<void> {
    await this.ctx?.suspend();
  }
}
