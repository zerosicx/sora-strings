// Karplus–Strong plucked string, rendered in plain JS into a Float32Array.
// Rendering offline (per note, cached) sidesteps the 128-sample minimum feedback delay
// of native DelayNode loops, so high notes stay in tune without an AudioWorklet.

export interface KSOptions {
  seconds: number;
  /** 0..1: excitation brightness (lowpass on the noise burst). */
  brightness: number;
  /** Seconds for the note to decay by 60 dB. */
  t60: number;
  /** Pluck position along the string 0..1 (comb filter on the excitation). */
  pluckPos: number;
  seed: number;
}

/** Small deterministic PRNG (mulberry32) so renders are reproducible in tests. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function renderKS(freq: number, sampleRate: number, o: KSOptions): Float32Array<ArrayBuffer> {
  const n = Math.max(1, Math.floor(o.seconds * sampleRate));
  const out = new Float32Array(n);
  // Loop delay: integer part N plus fractional part handled by a first-order allpass.
  // The two-point averaging loss filter contributes 0.5 samples of delay.
  const period = sampleRate / freq;
  let N = Math.floor(period - 0.5);
  let frac = period - 0.5 - N;
  if (frac < 0.1) {
    N -= 1;
    frac += 1;
  }
  N = Math.max(2, N);
  const C = (1 - frac) / (1 + frac);

  // Per-loop gain so amplitude decays 60 dB in t60 seconds.
  const loops = (o.t60 * sampleRate) / period;
  const rho = Math.pow(10, -3 / Math.max(loops, 1));

  // Excitation: lowpassed noise, then comb for pluck position, then DC removal.
  const rand = rng(o.seed);
  const buf = new Float32Array(N);
  const a = 0.15 + 0.85 * Math.min(Math.max(o.brightness, 0), 1);
  let lp = 0;
  for (let i = 0; i < N; i++) {
    lp += a * (rand() * 2 - 1 - lp);
    buf[i] = lp;
  }
  const pd = Math.max(1, Math.round(N * Math.min(Math.max(o.pluckPos, 0.05), 0.5)));
  const ex = new Float32Array(N);
  for (let i = 0; i < N; i++) ex[i] = buf[i] - (i >= pd ? buf[i - pd] : 0);
  let mean = 0;
  for (let i = 0; i < N; i++) mean += ex[i];
  mean /= N;
  let peak = 1e-9;
  for (let i = 0; i < N; i++) {
    ex[i] -= mean;
    peak = Math.max(peak, Math.abs(ex[i]));
  }
  for (let i = 0; i < N; i++) buf[i] = ex[i] / peak;

  let idx = 0;
  let prevX = 0; // allpass state
  let prevY = 0;
  let last = buf[N - 1];
  for (let i = 0; i < n; i++) {
    const cur = buf[idx];
    // Loss filter: two-point average.
    const avg = 0.5 * (cur + last) * rho;
    last = cur;
    // Fractional delay allpass.
    const y = C * avg + prevX - C * prevY;
    prevX = avg;
    prevY = y;
    out[i] = cur;
    buf[idx] = y;
    idx = idx + 1 === N ? 0 : idx + 1;
  }

  // Short attack de-click and a tail fade so buffers end at silence.
  const fadeIn = Math.min(n, Math.floor(sampleRate * 0.0015));
  for (let i = 0; i < fadeIn; i++) out[i] *= i / fadeIn;
  const fadeOut = Math.min(n, Math.floor(sampleRate * 0.08));
  for (let i = 0; i < fadeOut; i++) out[n - 1 - i] *= i / fadeOut;
  return out;
}

/** Autocorrelation pitch estimate - used by tests to check tuning. */
export function estimatePitch(x: Float32Array, sampleRate: number, fMin = 50, fMax = 2000): number {
  const start = Math.floor(sampleRate * 0.05);
  const len = Math.min(x.length - start, Math.floor(sampleRate * 0.1));
  const minLag = Math.floor(sampleRate / fMax);
  const maxLag = Math.floor(sampleRate / fMin);
  let best = minLag;
  let bestV = -Infinity;
  const vals: number[] = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i < len - maxLag; i++) s += x[start + i] * x[start + i + lag];
    vals[lag] = s;
    if (s > bestV) {
      bestV = s;
      best = lag;
    }
  }
  // Prefer the first lag that reaches 90% of the max (avoids octave errors), then refine parabolically.
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (vals[lag] >= 0.9 * bestV && vals[lag] >= vals[lag - 1] && vals[lag] >= vals[lag + 1]) {
      best = lag;
      break;
    }
  }
  const y0 = vals[best - 1] ?? vals[best];
  const y1 = vals[best];
  const y2 = vals[best + 1] ?? vals[best];
  const d = y0 - 2 * y1 + y2;
  const shift = d !== 0 ? (0.5 * (y0 - y2)) / d : 0;
  return sampleRate / (best + shift);
}
