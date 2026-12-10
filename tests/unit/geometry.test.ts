import { describe, expect, it } from 'vitest';
import { intersectSegments, normalSpeed, pointSegment, signedLineDistance } from '../../src/core/geometry';

const P = (x: number, y: number) => ({ x, y });

describe('intersectSegments', () => {
  it('finds a perpendicular crossing with sweep and string fractions', () => {
    const h = intersectSegments(P(0, 0.5), P(1, 0.5), P(0.5, 0), P(0.5, 1));
    expect(h).not.toBeNull();
    expect(h!.t).toBeCloseTo(0.5);
    expect(h!.u).toBeCloseTo(0.5);
  });
  it('misses when the sweep passes beyond the finite segment', () => {
    expect(intersectSegments(P(0, 1.5), P(1, 1.5), P(0.5, 0), P(0.5, 1))).toBeNull();
  });
  it('rejects zero-length strings and sweeps', () => {
    expect(intersectSegments(P(0, 0), P(1, 1), P(0.5, 0.5), P(0.5, 0.5))).toBeNull();
    expect(intersectSegments(P(0.5, 0.5), P(0.5, 0.5), P(0, 0), P(1, 1))).toBeNull();
  });
  it('rejects parallel / collinear grazing', () => {
    expect(intersectSegments(P(0, 0), P(1, 0), P(0, 0), P(2, 0))).toBeNull();
    expect(intersectSegments(P(0, 0.001), P(1, 0.001), P(0, 0), P(2, 0))).toBeNull();
  });
  it('handles a crossing exactly at a string corner (u = 0)', () => {
    const h = intersectSegments(P(-1, 0), P(1, 0), P(0, 0), P(0, 1));
    expect(h).not.toBeNull();
    expect(h!.u).toBeCloseTo(0);
  });
  it('catches a fast leap far across the string', () => {
    expect(intersectSegments(P(-100, 0.5), P(100, 0.5), P(0, 0), P(0, 1))).not.toBeNull();
  });
});

describe('helpers', () => {
  it('signed distance is positive on the left', () => {
    expect(signedLineDistance(P(-1, 0.5), P(0, 0), P(0, 1))).toBeCloseTo(1);
    expect(signedLineDistance(P(1, 0.5), P(0, 0), P(0, 1))).toBeCloseTo(-1);
  });
  it('point-segment clamps to the ends', () => {
    expect(pointSegment(P(0, 2), P(0, 0), P(0, 1)).d).toBeCloseTo(1);
    expect(pointSegment(P(0, 2), P(0, 0), P(0, 1)).u).toBe(1);
  });
  it('normal speed ignores motion along the string', () => {
    expect(normalSpeed(P(0, 0), P(0, 1), P(0, 0), P(0, 2), 1)).toBeCloseTo(0);
    expect(normalSpeed(P(0, 0), P(1, 0), P(0, 0), P(0, 2), 0.5)).toBeCloseTo(2);
  });
});
