import { describe, expect, it } from 'vitest';
import { ALL_FIXTURES, endpointEdit, orderedStrum, reacquireNoPhantom } from '../../src/fixtures/synthetic';
import { replayFixture } from '../../src/fixtures/replay';

describe('synthetic replay fixtures (A3, A4)', () => {
  for (const make of ALL_FIXTURES) {
    const fx = make();
    it(`${fx.name}: ${fx.description}`, () => {
      const r = replayFixture(fx);
      const commits = r.events.filter((e) => e.type === 'commit').length;
      expect(commits).toBe(fx.expect.commits);
      expect(r.plucks).toHaveLength(fx.expect.plucks);
      if (fx.expect.pluckOrder) expect(r.plucks.map((p) => p.stringId)).toEqual(fx.expect.pluckOrder);
    });
  }

  it('ordered strum events share ids usable by audio + render', () => {
    const r = replayFixture(orderedStrum());
    expect(new Set(r.plucks.map((p) => p.id)).size).toBe(3);
  });

  it('endpoint edit moves only the grabbed end', () => {
    const fx = endpointEdit();
    const r = replayFixture(fx);
    const [s1, s2] = r.instrument.strings;
    expect(r.events.some((e) => e.type === 'edit-commit')).toBe(true);
    expect(s1.a).toEqual(fx.strings[0][0]);
    expect(s1.b.x).toBeGreaterThan(0.8);
    expect(s2.a).toEqual(fx.strings[1][0]);
    expect(s2.b).toEqual(fx.strings[1][1]);
  });

  it('a draft commit lands near the pre-release pinch positions', () => {
    const r = replayFixture(ALL_FIXTURES[0]());
    const s = r.instrument.strings[0];
    expect(Math.min(s.a.x, s.b.x)).toBeLessThan(0.25);
    expect(Math.max(s.a.x, s.b.x)).toBeGreaterThan(0.75);
  });
});

describe('stress bounds (A5)', () => {
  it('2000 plucks never grow fingers or strings without bound', () => {
    const fx = orderedStrum();
    const r = replayFixture(fx);
    let t = 5000;
    let total = 0;
    for (let i = 0; i < 700; i++) {
      t += 100;
      total += r.instrument.updateFingers([{ fingerId: 'x', p: { x: i % 2 ? 0.3 : 0.7, y: 0.5 } }], t).length;
    }
    expect(total).toBeGreaterThan(1500);
    expect(r.instrument.strings.length).toBeLessThanOrEqual(12);
    expect(r.instrument.activeFingers().length).toBeLessThanOrEqual(2); // the fixture's own hand + 'x'
  });
});

describe('slow tracker (adaptive staleness)', () => {
  const retime = (fx: ReturnType<typeof orderedStrum>, ms: number) => ({ ...fx, frames: fx.frames.map((f, i) => ({ ...f, t: 1000 + i * ms })) });
  it('a 5 Hz tracker still strums (frames are not all treated as stale)', () => {
    const r = replayFixture(retime(orderedStrum(), 200));
    expect(r.plucks.map((p) => p.stringId)).toEqual([2, 3, 1]);
  });
  it('a long dropout is still stale: reacquired far side gives no phantom note', () => {
    const fx = reacquireNoPhantom();
    const r = replayFixture({ ...fx, frames: fx.frames.map((f, i) => ({ ...f, t: i < 4 ? 1000 + i * 200 : 3000 + i * 200 })) });
    expect(r.plucks).toHaveLength(0);
  });
});
