// Original tuning choice: shorter string = higher note, snapped to C major pentatonic.

export const L_REF = 0.6; // aspect units -> middle C
export const MIDI_MIN = 48;
export const MIDI_MAX = 84;
export const PENTATONIC = [0, 2, 4, 7, 9]; // C D E G A
export const HYSTERESIS = 0.6; // semitones

export function rawMidiForLength(length: number): number {
  const l = Math.max(length, 1e-4);
  return 60 + 12 * Math.log2(L_REF / l);
}

export function snapPentatonic(midi: number): number {
  const m = Math.max(MIDI_MIN, Math.min(MIDI_MAX, midi));
  let best = MIDI_MIN;
  let bestD = Infinity;
  for (let oct = Math.floor(MIDI_MIN / 12) - 1; oct <= Math.ceil(MIDI_MAX / 12) + 1; oct++) {
    for (const pc of PENTATONIC) {
      const n = oct * 12 + pc;
      if (n < MIDI_MIN || n > MIDI_MAX) continue;
      const d = Math.abs(n - m);
      // Tie-break toward the lower note for determinism.
      if (d < bestD - 1e-9) {
        bestD = d;
        best = n;
      }
    }
  }
  return best;
}

export function midiForLength(length: number): number {
  return snapPentatonic(rawMidiForLength(length));
}

/** Preview pitch with hysteresis: only move when the raw pitch has clearly left the current note. */
export function hysteresisMidi(length: number, current: number | null): number {
  const raw = rawMidiForLength(length);
  if (current === null) return snapPentatonic(raw);
  const clampedRaw = Math.max(MIDI_MIN, Math.min(MIDI_MAX, raw));
  if (Math.abs(clampedRaw - current) <= HYSTERESIS) return current;
  return snapPentatonic(raw);
}

export const midiToHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const midiName = (m: number): string => `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;

/** Original pastel palette, keyed by pentatonic degree. */
export const PITCH_COLOURS: Record<number, string> = {
  0: '#7ef0ff', // C  cyan
  2: '#ffe27a', // D  butter
  4: '#ff9ed8', // E  bubblegum
  7: '#b8a2ff', // G  lavender
  9: '#9dffb8', // A  mint
};
export const colourForMidi = (m: number): string => PITCH_COLOURS[((m % 12) + 12) % 12] ?? '#ffffff';
