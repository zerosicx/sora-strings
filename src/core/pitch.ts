// Original tuning choice: shorter string = higher note, snapped to a chosen scale.
// The playable window is 3 octaves (C3–C6 at octave shift 0) and can be shifted
// down to reach the C2/C1 range or up for sparkly high notes.

export const L_REF = 0.6; // aspect units -> middle C (before octave shift)
export const BASE_MIN = 48; // C3
export const BASE_MAX = 84; // C6
/** @deprecated kept for the default (octave 0) window */
export const MIDI_MIN = BASE_MIN;
/** @deprecated kept for the default (octave 0) window */
export const MIDI_MAX = BASE_MAX;
export const HYSTERESIS = 0.6; // semitones
export const OCTAVE_MIN = -2;
export const OCTAVE_MAX = 1;

export type ScaleName = 'pentatonic' | 'major' | 'minor' | 'chromatic';
export const SCALES: Record<ScaleName, { label: string; pcs: number[] }> = {
  pentatonic: { label: 'C major pentatonic', pcs: [0, 2, 4, 7, 9] },
  major: { label: 'C major', pcs: [0, 2, 4, 5, 7, 9, 11] },
  minor: { label: 'A minor pentatonic', pcs: [0, 3, 5, 7, 10].map((p) => (p + 9) % 12).sort((a, b) => a - b) },
  chromatic: { label: 'Chromatic', pcs: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
};
export const SCALE_ORDER: ScaleName[] = ['pentatonic', 'major', 'minor', 'chromatic'];
export const PENTATONIC = SCALES.pentatonic.pcs;

export interface PitchConfig {
  scale: ScaleName;
  /** Octave shift of the whole playable window, OCTAVE_MIN..OCTAVE_MAX. -1 reaches C2, -2 reaches C1. */
  octave: number;
}
export const DEFAULT_PITCH: PitchConfig = { scale: 'pentatonic', octave: 0 };

export function rangeFor(cfg: PitchConfig = DEFAULT_PITCH): { lo: number; hi: number } {
  const o = Math.max(OCTAVE_MIN, Math.min(OCTAVE_MAX, Math.round(cfg.octave)));
  return { lo: BASE_MIN + 12 * o, hi: BASE_MAX + 12 * o };
}

export function rawMidiForLength(length: number, cfg: PitchConfig = DEFAULT_PITCH): number {
  const l = Math.max(length, 1e-4);
  // Middle C moves with the octave shift: rangeFor(cfg).lo - BASE_MIN == 12 * octave.
  return 60 + (rangeFor(cfg).lo - BASE_MIN) + 12 * Math.log2(L_REF / l);
}

export function snapToScale(midi: number, cfg: PitchConfig = DEFAULT_PITCH): number {
  const { lo, hi } = rangeFor(cfg);
  const pcs = SCALES[cfg.scale]?.pcs ?? PENTATONIC;
  const m = Math.max(lo, Math.min(hi, midi));
  let best = lo;
  let bestD = Infinity;
  for (let n = lo; n <= hi; n++) {
    if (!pcs.includes(((n % 12) + 12) % 12)) continue;
    const d = Math.abs(n - m);
    // Tie-break toward the lower note for determinism.
    if (d < bestD - 1e-9) {
      bestD = d;
      best = n;
    }
  }
  return best;
}

/** Back-compat helper: snap within the default window to C major pentatonic. */
export const snapPentatonic = (midi: number): number => snapToScale(midi, DEFAULT_PITCH);

export function midiForLength(length: number, cfg: PitchConfig = DEFAULT_PITCH): number {
  return snapToScale(rawMidiForLength(length, cfg), cfg);
}

/** Preview pitch with hysteresis: only move when the raw pitch has clearly left the current note. */
export function hysteresisMidi(length: number, current: number | null, cfg: PitchConfig = DEFAULT_PITCH): number {
  const raw = rawMidiForLength(length, cfg);
  if (current === null) return snapToScale(raw, cfg);
  const { lo, hi } = rangeFor(cfg);
  const clampedRaw = Math.max(lo, Math.min(hi, raw));
  if (Math.abs(clampedRaw - current) <= HYSTERESIS && current >= lo && current <= hi) return current;
  return snapToScale(raw, cfg);
}

export const midiToHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const midiName = (m: number): string => `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;

/** Original pastel palette, one colour per pitch class. */
export const PITCH_COLOURS: Record<number, string> = {
  0: '#7ef0ff', // C  cyan
  1: '#9fdcff', // C♯ sky
  2: '#ffe27a', // D  butter
  3: '#ffc98a', // D♯ peach
  4: '#ff9ed8', // E  bubblegum
  5: '#ffb3a8', // F  coral
  6: '#e6a8ff', // F♯ orchid
  7: '#b8a2ff', // G  lavender
  8: '#a6b8ff', // G♯ periwinkle
  9: '#9dffb8', // A  mint
  10: '#c9ff9d', // A♯ lime
  11: '#fff3b0', // B  cream
};
export const colourForMidi = (m: number): string => PITCH_COLOURS[((m % 12) + 12) % 12] ?? '#ffffff';
