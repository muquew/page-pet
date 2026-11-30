import { describe, expect, it } from 'vitest';
import { PetMemory, Vitals } from '../../src/core/index';
import { SkillEngine, SkillRegistry } from '../../src/skills/index';
import type { SkillDef } from '../../src/skills/index';

/**
 * Multi-pet mode runs one of everything per pet. These tests pin the
 * property that makes that safe: vitals, skill cooldowns and element
 * memory hold no shared/module-level state, so two instances evolve
 * fully independently.
 */

const SPARKLE: SkillDef = {
  id: 'sparkle',
  name: 'Sparkle',
  action: 'skill-sparkle',
  trigger: { type: 'random', weight: 1 },
  cooldownSec: 20,
  radius: 180,
  durationMs: 900,
  particles: 'star',
  elementEffect: { type: 'glow', durationMs: 800 },
};

describe('per-pet independence', () => {
  it('two Vitals drain and recover independently', () => {
    const a = new Vitals();
    const b = new Vitals();
    // Run pet A ragged for a simulated minute; B sleeps the same minute.
    for (let t = 0; t < 60_000; t += 100) {
      a.tick(100, 'run');
      b.tick(100, 'sleep');
    }
    expect(a.energy).toBeLessThan(b.energy);
    const moodB = b.mood;
    a.dropMood(30);
    expect(a.mood).toBeLessThan(moodB);
    expect(b.mood).toBe(moodB); // A's mood drop leaves B untouched
  });

  it('two SkillEngines over one registry keep separate cooldowns', () => {
    const registry = new SkillRegistry();
    registry.register(SPARKLE);
    let now = 1_000_000;
    const engineA = new SkillEngine(registry, { now: () => now });
    const engineB = new SkillEngine(registry, { now: () => now });

    expect(engineA.cast('sparkle')).not.toBeNull();
    // A is on cooldown; B — same registry, same instant — is not.
    expect(engineA.canCast('sparkle')).toBeNull();
    expect(engineA.cooldownLeftMs('sparkle')).toBeGreaterThan(0);
    expect(engineB.canCast('sparkle')).not.toBeNull();
    expect(engineB.cooldownLeftMs('sparkle')).toBe(0);

    // B casts too; both cool down on their own clocks.
    expect(engineB.cast('sparkle')).not.toBeNull();
    now += 21_000;
    expect(engineA.canCast('sparkle')).not.toBeNull();
    expect(engineB.canCast('sparkle')).not.toBeNull();
  });

  it('two PetMemory instances remember different elements', () => {
    const a = new PetMemory();
    const b = new PetMemory();
    a.recordVisit('button|buy');
    a.recordClick('button|buy');
    a.recordClick('button|buy');
    a.recordClick('button|buy');
    expect(a.isFavorite('button|buy')).toBe(true);
    expect(a.bonusFor('button|buy')).toBeGreaterThan(0);

    expect(b.favoriteKey()).toBeNull();
    expect(b.bonusFor('button|buy')).toBe(0);
    expect(b.isFavorite('button|buy')).toBe(false);

    b.recordVisit('nav|home');
    expect(b.favoriteKey()).toBe('nav|home'); // B's own top memory…
    expect(b.isFavorite('nav|home')).toBe(false); // …but not yet a favorite
    expect(a.favoriteKey()).toBe('button|buy');
  });
});
