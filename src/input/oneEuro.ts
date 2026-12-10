// One Euro filter (Casiez et al. 2012), time-based so it is frame-rate independent.
class LowPass {
  private y: number | null = null;
  filter(x: number, alpha: number): number {
    this.y = this.y === null ? x : alpha * x + (1 - alpha) * this.y;
    return this.y;
  }
  get last(): number | null {
    return this.y;
  }
}

const alphaFor = (cutoff: number, dt: number): number => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
};

export class OneEuro {
  private x = new LowPass();
  private dx = new LowPass();
  private lastT: number | null = null;
  constructor(
    private minCutoff = 1.2,
    private beta = 0.02,
    private dCutoff = 1.0,
  ) {}

  filter(value: number, tMs: number): number {
    if (this.lastT === null || tMs <= this.lastT) {
      this.lastT = tMs;
      this.dx.filter(0, 1);
      return this.x.filter(value, 1);
    }
    const dt = (tMs - this.lastT) / 1000;
    this.lastT = tMs;
    const prev = this.x.last ?? value;
    const dv = (value - prev) / dt;
    const edv = this.dx.filter(dv, alphaFor(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edv);
    return this.x.filter(value, alphaFor(cutoff, dt));
  }
}

export class OneEuro2D {
  private fx: OneEuro;
  private fy: OneEuro;
  constructor(minCutoff?: number, beta?: number) {
    this.fx = new OneEuro(minCutoff, beta);
    this.fy = new OneEuro(minCutoff, beta);
  }
  filter(p: { x: number; y: number }, t: number): { x: number; y: number } {
    return { x: this.fx.filter(p.x, t), y: this.fy.filter(p.y, t) };
  }
}
