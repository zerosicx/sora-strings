// Bounded particle pool. Pixel-square sparks, plus hearts/stars in yassify mode.
export type Shape = 'square' | 'heart' | 'star' | 'streak';

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  colour: string;
  shape: Shape;
  spin: number;
}

export const MAX_PARTICLES = 180;

export class ParticlePool {
  readonly items: Particle[] = [];

  get count(): number {
    return this.items.length;
  }

  spawn(p: Particle): void {
    if (this.items.length >= MAX_PARTICLES) this.items.shift();
    this.items.push(p);
  }

  step(dt: number, gravity = 220): void {
    for (const p of this.items) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.pow(0.04, dt);
      p.vy = p.vy * Math.pow(0.04, dt) + gravity * dt * (p.shape === 'heart' ? -0.35 : 1);
      p.spin += dt * 4;
    }
    let w = 0;
    for (let i = 0; i < this.items.length; i++) if (this.items[i].life > 0) this.items[w++] = this.items[i];
    this.items.length = w;
  }

  clear(): void {
    this.items.length = 0;
  }
}

// 5x5 pixel masks
const HEART = ['01010', '11111', '11111', '01110', '00100'];
const STAR = ['00100', '01110', '11111', '01110', '01010'];

export function drawParticles(ctx: CanvasRenderingContext2D, pool: ParticlePool, px: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of pool.items) {
    const a = Math.max(0, Math.min(1, p.life / p.max));
    ctx.globalAlpha = a;
    ctx.fillStyle = p.colour;
    if (p.shape === 'square') {
      const s = Math.max(px, Math.round(p.size * (0.5 + a * 0.5)));
      ctx.fillRect(Math.round(p.x - s / 2), Math.round(p.y - s / 2), s, s);
    } else if (p.shape === 'streak') {
      ctx.strokeStyle = p.colour;
      ctx.lineWidth = Math.max(1, p.size * 0.4);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
      ctx.stroke();
    } else {
      const mask = p.shape === 'heart' ? HEART : STAR;
      const cell = Math.max(1, Math.round(p.size / 3));
      const ox = Math.round(p.x - cell * 2.5);
      const oy = Math.round(p.y - cell * 2.5);
      for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) if (mask[r][c] === '1') ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
    }
  }
  ctx.restore();
}
