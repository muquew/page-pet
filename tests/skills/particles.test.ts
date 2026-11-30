import { describe, expect, it } from 'vitest';
import {
  MAX_ARC_BOLTS,
  MAX_PARTICLES,
  ParticleSystem,
} from '../../src/skills/particles';

/** A canvas context stub that records arc() centers for motion checks. */
function recordingCtx(): { ctx: CanvasRenderingContext2D; arcs: Array<{ x: number; y: number }> } {
  const arcs: Array<{ x: number; y: number }> = [];
  const noop = (): void => {};
  const ctx = {
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    fill: noop,
    translate: noop,
    rotate: noop,
    ellipse: noop,
    arc: (x: number, y: number) => {
      arcs.push({ x, y });
    },
    globalAlpha: 1,
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, arcs };
}

/** Deterministic rng so spawn counts and lifetimes are stable. */
function seeded(): () => number {
  let a = 42 >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('ParticleSystem', () => {
  it('spawns the requested burst size', () => {
    const system = new ParticleSystem(seeded());
    system.burst(100, 100, 'star', 24);
    expect(system.aliveCount).toBe(24);
  });

  it('default burst lands in the 18–30 range', () => {
    const system = new ParticleSystem(seeded());
    system.burst(0, 0, 'spark');
    expect(system.aliveCount).toBeGreaterThanOrEqual(18);
    expect(system.aliveCount).toBeLessThanOrEqual(30);
  });

  it('expires particles after their lifetime and frees the pool', () => {
    const system = new ParticleSystem(seeded());
    system.burst(0, 0, 'bubble', 10);
    expect(system.aliveCount).toBe(10);
    // Longest bubble lifetime is 1.4 s.
    system.update(1500);
    expect(system.aliveCount).toBe(0);
    // Pool slots are reusable after expiry.
    system.burst(0, 0, 'star', 5);
    expect(system.aliveCount).toBe(5);
  });

  it('never exceeds the pool cap', () => {
    const system = new ParticleSystem(seeded());
    for (let i = 0; i < 30; i++) system.burst(0, 0, 'spark', 30);
    expect(system.aliveCount).toBeLessThanOrEqual(MAX_PARTICLES);
  });

  it('moves particles over time and clear() kills them all', () => {
    const system = new ParticleSystem(seeded());
    system.burst(50, 50, 'petal', 8);
    system.update(100);
    expect(system.aliveCount).toBe(8);
    system.clear();
    expect(system.aliveCount).toBe(0);
  });

  it('fire particles rise above their spawn point', () => {
    const system = new ParticleSystem(seeded());
    system.burst(100, 200, 'fire', 20);
    system.update(450);
    const { ctx, arcs } = recordingCtx();
    system.draw(ctx);
    expect(arcs.length).toBeGreaterThan(0);
    const meanY = arcs.reduce((sum, a) => sum + a.y, 0) / arcs.length;
    expect(meanY).toBeLessThan(200);
  });

  it('snow lives up to ~2.5 s, far longer than a spark burst', () => {
    const system = new ParticleSystem(seeded());
    system.burst(0, 0, 'snow', 12);
    system.update(1500);
    expect(system.aliveCount).toBe(12);
    system.update(1100);
    expect(system.aliveCount).toBe(0);
  });

  it('snow drifts downward slowly', () => {
    const system = new ParticleSystem(seeded());
    system.burst(100, 100, 'snow', 16);
    system.update(600);
    const { ctx, arcs } = recordingCtx();
    system.draw(ctx);
    expect(arcs.length).toBeGreaterThan(0);
    const meanY = arcs.reduce((sum, a) => sum + a.y, 0) / arcs.length;
    expect(meanY).toBeGreaterThan(100);
  });

  it('arcTo fires bounded bolts that expire within ~0.5 s', () => {
    const system = new ParticleSystem(seeded());
    system.arcTo(0, 0, 120, 40, 99);
    expect(system.arcAlive).toBe(MAX_ARC_BOLTS);
    system.update(300);
    expect(system.arcAlive).toBeGreaterThan(0);
    system.update(300);
    expect(system.arcAlive).toBe(0);
  });

  it('arc bolts are drawn as polylines', () => {
    const system = new ParticleSystem(seeded());
    system.arcTo(10, 10, 110, 60, 3);
    const lines: number[] = [];
    const { ctx } = recordingCtx();
    ctx.lineTo = (x: number, y: number) => {
      lines.push(x, y);
    };
    system.draw(ctx);
    // 3 bolts × 2 passes × 8 segments each.
    expect(lines.length).toBe(3 * 2 * 8 * 2);
  });

  it('rainbow trail emits while active and stops after its duration', () => {
    const system = new ParticleSystem(seeded());
    system.trailTick(50, 50);
    expect(system.aliveCount).toBe(0);

    system.startTrail(3000);
    expect(system.trailActive).toBe(true);
    system.trailTick(50, 50);
    system.trailTick(60, 50);
    expect(system.aliveCount).toBe(4);

    system.update(3100);
    expect(system.trailActive).toBe(false);
    const before = system.aliveCount;
    system.trailTick(70, 50);
    expect(system.aliveCount).toBe(before);
  });

  it('shard bursts spawn triangles that expire and free the pool', () => {
    const system = new ParticleSystem(seeded());
    system.shardBurst(100, 100, 80, 40, 'rgb(10, 20, 30)');
    expect(system.aliveCount).toBe(14);
    system.update(1000);
    expect(system.aliveCount).toBe(0);
  });
});
