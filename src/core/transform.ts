import type { Vec2 } from './geometry';

/**
 * The single authoritative camera-image <-> display transform.
 * Image space is MediaPipe's normalised, un-mirrored frame coordinates.
 * Display space is CSS pixels of the canvas.
 */
export interface ViewTransformParams {
  srcW: number;
  srcH: number;
  dstW: number;
  dstH: number;
  mirror: boolean;
  fit: 'cover' | 'contain';
}

export class ViewTransform {
  readonly p: ViewTransformParams;
  readonly scale: number;
  readonly offX: number;
  readonly offY: number;

  constructor(p: ViewTransformParams) {
    this.p = { ...p };
    const sx = p.dstW / p.srcW;
    const sy = p.dstH / p.srcH;
    this.scale = p.fit === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy);
    this.offX = (p.dstW - p.srcW * this.scale) / 2;
    this.offY = (p.dstH - p.srcH * this.scale) / 2;
  }

  /** Source aspect ratio (w/h) used for aspect-space measurements. */
  get aspect(): number {
    return this.p.srcW / this.p.srcH;
  }

  toDisplay(pt: Vec2): Vec2 {
    const x = this.p.mirror ? 1 - pt.x : pt.x;
    return { x: this.offX + x * this.p.srcW * this.scale, y: this.offY + pt.y * this.p.srcH * this.scale };
  }

  toImage(pt: Vec2): Vec2 {
    const x = (pt.x - this.offX) / (this.p.srcW * this.scale);
    const y = (pt.y - this.offY) / (this.p.srcH * this.scale);
    return { x: this.p.mirror ? 1 - x : x, y };
  }

  /** Display-pixel length of one aspect-space unit (aspect space y unit == image height). */
  get pxPerAspectUnit(): number {
    return this.p.srcH * this.scale;
  }

  /** Rect of the full source frame in display pixels (may extend off-screen for cover). */
  get frameRect(): { x: number; y: number; w: number; h: number } {
    return { x: this.offX, y: this.offY, w: this.p.srcW * this.scale, h: this.p.srcH * this.scale };
  }

  with(patch: Partial<ViewTransformParams>): ViewTransform {
    return new ViewTransform({ ...this.p, ...patch });
  }
}

/** Virtual source used when no camera is running. */
export const VIRTUAL_SOURCE = { srcW: 1280, srcH: 720 } as const;
