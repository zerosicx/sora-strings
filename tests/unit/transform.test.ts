import { describe, expect, it } from 'vitest';
import { ViewTransform } from '../../src/core/transform';

const cases = [
  { srcW: 640, srcH: 480, dstW: 1280, dstH: 720, mirror: true, fit: 'cover' as const },
  { srcW: 640, srcH: 480, dstW: 1280, dstH: 720, mirror: false, fit: 'contain' as const },
  { srcW: 1280, srcH: 720, dstW: 390, dstH: 844, mirror: true, fit: 'cover' as const },
  { srcW: 1920, srcH: 1080, dstW: 1000, dstH: 1000, mirror: true, fit: 'contain' as const },
];

describe('ViewTransform', () => {
  for (const c of cases) {
    it(`round-trips image<->display ${JSON.stringify(c)}`, () => {
      const t = new ViewTransform(c);
      for (const p of [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0.123, y: 0.987 }, { x: 0.5, y: 0.5 }]) {
        const back = t.toImage(t.toDisplay(p));
        expect(Math.abs(back.x - p.x)).toBeLessThan(1e-9);
        expect(Math.abs(back.y - p.y)).toBeLessThan(1e-9);
      }
    });
  }
  it('mirrors horizontally: image left appears on display right', () => {
    const t = new ViewTransform({ srcW: 100, srcH: 100, dstW: 100, dstH: 100, mirror: true, fit: 'contain' });
    expect(t.toDisplay({ x: 0.1, y: 0.5 }).x).toBeCloseTo(90);
  });
  it('letterboxes with contain and crops with cover', () => {
    const contain = new ViewTransform({ srcW: 640, srcH: 480, dstW: 1280, dstH: 720, mirror: false, fit: 'contain' });
    expect(contain.offX).toBeCloseTo(160);
    expect(contain.offY).toBeCloseTo(0);
    const cover = new ViewTransform({ srcW: 640, srcH: 480, dstW: 1280, dstH: 720, mirror: false, fit: 'cover' });
    expect(cover.offX).toBeCloseTo(0);
    expect(cover.offY).toBeCloseTo(-120);
  });
  it('resize keeps image-space points stable (only display mapping changes)', () => {
    const a = new ViewTransform({ srcW: 640, srcH: 480, dstW: 1280, dstH: 720, mirror: true, fit: 'cover' });
    const b = a.with({ dstW: 800, dstH: 800 });
    const img = { x: 0.3, y: 0.7 };
    expect(b.toImage(b.toDisplay(img)).x).toBeCloseTo(0.3, 9);
    expect(a.toImage(a.toDisplay(img)).y).toBeCloseTo(0.7, 9);
  });
});
