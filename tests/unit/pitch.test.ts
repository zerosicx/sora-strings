import { describe, expect, it } from 'vitest';
import { L_REF, MIDI_MAX, MIDI_MIN, hysteresisMidi, midiForLength, rawMidiForLength, snapPentatonic } from '../../src/core/pitch';

describe('pitch mapping', () => {
  it('reference length is middle C', () => {
    expect(rawMidiForLength(L_REF)).toBeCloseTo(60);
    expect(midiForLength(L_REF)).toBe(60);
  });
  it('halving length raises an octave', () => {
    expect(rawMidiForLength(L_REF / 2)).toBeCloseTo(72);
  });
  it('shorter strings are never lower', () => {
    let prev = -Infinity;
    for (let l = 1.5; l > 0.05; l -= 0.01) {
      const m = midiForLength(l);
      expect(m).toBeGreaterThanOrEqual(prev);
      prev = m;
    }
  });
  it('snaps to C major pentatonic and clamps the range', () => {
    for (let m = 30; m < 100; m += 0.37) {
      const s = snapPentatonic(m);
      expect([0, 2, 4, 7, 9]).toContain(s % 12);
      expect(s).toBeGreaterThanOrEqual(MIDI_MIN);
      expect(s).toBeLessThanOrEqual(MIDI_MAX);
    }
  });
  it('hysteresis holds the preview note near a boundary', () => {
    // raw 61.2 would snap to D(62), but within 0.6 semitones of... no: it is 1.2 away from C, so it moves.
    expect(hysteresisMidi(L_REF / Math.pow(2, 1.2 / 12), 60)).toBe(62);
    // raw 60.5 is within the hysteresis band of C: stays C even though a fresh snap could flicker.
    expect(hysteresisMidi(L_REF / Math.pow(2, 0.5 / 12), 60)).toBe(60);
    // ...and starting from D, raw 61.5 stays on D.
    expect(hysteresisMidi(L_REF / Math.pow(2, 1.5 / 12), 62)).toBe(62);
    expect(hysteresisMidi(L_REF / 2, 60)).toBe(72);
  });
});
