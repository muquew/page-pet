/**
 * Skill particles (docs/DESIGN.md §8): a small pooled particle system
 * drawn on the same canvas as the pet. The pool is preallocated once;
 * spawning reuses dead slots and the per-frame update/draw path does
 * no allocation, per the performance budget (docs/DESIGN.md §10).
 */

/** Built-in particle looks (docs/SPEC.md §5). */
export type ParticleType =
  | 'spark'
  | 'petal'
  | 'star'
  | 'bubble'
  | 'arc'
  | 'fire'
  | 'snow'
  | 'rainbow';

/**
 * Internal particle kinds that are not part of the SPEC §5 enum:
 * 'shard' triangles are spawned by the shatter element effect, never
 * directly by a skill definition.
 */
type ParticleKind = ParticleType | 'shard';

/** Hard cap on simultaneously alive particles. */
export const MAX_PARTICLES = 240;

/** Hard cap on simultaneous lightning bolts (arc skill). */
export const MAX_ARC_BOLTS = 10;

/** Points per lightning bolt polyline (endpoints included). */
const ARC_POINTS = 9;

/** Lifetime of one lightning bolt generation, ms. */
const ARC_LIFE_MS = 450;

interface Particle {
  alive: boolean;
  type: ParticleKind;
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
  /** Explicit draw color ('' = per-type default). */
  color: string;
  /** Hue 0–360 for rainbow ribbon particles. */
  hue: number;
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
    color: '',
    hue: 0,
  };
}

/**
 * One lightning bolt: a polyline from the pet to a target point. The
 * intermediate points are regenerated with random jitter on every
 * draw, which is what makes the bolt crackle. Storage is preallocated
 * (MAX_ARC_BOLTS × ARC_POINTS) — no allocation while arcs are live.
 */
interface ArcBolt {
  alive: boolean;
  x: number;
  y: number;
  tx: number;
  ty: number;
  ageMs: number;
  lifeMs: number;
  points: Array<{ x: number; y: number }>;
}

function makeArcBolt(): ArcBolt {
  const points: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < ARC_POINTS; i++) points.push({ x: 0, y: 0 });
  return { alive: false, x: 0, y: 0, tx: 0, ty: 0, ageMs: 0, lifeMs: 0, points };
}

/** Per-type spawn and motion tuning. Velocities in px/s. */
const TUNING: Record<
  ParticleKind,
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
  // Arc bursts without an explicit target degrade to short blue-white
  // streaks (the real lightning bolts live in arcTo()).
  arc: {
    speedMin: 160,
    speedMax: 380,
    gravity: 60,
    dragPerSec: 2.2,
    lifeMinMs: 220,
    lifeMaxMs: 420,
    sizeMin: 1.5,
    sizeMax: 2.5,
  },
  // Flames: soft circles that rise, shrink and burn out.
  fire: {
    speedMin: 12,
    speedMax: 48,
    gravity: -150,
    dragPerSec: 0.9,
    lifeMinMs: 600,
    lifeMaxMs: 1100,
    sizeMin: 5,
    sizeMax: 11,
  },
  // Snowflakes: slow drift down with a gentle sway, long-lived.
  snow: {
    speedMin: 4,
    speedMax: 26,
    gravity: 34,
    dragPerSec: 0.4,
    lifeMinMs: 1800,
    lifeMaxMs: 2500,
    sizeMin: 2,
    sizeMax: 4.5,
  },
  // Rainbow ribbon segments shed by the moving pet; they hang in the
  // air briefly, then fade.
  rainbow: {
    speedMin: 0,
    speedMax: 14,
    gravity: 12,
    dragPerSec: 1.4,
    lifeMinMs: 700,
    lifeMaxMs: 1100,
    sizeMin: 4,
    sizeMax: 7,
  },
  // Shatter shards: triangles flung from a hit element's rect.
  shard: {
    speedMin: 60,
    speedMax: 260,
    gravity: 520,
    dragPerSec: 0.6,
    lifeMinMs: 550,
    lifeMaxMs: 950,
    sizeMin: 3,
    sizeMax: 7,
  },
};

/** Fire palette, picked per particle by seed. */
const FIRE_COLORS = ['#ff6a2a', '#ff9a3c', '#ffc440', '#ffe08a'];

export class ParticleSystem {
  private readonly pool: Particle[] = [];
  private readonly bolts: ArcBolt[] = [];
  private readonly rng: () => number;
  /** Milliseconds of rainbow-trail emission left (0 = inactive). */
  private trailLeftMs = 0;
  /** Next hue for rainbow ribbon particles. */
  private trailHue = 0;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
    for (let i = 0; i < MAX_PARTICLES; i++) this.pool.push(makeParticle());
    for (let i = 0; i < MAX_ARC_BOLTS; i++) this.bolts.push(makeArcBolt());
  }

  /** Number of particles currently alive. */
  get aliveCount(): number {
    let n = 0;
    for (const p of this.pool) if (p.alive) n++;
    return n;
  }

  /** Number of lightning bolts currently alive. */
  get arcAlive(): number {
    let n = 0;
    for (const b of this.bolts) if (b.alive) n++;
    return n;
  }

  /** Whether the rainbow trail is still emitting. */
  get trailActive(): boolean {
    return this.trailLeftMs > 0;
  }

  /**
   * Emit a burst of `type` particles from (x, y). `count` defaults to
   * a per-type burst in the 18–30 range; spawning stops at the pool cap.
   * `color` overrides the per-type draw color (used by combo effects,
   * e.g. white-grey steam bubbles).
   */
  burst(x: number, y: number, type: ParticleType, count?: number, color?: string): void {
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
      const upBias = type === 'bubble' || type === 'fire' ? 55 : type === 'snow' ? 0 : 20;
      p.vy = Math.sin(angle) * speed - upBias;
      p.ageMs = 0;
      p.lifeMs = tuning.lifeMinMs + this.rng() * (tuning.lifeMaxMs - tuning.lifeMinMs);
      p.size = tuning.sizeMin + this.rng() * (tuning.sizeMax - tuning.sizeMin);
      p.rotation = this.rng() * Math.PI * 2;
      p.spin = (this.rng() - 0.5) * 4;
      p.seed = this.rng() * Math.PI * 2;
      p.color = color ?? '';
      p.hue = 0;
      spawned++;
    }
  }

  /**
   * Fire `count` lightning bolts (default 8, capped at MAX_ARC_BOLTS)
   * from (x, y) toward (tx, ty). Bolts live ~450 ms and re-jitter
   * their path on every draw.
   */
  arcTo(x: number, y: number, tx: number, ty: number, count = 8): void {
    let spawned = 0;
    for (const b of this.bolts) {
      if (spawned >= count) break;
      if (b.alive) continue;
      b.alive = true;
      // Slight endpoint spread so the bolts fan out instead of
      // stacking on a single line.
      b.x = x + (this.rng() - 0.5) * 10;
      b.y = y + (this.rng() - 0.5) * 10;
      b.tx = tx + (this.rng() - 0.5) * 24;
      b.ty = ty + (this.rng() - 0.5) * 24;
      b.ageMs = 0;
      b.lifeMs = ARC_LIFE_MS * (0.8 + this.rng() * 0.4);
      spawned++;
    }
  }

  /**
   * Spawn triangle shards of `color` across a rect (the shatter
   * element effect): the visual half of the approximation — the
   * element itself only jitters, the shards sell the break.
   */
  shardBurst(cx: number, cy: number, width: number, height: number, color: string): void {
    const tuning = TUNING.shard;
    let spawned = 0;
    for (const p of this.pool) {
      if (spawned >= 14) break;
      if (p.alive) continue;
      const angle = this.rng() * Math.PI * 2;
      const speed = tuning.speedMin + this.rng() * (tuning.speedMax - tuning.speedMin);
      p.alive = true;
      p.type = 'shard';
      p.x = cx + (this.rng() - 0.5) * width;
      p.y = cy + (this.rng() - 0.5) * height;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed - 60;
      p.ageMs = 0;
      p.lifeMs = tuning.lifeMinMs + this.rng() * (tuning.lifeMaxMs - tuning.lifeMinMs);
      p.size = tuning.sizeMin + this.rng() * (tuning.sizeMax - tuning.sizeMin);
      p.rotation = this.rng() * Math.PI * 2;
      p.spin = (this.rng() - 0.5) * 9;
      p.seed = this.rng() * Math.PI * 2;
      p.color = color;
      p.hue = 0;
      spawned++;
    }
  }

  /** Start (or restart) the rainbow trail for `durationMs`. */
  startTrail(durationMs: number): void {
    this.trailLeftMs = Math.max(this.trailLeftMs, durationMs);
  }

  /**
   * Emit ribbon particles at the pet's current position while the
   * rainbow trail is active. Called once per frame by the runtime;
   * a no-op (and allocation-free) when no trail is running.
   */
  trailTick(x: number, y: number): void {
    if (this.trailLeftMs <= 0) return;
    const tuning = TUNING.rainbow;
    let spawned = 0;
    for (const p of this.pool) {
      if (spawned >= 2) break;
      if (p.alive) continue;
      p.alive = true;
      p.type = 'rainbow';
      p.x = x + (this.rng() - 0.5) * 14;
      p.y = y + (this.rng() - 0.5) * 10;
      p.vx = (this.rng() - 0.5) * 14;
      p.vy = (this.rng() - 0.5) * 14;
      p.ageMs = 0;
      p.lifeMs = tuning.lifeMinMs + this.rng() * (tuning.lifeMaxMs - tuning.lifeMinMs);
      p.size = tuning.sizeMin + this.rng() * (tuning.sizeMax - tuning.sizeMin);
      p.rotation = this.rng() * Math.PI * 2;
      p.spin = (this.rng() - 0.5) * 2;
      p.seed = this.rng() * Math.PI * 2;
      p.color = '';
      p.hue = this.trailHue;
      this.trailHue = (this.trailHue + 24) % 360;
      spawned++;
    }
  }

  /** Advance all live particles; dead ones return to the pool. */
  update(dtMs: number): void {
    const dt = dtMs / 1000;
    if (this.trailLeftMs > 0) this.trailLeftMs = Math.max(0, this.trailLeftMs - dtMs);
    for (const b of this.bolts) {
      if (!b.alive) continue;
      b.ageMs += dtMs;
      if (b.ageMs >= b.lifeMs) b.alive = false;
    }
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
      if (p.type === 'snow') {
        p.x += Math.sin(p.ageMs / 340 + p.seed) * 18 * dt;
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
          ctx.strokeStyle = p.color || '#9ecdf5';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.stroke();
          break;
        }
        case 'arc': {
          ctx.globalAlpha = fade;
          ctx.strokeStyle = '#bfe0ff';
          ctx.lineWidth = p.size;
          ctx.beginPath();
          ctx.moveTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          break;
        }
        case 'fire': {
          // Flames shrink as they burn out.
          const r = p.size * (0.35 + 0.65 * fade);
          ctx.globalAlpha = fade * 0.75;
          ctx.fillStyle =
            p.color || FIRE_COLORS[Math.floor(p.seed * 10) % FIRE_COLORS.length];
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'snow': {
          ctx.globalAlpha = fade * 0.95;
          ctx.fillStyle = p.color || '#ffffff';
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'rainbow': {
          ctx.globalAlpha = fade * 0.8;
          ctx.fillStyle = `hsl(${p.hue}, 90%, 62%)`;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rotation);
          ctx.beginPath();
          ctx.ellipse(0, 0, p.size * 1.5, p.size * 0.7, 0, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'shard': {
          ctx.globalAlpha = fade;
          ctx.fillStyle = p.color || '#9aa0a6';
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rotation);
          ctx.beginPath();
          ctx.moveTo(0, -p.size);
          ctx.lineTo(p.size * 0.85, p.size * 0.7);
          ctx.lineTo(-p.size * 0.85, p.size * 0.7);
          ctx.closePath();
          ctx.fill();
          break;
        }
      }
      ctx.restore();
    }
    this.drawBolts(ctx);
  }

  /**
   * Draw the live lightning bolts. Each bolt's intermediate points
   * are re-jittered on every draw (perpendicular offsets, zero at the
   * endpoints), which produces the crackling animation; a soft wide
   * pass under a bright thin pass gives the glow.
   */
  private drawBolts(ctx: CanvasRenderingContext2D): void {
    for (const b of this.bolts) {
      if (!b.alive) continue;
      const fade = 1 - b.ageMs / b.lifeMs;
      const dx = b.tx - b.x;
      const dy = b.ty - b.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      for (let i = 0; i < ARC_POINTS; i++) {
        const t = i / (ARC_POINTS - 1);
        const spread = Math.sin(t * Math.PI) * len * 0.14;
        const off = i === 0 || i === ARC_POINTS - 1 ? 0 : (this.rng() - 0.5) * 2 * spread;
        b.points[i].x = b.x + dx * t + nx * off;
        b.points[i].y = b.y + dy * t + ny * off;
      }
      ctx.save();
      for (const [width, style, alpha] of [
        [4.5, 'rgba(120, 180, 255, 0.55)', 0.55],
        [1.8, '#eaf6ff', 1],
      ] as const) {
        ctx.globalAlpha = fade * alpha;
        ctx.strokeStyle = style;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(b.points[0].x, b.points[0].y);
        for (let i = 1; i < ARC_POINTS; i++) ctx.lineTo(b.points[i].x, b.points[i].y);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /** Kill every particle and bolt (used on destroy). */
  clear(): void {
    for (const p of this.pool) p.alive = false;
    for (const b of this.bolts) b.alive = false;
    this.trailLeftMs = 0;
  }
}
