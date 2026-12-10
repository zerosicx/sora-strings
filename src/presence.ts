// Presence detection: is someone walking up to play? Frame-difference energy on a tiny
// greyscale thumbnail held only in memory (overwritten every frame, never stored).

export type Presence = 'empty' | 'approaching' | 'performing';

export class PresenceDetector {
  private canvas: HTMLCanvasElement | OffscreenCanvas;
  private ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  private prev: Float32Array | null = null;
  readonly W = 32;
  readonly H = 24;
  energy = 0;
  state: Presence = 'empty';
  private lastMotion = -Infinity;
  private lastHands = -Infinity;

  constructor() {
    this.canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(this.W, this.H) : Object.assign(document.createElement('canvas'), { width: this.W, height: this.H });
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  }

  /** Last person-mask coverage (0..1) if a segmenter is running. */
  coverage = 0;
  private lastPerson = -Infinity;

  update(video: HTMLVideoElement, handsVisible: number, now: number, personCoverage?: number): Presence {
    this.ctx.drawImage(video, 0, 0, this.W, this.H);
    const d = this.ctx.getImageData(0, 0, this.W, this.H).data;
    const cur = new Float32Array(this.W * this.H);
    let sum = 0;
    for (let i = 0; i < cur.length; i++) {
      cur[i] = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) / 255;
      if (this.prev) sum += Math.abs(cur[i] - this.prev[i]);
    }
    this.prev = cur;
    const e = sum / cur.length;
    this.energy = this.energy * 0.8 + e * 0.2;
    if (this.energy > 0.018) this.lastMotion = now;
    if (handsVisible > 0) this.lastHands = now;
    if (personCoverage !== undefined) {
      this.coverage = personCoverage;
      if (personCoverage > 0.04) this.lastPerson = now;
    }

    if (now - this.lastHands < 1500) this.state = 'performing';
    else if (now - this.lastPerson < 1500 || now - this.lastMotion < 2500) this.state = 'approaching';
    else if (now - this.lastMotion > 6000 && now - this.lastPerson > 3000) this.state = 'empty';
    return this.state;
  }

  reset(): void {
    this.prev = null;
    this.energy = 0;
    this.state = 'empty';
    this.lastMotion = -Infinity;
    this.lastHands = -Infinity;
    this.lastPerson = -Infinity;
    this.coverage = 0;
  }
}
