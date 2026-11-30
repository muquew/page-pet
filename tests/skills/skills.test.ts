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

  it('accepts the new particle and effect types', () => {
    for (const particles of ['arc', 'fire', 'snow', 'rainbow'] as const) {
      expect(parseSkillDef({ id: `p-${particles}`, particles })?.particles).toBe(particles);
    }
    for (const type of ['scatter', 'tilt', 'shatter'] as const) {
      expect(parseSkillDef({ id: `e-${type}`, elementEffect: type })?.elementEffect.type).toBe(
        type,
      );
    }
  });
});

describe('built-in skills coverage', () => {
  it('ships thunder, snowfall and rainbow with their looks', () => {
    const registry = registryWithBuiltins();
    expect(registry.get('thunder')).toMatchObject({
      action: 'skill-thunder',
      particles: 'arc',
      elementEffect: { type: 'shake', durationMs: 700 },
    });
    expect(registry.get('snowfall')).toMatchObject({ particles: 'snow' });
    expect(registry.get('rainbow')).toMatchObject({ particles: 'rainbow' });
  });

  it('every particle type and element effect is used by a built-in', () => {
    const particles = new Set(BUILTIN_SKILLS.map((d) => d.particles));
    expect(particles).toEqual(
      new Set(['spark', 'petal', 'star', 'bubble', 'arc', 'fire', 'snow', 'rainbow']),
    );
    const effects = new Set(BUILTIN_SKILLS.map((d) => d.elementEffect.type));
    // 'none' is the absence of an effect (the steam combo result), not
    // an effect type this coverage check is about.
    effects.delete('none');
    expect(effects).toEqual(
      new Set(['shake', 'glow', 'flip', 'bounce', 'scatter', 'tilt', 'shatter']),
    );
  });
});

describe('host config skills (registration order)', () => {
  it('config definitions override pack and built-in definitions by id', () => {
    const registry = registryWithBuiltins();
    // Pet pack layer.
    registry.registerRaw({ id: 'sparkle', cooldownSec: 9 });
    expect(registry.get('sparkle')?.cooldownSec).toBe(9);
    // Host config layer wins.
    registry.registerRaw({ id: 'sparkle', cooldownSec: 4 });
    expect(registry.get('sparkle')?.cooldownSec).toBe(4);
  });

  it('a valid custom skill registers; invalid ones are skipped without throwing', () => {
    const registry = registryWithBuiltins();
    const before = registry.all().length;
    let ok = true;
    try {
      ok = registry.registerRaw({
        id: 'cheer',
        particles: 'petal',
        elementEffect: { type: 'bounce', durationMs: 800 },
      });
    } catch {
      ok = false;
    }
    expect(ok).toBe(true);
    expect(registry.get('cheer')?.particles).toBe('petal');

    expect(registry.registerRaw({ id: 'Not A Skill', particles: 'laser' })).toBe(false);
    expect(registry.registerRaw(null)).toBe(false);
    expect(registry.registerRaw('cheer')).toBe(false);
    // Built-ins are untouched by the invalid entries.
    expect(registry.all().length).toBe(before + 1);
    expect(registry.get('sparkle')).not.toBeNull();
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
