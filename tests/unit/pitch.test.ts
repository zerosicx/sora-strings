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

import { Instrument } from '../../src/core/instrument';
import { SCALES, midiName, rangeFor, snapToScale } from '../../src/core/pitch';

describe('scales and octave shift', () => {
  it('major and chromatic scales include F (pitch class 5)', () => {
    expect(snapToScale(65, { scale: 'major', octave: 0 })).toBe(65); // F4
    expect(snapToScale(65, { scale: 'chromatic', octave: 0 })).toBe(65);
    expect(snapToScale(65, { scale: 'pentatonic', octave: 0 })).not.toBe(65);
  });
  it('every pitch class in the chosen scale is reachable across the window', () => {
    for (const scale of Object.keys(SCALES) as (keyof typeof SCALES)[]) {
      const cfg = { scale, octave: 0 };
      const got = new Set<number>();
      for (let m = 40; m < 95; m += 0.25) got.add(snapToScale(m, cfg) % 12);
      expect([...got].sort((a, b) => a - b)).toEqual([...SCALES[scale].pcs].sort((a, b) => a - b));
    }
  });
  it('octave -1 reaches C2 with a long but drawable string; -2 reaches C1', () => {
    expect(midiName(rangeFor({ scale: 'major', octave: -1 }).lo)).toBe('C2');
    expect(midiName(rangeFor({ scale: 'major', octave: -2 }).lo)).toBe('C1');
    const inst = new Instrument(16 / 9);
    inst.setPitch({ scale: 'major', octave: -1 });
    // ~1.2 aspect units: about two-thirds of a 16:9 frame's width
    const s = inst.addString({ x: 0.16, y: 0.5 }, { x: 0.84, y: 0.5 })!;
    expect(midiName(s.midi)).toBe('C2');
  });
  it('changing scale/octave re-tunes existing strings without moving them', () => {
    const inst = new Instrument(16 / 9);
    const s = inst.addString({ x: 0.3, y: 0.5 }, { x: 0.6, y: 0.5 })!;
    const before = { a: { ...s.a }, b: { ...s.b }, midi: s.midi };
    inst.setPitch({ octave: -1 });
    expect(inst.get(s.id)!.midi).toBe(before.midi - 12);
    expect(inst.get(s.id)!.a).toEqual(before.a);
  });
});
