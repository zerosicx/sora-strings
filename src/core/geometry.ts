// Pure 2D geometry. All functions operate in *aspect space* unless noted:
// image-space x is multiplied by the source aspect (w/h) so distances are isotropic.

export interface Vec2 {
  x: number;
  y: number;
}

export const v = (x: number, y: number): Vec2 => ({ x, y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const mid = (a: Vec2, b: Vec2): Vec2 => lerp(a, b, 0.5);

/** Image space [0,1]² -> aspect space. */
export const toAspect = (p: Vec2, aspect: number): Vec2 => ({ x: p.x * aspect, y: p.y });
/** Aspect space -> image space. */
export const fromAspect = (p: Vec2, aspect: number): Vec2 => ({ x: p.x / aspect, y: p.y });

export const EPS_LEN = 1e-6;
export const EPS_PARALLEL = 1e-9;

export interface SegmentHit {
  /** Fraction along the sweep p0->p1 where the crossing happens, in [0,1]. */
  t: number;
  /** Fraction along the string a->b where the crossing happens, in [0,1]. */
  u: number;
}

/**
 * Proper segment/segment intersection of sweep (p0->p1) and string (a->b).
 * Returns null for zero-length inputs, near-parallel (grazing) sweeps, or misses.
 */
export function intersectSegments(p0: Vec2, p1: Vec2, a: Vec2, b: Vec2): SegmentHit | null {
  const r = sub(p1, p0);
  const s = sub(b, a);
  const rl = len(r);
  const sl = len(s);
  if (rl < EPS_LEN || sl < EPS_LEN) return null;
  const denom = cross(r, s);
  // Normalised so the parallel test is scale-independent (sin of angle between them).
  if (Math.abs(denom) / (rl * sl) < 1e-6 || Math.abs(denom) < EPS_PARALLEL) return null;
  const qp = sub(a, p0);
  const t = cross(qp, s) / denom;
  const u = cross(qp, r) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { t, u };
}

/** Signed perpendicular distance from p to the infinite line through a->b (positive = left). */
export function signedLineDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const s = sub(b, a);
  const l = len(s);
  if (l < EPS_LEN) return dist(p, a);
  return cross(s, sub(p, a)) / l;
}

/** Distance from p to the finite segment a-b, and the clamped projection fraction. */
export function pointSegment(p: Vec2, a: Vec2, b: Vec2): { d: number; u: number } {
  const s = sub(b, a);
  const l2 = dot(s, s);
  if (l2 < EPS_LEN * EPS_LEN) return { d: dist(p, a), u: 0 };
  const u = Math.max(0, Math.min(1, dot(sub(p, a), s) / l2));
  return { d: dist(p, lerp(a, b, u)), u };
}

/** Speed component perpendicular to the string direction (units per second). */
export function normalSpeed(p0: Vec2, p1: Vec2, a: Vec2, b: Vec2, dtSec: number): number {
  if (dtSec <= 0) return 0;
  const s = sub(b, a);
  const l = len(s);
  if (l < EPS_LEN) return 0;
  return Math.abs(cross(s, sub(p1, p0))) / l / dtSec;
}

export const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
