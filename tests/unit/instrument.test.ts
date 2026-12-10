import { describe, expect, it } from 'vitest';
import { Instrument, type PluckEvent } from '../../src/core/instrument';

const P = (x: number, y: number) => ({ x, y });
const vertical = (inst: Instrument, x = 0.5) => inst.addString(P(x, 0.2), P(x, 0.8))!;

/** Move one finger along a list of image points at 33 ms steps; return all plucks. */
function sweep(inst: Instrument, pts: { x: number; y: number }[], t0 = 1000, dt = 33, id = 'f') {
  const out: PluckEvent[] = [];
  pts.forEach((p, i) => out.push(...inst.updateFingers([{ fingerId: id, p }], t0 + i * dt)));
  return out;
}

describe('Instrument plucks (A1)', () => {
  it('one clean swipe = exactly one pluck', () => {
    const inst = new Instrument();
    vertical(inst);
    const ev = sweep(inst, [P(0.3, 0.5), P(0.4, 0.5), P(0.6, 0.5), P(0.7, 0.5)]);
    expect(ev).toHaveLength(1);
    expect(ev[0].u).toBeCloseTo(0.5, 1);
  });
  it('a swipe beyond the segment end does not pluck', () => {
    const inst = new Instrument();
    vertical(inst);
    expect(sweep(inst, [P(0.3, 0.9), P(0.7, 0.9)])).toHaveLength(0);
  });
  it('a crossing right at the anchor (end margin) does not pluck', () => {
    const inst = new Instrument();
    vertical(inst);
    expect(sweep(inst, [P(0.3, 0.2005), P(0.7, 0.2005)])).toHaveLength(0);
  });
  it('a slow graze across does not pluck', () => {
    const inst = new Instrument();
    vertical(inst);
    const pts = Array.from({ length: 60 }, (_, i) => P(0.49 + i * 0.0003, 0.5));
    expect(sweep(inst, pts)).toHaveLength(0);
  });
  it('a near-parallel slide along the string does not pluck', () => {
    const inst = new Instrument();
    vertical(inst);
    expect(sweep(inst, [P(0.5005, 0.25), P(0.4995, 0.75)])).toHaveLength(0);
  });
  it('trembling across the line gives at most one note (deadband + cooldown)', () => {
    const inst = new Instrument();
    vertical(inst);
    const pts = Array.from({ length: 30 }, (_, i) => P(0.5 + (i % 2 ? 0.005 : -0.005), 0.5));
    expect(sweep(inst, pts).length).toBeLessThanOrEqual(1);
  });
  it('a deliberate back-and-forth strum plucks each pass', () => {
    const inst = new Instrument();
    vertical(inst);
    const ev = sweep(inst, [P(0.3, 0.5), P(0.7, 0.5), P(0.7, 0.5), P(0.7, 0.5), P(0.3, 0.5), P(0.3, 0.5), P(0.3, 0.5), P(0.7, 0.5)], 1000, 50);
    expect(ev).toHaveLength(3);
  });
  it('stale finger history never plucks (reacquire)', () => {
    const inst = new Instrument();
    vertical(inst);
    inst.updateFingers([{ fingerId: 'f', p: P(0.3, 0.5) }], 1000);
    expect(inst.updateFingers([{ fingerId: 'f', p: P(0.7, 0.5) }], 1500)).toHaveLength(0);
  });
  it('dropping a finger clears its history', () => {
    const inst = new Instrument();
    vertical(inst);
    inst.updateFingers([{ fingerId: 'f', p: P(0.3, 0.5) }], 1000);
    inst.dropFinger('f');
    expect(inst.updateFingers([{ fingerId: 'f', p: P(0.7, 0.5) }], 1033)).toHaveLength(0);
  });
  it('velocity and brightness are bounded', () => {
    const inst = new Instrument();
    vertical(inst);
    const ev = sweep(inst, [P(-5, 0.5), P(5, 0.5)], 1000, 1);
    expect(ev).toHaveLength(1);
    expect(ev[0].velocity).toBeLessThanOrEqual(1);
    expect(ev[0].brightness).toBeLessThanOrEqual(0.9);
  });
});

describe('Instrument strum ordering (A4)', () => {
  it('orders three crossings by sweep fraction with non-decreasing offsets', () => {
    const inst = new Instrument();
    const s1 = vertical(inst, 0.6);
    const s2 = vertical(inst, 0.4);
    const s3 = vertical(inst, 0.5);
    inst.updateFingers([{ fingerId: 'f', p: P(0.3, 0.5) }], 1000);
    const ev = inst.updateFingers([{ fingerId: 'f', p: P(0.7, 0.5) }], 1033);
    expect(ev.map((e) => e.stringId)).toEqual([s2.id, s3.id, s1.id]);
    for (let i = 1; i < ev.length; i++) expect(ev[i].offsetMs).toBeGreaterThanOrEqual(ev[i - 1].offsetMs);
    expect(ev.every((e) => e.offsetMs >= 0)).toBe(true);
    expect(new Set(ev.map((e) => e.id)).size).toBe(3);
  });
});

describe('Instrument strings (A2, A5)', () => {
  it('creates arbitrary-angle strings; editing one leaves others identical', () => {
    const inst = new Instrument();
    const a = inst.addString(P(0.1, 0.1), P(0.9, 0.9))!;
    const b = inst.addString(P(0.2, 0.8), P(0.7, 0.2))!;
    const c = inst.addString(P(0.5, 0.1), P(0.55, 0.9))!;
    const before = JSON.stringify([inst.get(a.id), inst.get(c.id)]);
    inst.setEndpoint(b.id, 'b', P(0.9, 0.1), true);
    expect(JSON.stringify([inst.get(a.id), inst.get(c.id)])).toBe(before);
    expect(inst.get(b.id)!.a).toEqual(P(0.2, 0.8));
  });
  it('rejects too-short strings', () => {
    const inst = new Instrument();
    expect(inst.addString(P(0.5, 0.5), P(0.5, 0.5))).toBeNull();
    expect(inst.addString(P(0.5, 0.5), P(0.51, 0.5))).toBeNull();
  });
  it('caps strings at 12, evicting the oldest', () => {
    const inst = new Instrument();
    for (let i = 0; i < 20; i++) inst.addString(P(0.1, i * 0.04), P(0.9, i * 0.04 + 0.01));
    expect(inst.strings).toHaveLength(12);
    expect(inst.strings[0].id).toBe(9);
  });
  it('shorter strings get higher (or equal) notes', () => {
    const inst = new Instrument();
    const long = inst.addString(P(0.1, 0.5), P(0.9, 0.5))!;
    const short = inst.addString(P(0.4, 0.5), P(0.5, 0.5))!;
    expect(short.midi).toBeGreaterThan(long.midi);
  });
  it('endpointNear refuses ambiguous overlapping endpoints', () => {
    const inst = new Instrument();
    inst.addString(P(0.5, 0.5), P(0.9, 0.5));
    inst.addString(P(0.502, 0.5), P(0.5, 0.9));
    expect(inst.endpointNear(P(0.501, 0.5), 0.05)).toBeNull();
    expect(inst.endpointNear(P(0.9, 0.5), 0.05)).not.toBeNull();
  });
  it('aspect change keeps image-space endpoints and re-pitches', () => {
    const inst = new Instrument(16 / 9);
    const s = inst.addString(P(0.2, 0.5), P(0.8, 0.5))!;
    const m = s.midi;
    inst.setAspect(4 / 3);
    expect(inst.get(s.id)!.a).toEqual(P(0.2, 0.5));
    expect(inst.get(s.id)!.midi).toBeGreaterThanOrEqual(m);
  });
});
