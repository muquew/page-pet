import { describe, expect, it } from 'vitest';
import {
  BUILTIN_SKILLS,
  SkillEngine,
  SkillRegistry,
  parseSkillDef,
} from '../../src/skills/index';

function registryWithBuiltins(): SkillRegistry {
  const registry = new SkillRegistry();
  for (const def of BUILTIN_SKILLS) registry.register(def);
  return registry;
}

describe('parseSkillDef', () => {
  it('parses the full SPEC §5 object form', () => {
    const def = parseSkillDef({
      id: 'thunder',
      name: '十万伏特',
      action: 'skill-thunder',
      trigger: { type: 'click', weight: 2 },
      cooldownSec: 15,
      radius: 220,
      durationMs: 1200,
      particles: 'spark',
      elementEffect: { type: 'shake', durationMs: 600 },
    });
    expect(def).toEqual({
      id: 'thunder',
      name: '十万伏特',
      action: 'skill-thunder',
      trigger: { type: 'click', weight: 2 },
      cooldownSec: 15,
      radius: 220,
      durationMs: 1200,
      particles: 'spark',
      elementEffect: { type: 'shake', durationMs: 600 },
    });
  });

  it('accepts string shorthands and fills defaults', () => {
    const def = parseSkillDef({ id: 'bloom', trigger: 'api', elementEffect: 'bounce' });
    expect(def).not.toBeNull();
    expect(def?.action).toBe('skill-bloom');
    expect(def?.trigger).toEqual({ type: 'api', weight: 1 });
    expect(def?.elementEffect.type).toBe('bounce');
    expect(def?.cooldownSec).toBeGreaterThan(0);
    expect(def?.particles).toBe('star');
  });

  it('rejects entries without a kebab-case id', () => {
    expect(parseSkillDef(null)).toBeNull();
    expect(parseSkillDef({})).toBeNull();
    expect(parseSkillDef({ id: 'Not Kebab' })).toBeNull();
    expect(parseSkillDef({ id: 42 })).toBeNull();
  });

  it('sanitizes unknown particle / effect / trigger values to defaults', () => {
    const def = parseSkillDef({
      id: 'odd',
      particles: 'laser',
      elementEffect: { type: 'explode', durationMs: 100 },
      trigger: { type: 'whenever' },
    });
    expect(def?.particles).toBe('star');
    expect(def?.elementEffect.type).toBe('glow');
    expect(def?.trigger.type).toBe('random');
  });
});

describe('SkillRegistry', () => {
  it('ships the sparkle built-in as a random-castable skill', () => {
    const registry = registryWithBuiltins();
    const sparkle = registry.get('sparkle');
    expect(sparkle).not.toBeNull();
    expect(sparkle?.action).toBe('skill-sparkle');
    expect(sparkle?.particles).toBe('star');
    expect(sparkle?.elementEffect.type).toBe('glow');
    expect(registry.randomCastable().map((d) => d.id)).toContain('sparkle');
  });

  it('lets a pack definition override a built-in with the same id', () => {
    const registry = registryWithBuiltins();
    expect(registry.registerRaw({ id: 'sparkle', cooldownSec: 3 })).toBe(true);
    expect(registry.get('sparkle')?.cooldownSec).toBe(3);
  });

  it('ignores invalid raw definitions', () => {
    const registry = new SkillRegistry();
    expect(registry.registerRaw({ nope: true })).toBe(false);
    expect(registry.all()).toEqual([]);
  });
});

describe('SkillEngine cooldowns', () => {
  function makeEngine(): { engine: SkillEngine; advance: (ms: number) => void } {
    let now = 1_000_000;
    const engine = new SkillEngine(registryWithBuiltins(), { now: () => now });
    return {
      engine,
      advance: (ms: number) => {
        now += ms;
      },
    };
  }

  it('casts once, then refuses until the cooldown elapses', () => {
    const { engine, advance } = makeEngine();
    expect(engine.cast('sparkle')?.id).toBe('sparkle');
    expect(engine.cast('sparkle')).toBeNull();
    expect(engine.cooldownLeftMs('sparkle')).toBeGreaterThan(0);

    advance(19_999);
    expect(engine.cast('sparkle')).toBeNull();
    advance(1);
    expect(engine.cast('sparkle')?.id).toBe('sparkle');
  });

  it('refuses unknown skills without throwing', () => {
    const { engine } = makeEngine();
    expect(engine.canCast('nope')).toBeNull();
    expect(engine.cast('nope')).toBeNull();
    expect(engine.cooldownLeftMs('nope')).toBe(0);
  });

  it('canCast does not burn the cooldown; markCast does', () => {
    const { engine } = makeEngine();
    expect(engine.canCast('sparkle')).not.toBeNull();
    expect(engine.canCast('sparkle')).not.toBeNull();
    engine.markCast('sparkle');
    expect(engine.canCast('sparkle')).toBeNull();
  });

  it('reset clears all cooldowns', () => {
    const { engine } = makeEngine();
    engine.cast('sparkle');
    engine.reset();
    expect(engine.canCast('sparkle')).not.toBeNull();
  });
});
