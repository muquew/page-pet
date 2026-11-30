import { describe, expect, it } from 'vitest';
import { MAX_PARTICLES, ParticleSystem } from '../../src/skills/particles';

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
});
