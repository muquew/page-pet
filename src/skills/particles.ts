/**
 * Skill particles (docs/DESIGN.md §8): a small pooled particle system
 * drawn on the same canvas as the pet. The pool is preallocated once;
 * spawning reuses dead slots and the per-frame update/draw path does
 * no allocation, per the performance budget (docs/DESIGN.md §10).
 */

/** Built-in particle looks (docs/SPEC.md §5). */
export type ParticleType = 'spark' | 'petal' | 'star' | 'bubble';

/** Hard cap on simultaneously alive particles. */
export const MAX_PARTICLES = 240;

interface Particle {
  alive: boolean;
  type: ParticleType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  ageMs: number;
  lifeMs: number;
  size: number;
  rotation: number;
  spin: number;
  seed: number;
}

function makeParticle(): Particle {
  return {
    alive: false,
    type: 'star',
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    ageMs: 0,
    lifeMs: 0,
    size: 0,
    rotation: 0,
    spin: 0,
    seed: 0,
  };
}

/** Per-type spawn and motion tuning. Velocities in px/s. */
const TUNING: Record<
  ParticleType,
  {
    speedMin: number;
    speedMax: number;
    gravity: number;
    dragPerSec: number;
    lifeMinMs: number;
    lifeMaxMs: number;
    sizeMin: number;
    sizeMax: number;
  }
> = {
  // Fast radial streaks that burn out quickly.
  spark: {
    speedMin: 130,
    speedMax: 340,
    gravity: 320,
    dragPerSec: 1.6,
    lifeMinMs: 500,
    lifeMaxMs: 900,
    sizeMin: 1.5,
    sizeMax: 2.5,
  },
  // Twinkling four-point stars drifting outward under light gravity.
  star: {
    speedMin: 40,
    speedMax: 170,
    gravity: 70,
    dragPerSec: 1.1,
    lifeMinMs: 800,
    lifeMaxMs: 1400,
    sizeMin: 4,
    sizeMax: 8,
  },
  // Soft petals that sway as they slowly sink.
  petal: {
    speedMin: 20,
    speedMax: 75,
    gravity: 26,
    dragPerSec: 0.7,
    lifeMinMs: 1000,
    lifeMaxMs: 1400,
    sizeMin: 5,
    sizeMax: 9,
  },
  // Bubbles that rise and wobble.
  bubble: {
    speedMin: 15,
    speedMax: 55,
    gravity: -160,
    dragPerSec: 0.5,
    lifeMinMs: 800,
    lifeMaxMs: 1400,
    sizeMin: 3,
    sizeMax: 8,
  },
};

export class ParticleSystem {
  private readonly pool: Particle[] = [];
  private readonly rng: () => number;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
    for (let i = 0; i < MAX_PARTICLES; i++) this.pool.push(makeParticle());
  }

  /** Number of particles currently alive. */
  get aliveCount(): number {
    let n = 0;
    for (const p of this.pool) if (p.alive) n++;
    return n;
  }

  /**
   * Emit a burst of `type` particles from (x, y). `count` defaults to
   * a per-type burst in the 18–30 range; spawning stops at the pool cap.
   */
  burst(x: number, y: number, type: ParticleType, count?: number): void {
    const tuning = TUNING[type];
    const wanted = count ?? 18 + Math.floor(this.rng() * 13);
    let spawned = 0;
    for (const p of this.pool) {
      if (spawned >= wanted) break;
      if (p.alive) continue;
      const angle = this.rng() * Math.PI * 2;
      const speed = tuning.speedMin + this.rng() * (tuning.speedMax - tuning.speedMin);
      p.alive = true;
      p.type = type;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed - (type === 'bubble' ? 55 : 20);
      p.ageMs = 0;
      p.lifeMs = tuning.lifeMinMs + this.rng() * (tuning.lifeMaxMs - tuning.lifeMinMs);
      p.size = tuning.sizeMin + this.rng() * (tuning.sizeMax - tuning.sizeMin);
      p.rotation = this.rng() * Math.PI * 2;
      p.spin = (this.rng() - 0.5) * 4;
      p.seed = this.rng() * Math.PI * 2;
      spawned++;
    }
  }

  /** Advance all live particles; dead ones return to the pool. */
  update(dtMs: number): void {
    const dt = dtMs / 1000;
    for (const p of this.pool) {
      if (!p.alive) continue;
      p.ageMs += dtMs;
      if (p.ageMs >= p.lifeMs) {
        p.alive = false;
        continue;
      }
      const tuning = TUNING[p.type];
      const drag = Math.max(0, 1 - tuning.dragPerSec * dt);
      p.vx *= drag;
      p.vy = p.vy * drag + tuning.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.type === 'petal') {
        p.x += Math.sin(p.ageMs / 280 + p.seed) * 22 * dt;
      }
      if (p.type === 'bubble') {
        p.x += Math.sin(p.ageMs / 190 + p.seed) * 14 * dt;
      }
      p.rotation += p.spin * dt;
    }
  }

  /** Draw all live particles. Coordinates are viewport CSS pixels. */
  draw(ctx: CanvasRenderingContext2D): void {
    for (const p of this.pool) {
      if (!p.alive) continue;
      const fade = 1 - p.ageMs / p.lifeMs;
      ctx.save();
      switch (p.type) {
        case 'spark': {
          ctx.globalAlpha = fade;
          ctx.strokeStyle = '#ffd23e';
          ctx.lineWidth = p.size;
          ctx.beginPath();
          ctx.moveTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          break;
        }
        case 'star': {
          const twinkle = 0.65 + 0.35 * Math.sin(p.ageMs / 90 + p.seed);
          ctx.globalAlpha = fade * twinkle;
          ctx.fillStyle = '#ffc440';
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rotation);
          ctx.beginPath();
          for (let k = 0; k < 8; k++) {
            const r = k % 2 === 0 ? p.size : p.size * 0.38;
            const a = (k * Math.PI) / 4;
            if (k === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
            else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
          }
          ctx.closePath();
          ctx.fill();
          break;
        }
        case 'petal': {
          ctx.globalAlpha = fade * 0.9;
          ctx.fillStyle = '#f4a6be';
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rotation);
          ctx.beginPath();
          ctx.ellipse(0, 0, p.size, p.size * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'bubble': {
          ctx.globalAlpha = fade * 0.85;
          ctx.strokeStyle = '#9ecdf5';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.stroke();
          break;
        }
      }
      ctx.restore();
    }
  }

  /** Kill every particle (used on destroy). */
  clear(): void {
    for (const p of this.pool) p.alive = false;
  }
}
