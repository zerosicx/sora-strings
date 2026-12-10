import { describe, expect, it } from 'vitest';
import { estimatePitch, renderKS } from '../../src/audio/ks';
import { midiToHz } from '../../src/core/pitch';

const SR = 48000;
const opts = { seconds: 0.6, brightness: 0.6, t60: 1.5, pluckPos: 0.2, seed: 7 };

describe('Karplus–Strong render', () => {
  for (const midi of [48, 55, 60, 67, 72, 79, 84]) {
    it(`is in tune within 15 cents at MIDI ${midi}`, () => {
      const f = midiToHz(midi);
      const x = renderKS(f, SR, opts);
      const est = estimatePitch(x, SR, 60, 1400);
      const cents = 1200 * Math.log2(est / f);
      expect(Math.abs(cents)).toBeLessThan(15);
    });
  }
  it('is finite, bounded and decays', () => {
    const x = renderKS(midiToHz(60), SR, { ...opts, seconds: 2 });
    let early = 0;
    let late = 0;
    for (let i = 0; i < 4800; i++) early = Math.max(early, Math.abs(x[2400 + i]));
    for (let i = 0; i < 4800; i++) late = Math.max(late, Math.abs(x[x.length - 12000 + i]));
    expect(x.every((s) => Number.isFinite(s) && Math.abs(s) <= 1.0001)).toBe(true);
    expect(late).toBeLessThan(early * 0.2);
    expect(x[x.length - 1]).toBe(0);
  });
  it('is deterministic for a seed', () => {
    const a = renderKS(440, SR, opts);
    const b = renderKS(440, SR, opts);
    expect(a).toEqual(b);
  });
});
