import { describe, expect, it } from 'vitest';
import {
  BUILTIN_SKILLS,
  COMBO_WINDOW_MS,
  ComboTracker,
  SkillEngine,
  SkillRegistry,
  combosOf,
  parseSkillDef,
  performCastWithCombo,
} from '../../src/skills/index';
import type { SkillDef } from '../../src/skills/index';

function registryWithBuiltins(): SkillRegistry {
  const registry = new SkillRegistry();
  for (const def of BUILTIN_SKILLS) registry.register(def);
  return registry;
}

function makeTracker(registry: SkillRegistry = registryWithBuiltins()): {
  tracker: ComboTracker;
  advance: (ms: number) => void;
} {
  let now = 5_000_000;
  return {
    tracker: new ComboTracker(registry, () => now),
    advance: (ms: number) => {
      now += ms;
    },
  };
}

/** A minimal valid raw skill definition, for custom registrations. */
function rawSkill(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    name: id,
    action: `skill-${id}`,
    trigger: { type: 'api', weight: 1 },
    cooldownSec: 5,
    radius: 100,
    durationMs: 500,
    particles: 'star',
    elementEffect: { type: 'glow', durationMs: 500 },
    ...extra,
  };
}

describe('ComboTracker (definition-driven)', () => {
  it('sparkle + thunder fires storm-sparkle, in either order', () => {
    const a = makeTracker();
    expect(a.tracker.noteCast('sparkle', 'star')).toBeNull();
    a.advance(800);
    expect(a.tracker.noteCast('thunder', 'arc')).toBe('storm-sparkle');

    const b = makeTracker();
    expect(b.tracker.noteCast('thunder', 'arc')).toBeNull();
    b.advance(800);
    expect(b.tracker.noteCast('sparkle', 'star')).toBe('storm-sparkle');
  });

  it('fire + snow fires steam, matched by particle types', () => {
    const { tracker, advance } = makeTracker();
    expect(tracker.noteCast('ember', 'fire')).toBeNull();
    advance(1200);
    expect(tracker.noteCast('snowfall', 'snow')).toBe('steam');
  });

  it('steam matches any fire skill followed by any snow skill, not just the built-ins', () => {
    const registry = registryWithBuiltins();
    registry.registerRaw(rawSkill('wildfire', { particles: 'fire' }));
    registry.registerRaw(rawSkill('blizzard', { particles: 'snow' }));
    const { tracker, advance } = makeTracker(registry);
    // The built-in snowfall declares the step keyed on fire particles,
    // so a pack-defined fire skill completes it too.
    expect(tracker.noteCast('wildfire', 'fire')).toBeNull();
    advance(500);
    expect(tracker.noteCast('snowfall', 'snow')).toBe('steam');
  });

  it('no combo when the gap exceeds the window', () => {
    const { tracker, advance } = makeTracker();
    tracker.noteCast('sparkle', 'star');
    advance(COMBO_WINDOW_MS + 1);
    expect(tracker.noteCast('thunder', 'arc')).toBeNull();
  });

  it('a combo fires exactly at the window edge', () => {
    const { tracker, advance } = makeTracker();
    tracker.noteCast('sparkle', 'star');
    advance(COMBO_WINDOW_MS);
    expect(tracker.noteCast('thunder', 'arc')).toBe('storm-sparkle');
  });

  it('unrelated pairs cast plainly', () => {
    const { tracker, advance } = makeTracker();
    expect(tracker.noteCast('sparkle', 'star')).toBeNull();
    advance(300);
    expect(tracker.noteCast('snowfall', 'snow')).toBeNull();
    advance(300);
    expect(tracker.noteCast('rainbow', 'rainbow')).toBeNull();
  });

  it('the same skill three times in a row fires frenzy on the third', () => {
    const { tracker, advance } = makeTracker();
    expect(tracker.noteCast('sparkle', 'star')).toBeNull();
    advance(1000);
    expect(tracker.noteCast('sparkle', 'star')).toBeNull();
    advance(1000);
    expect(tracker.noteCast('sparkle', 'star')).toBe('frenzy');
    // The streak resets: a fourth cast starts over.
    advance(1000);
    expect(tracker.noteCast('sparkle', 'star')).toBeNull();
  });

  it('a broken chain (gap too long) restarts the frenzy streak', () => {
    const { tracker, advance } = makeTracker();
    tracker.noteCast('jolt', 'spark');
    advance(1000);
    tracker.noteCast('jolt', 'spark');
    advance(COMBO_WINDOW_MS + 500);
    expect(tracker.noteCast('jolt', 'spark')).toBeNull();
    advance(1000);
    expect(tracker.noteCast('jolt', 'spark')).toBeNull();
    advance(1000);
    expect(tracker.noteCast('jolt', 'spark')).toBe('frenzy');
  });

  it('reset forgets the chain', () => {
    const { tracker, advance } = makeTracker();
    tracker.noteCast('sparkle', 'star');
    tracker.reset();
    advance(100);
    expect(tracker.noteCast('thunder', 'arc')).toBeNull();
  });

  it('a per-step withinMs overrides the default window', () => {
    const registry = registryWithBuiltins();
    registry.registerRaw(
      rawSkill('slow-burn', { combo: { after: 'sparkle', withinMs: 6000, result: 'steam' } }),
    );
    const { tracker, advance } = makeTracker(registry);
    tracker.noteCast('sparkle', 'star');
    advance(4000); // beyond the default 2.5 s window, inside the step's 6 s
    expect(tracker.noteCast('slow-burn', 'star')).toBe('steam');
  });

  it('three-step chains resolve through the result skill as the next anchor', () => {
    const registry = registryWithBuiltins();
    // zap →(bolt declares after zap)→ zap-bolt →(surge declares
    // after zap-bolt)→ super-surge: the middle step's RESULT id is
    // what the third step matches against.
    registry.registerRaw(rawSkill('zap'));
    registry.registerRaw(
      rawSkill('bolt', { particles: 'arc', combo: { after: 'zap', result: 'zap-bolt' } }),
    );
    registry.registerRaw(rawSkill('zap-bolt', { particles: 'arc' }));
    registry.registerRaw(
      rawSkill('surge', { combo: { after: 'zap-bolt', result: 'super-surge' } }),
    );
    registry.registerRaw(rawSkill('super-surge', { particles: 'arc' }));

    const { tracker, advance } = makeTracker(registry);
    expect(tracker.noteCast('zap', 'star')).toBeNull();
    advance(400);
    expect(tracker.noteCast('bolt', 'arc')).toBe('zap-bolt');
    advance(400);
    expect(tracker.noteCast('surge', 'star')).toBe('super-surge');
  });

  it('a chain does not skip a step: the third skill alone cannot complete it', () => {
    const registry = registryWithBuiltins();
    registry.registerRaw(rawSkill('zap'));
    registry.registerRaw(
      rawSkill('bolt', { particles: 'arc', combo: { after: 'zap', result: 'zap-bolt' } }),
    );
    registry.registerRaw(rawSkill('zap-bolt'));
    registry.registerRaw(
      rawSkill('surge', { combo: { after: 'zap-bolt', result: 'super-surge' } }),
    );
    registry.registerRaw(rawSkill('super-surge'));
    const { tracker, advance } = makeTracker(registry);
    tracker.noteCast('zap', 'star');
    advance(400);
    // surge follows 'zap-bolt', but the previous effective id is 'zap'.
    expect(tracker.noteCast('surge', 'star')).toBeNull();
  });
});

describe('combo declarations: parsing and reference validation', () => {
  it('parseSkillDef keeps valid steps and drops invalid ones without failing the skill', () => {
    const def = parseSkillDef(
      rawSkill('mixed', {
        combo: [
          { after: 'sparkle', result: 'steam' },
          { after: 'sparkle' }, // no result: dropped
          { result: 'steam' }, // no after/afterParticles: dropped
          { after: 'sparkle', result: 'steam', repeat: 1 }, // repeat < 2: dropped
          'nonsense', // not an object: dropped
        ],
      }),
    );
    expect(def).not.toBeNull();
    expect(combosOf(def as SkillDef)).toEqual([{ after: 'sparkle', result: 'steam' }]);
  });

  it('a step with an unknown result is reported by comboIssues and never fires', () => {
    const registry = registryWithBuiltins();
    registry.registerRaw(
      rawSkill('dreamer', { combo: { after: 'sparkle', result: 'not-a-skill' } }),
    );
    expect(registry.comboIssues().join(' ')).toContain('not-a-skill');
    const { tracker, advance } = makeTracker(registry);
    tracker.noteCast('sparkle', 'star');
    advance(300);
    expect(tracker.noteCast('dreamer', 'star')).toBeNull();
  });

  it('a step following an unknown skill is reported and never fires', () => {
    const registry = registryWithBuiltins();
    registry.registerRaw(
      rawSkill('dreamer', { combo: { after: 'ghost-skill', result: 'steam' } }),
    );
    expect(registry.comboIssues().join(' ')).toContain('ghost-skill');
    const { tracker } = makeTracker(registry);
    expect(tracker.noteCast('dreamer', 'star')).toBeNull();
  });

  it('the built-in declarations are reference-clean', () => {
    expect(registryWithBuiltins().comboIssues()).toEqual([]);
  });
});

describe('performCastWithCombo: the combo cooldown rule', () => {
  function makeRig(): {
    engine: SkillEngine;
    tracker: ComboTracker;
    advance: (ms: number) => void;
  } {
    let now = 5_000_000;
    const registry = registryWithBuiltins();
    return {
      engine: new SkillEngine(registry, { now: () => now }),
      tracker: new ComboTracker(registry, () => now),
      advance: (ms: number) => {
        now += ms;
      },
    };
  }
  const always = (): boolean => true;

  it('a combo charges the result skill, not the triggering skill', () => {
    const { engine, tracker, advance } = makeRig();
    expect(performCastWithCombo(engine, tracker, 'sparkle', always)?.combo).toBeNull();
    // sparkle paid its own cooldown as a plain first cast.
    expect(engine.canCast('sparkle')).toBeNull();

    advance(800);
    const second = performCastWithCombo(engine, tracker, 'thunder', always);
    expect(second?.combo).toBe('storm-sparkle');
    // thunder did NOT pay its own cooldown for the combo cast…
    expect(engine.canCast('thunder')).not.toBeNull();
    // …the result skill paid for the whole sequence instead.
    expect(engine.canCast('storm-sparkle')).toBeNull();
    expect(engine.cooldownLeftMs('storm-sparkle')).toBeGreaterThan(0);
  });

  it('a plain cast charges only its own cooldown', () => {
    const { engine, tracker } = makeRig();
    expect(performCastWithCombo(engine, tracker, 'rainbow', always)?.combo).toBeNull();
    expect(engine.canCast('rainbow')).toBeNull();
    expect(engine.canCast('frenzy')).not.toBeNull();
  });

  it('when the result is on cooldown the combo does not fire and the cast stays plain', () => {
    const { engine, tracker, advance } = makeRig();
    engine.markCast('storm-sparkle'); // result cooling down from an earlier combo
    performCastWithCombo(engine, tracker, 'sparkle', always);
    advance(800);
    const second = performCastWithCombo(engine, tracker, 'thunder', always);
    expect(second?.combo).toBeNull();
    // Plain fallback: thunder paid its own cooldown this time.
    expect(engine.canCast('thunder')).toBeNull();
  });

  it('a refused cast charges nothing and does not advance the chain', () => {
    const { engine, tracker, advance } = makeRig();
    performCastWithCombo(engine, tracker, 'sparkle', always);
    advance(800);
    expect(performCastWithCombo(engine, tracker, 'thunder', () => false)).toBeNull();
    expect(engine.canCast('thunder')).not.toBeNull();
    // The chain did not advance: a later real thunder still combos.
    advance(300);
    expect(performCastWithCombo(engine, tracker, 'thunder', always)?.combo).toBe(
      'storm-sparkle',
    );
  });

  it('frenzy charges the frenzy cooldown on the third cast only', () => {
    // Give sparkle a negligible cooldown so three casts fit the window
    // (the rule under test is combo charging, not sparkle's cooldown).
    const registry = registryWithBuiltins();
    registry.registerRaw(
      rawSkill('sparkle', {
        cooldownSec: 0.05,
        combo: [
          { after: 'thunder', result: 'storm-sparkle' },
          { after: 'sparkle', repeat: 3, result: 'frenzy' },
        ],
      }),
    );
    let now = 9_000_000;
    const engine = new SkillEngine(registry, { now: () => now });
    const tracker = new ComboTracker(registry, () => now);
    expect(performCastWithCombo(engine, tracker, 'sparkle', always)?.combo).toBeNull();
    now += 300;
    expect(performCastWithCombo(engine, tracker, 'sparkle', always)?.combo).toBeNull();
    now += 300;
    expect(performCastWithCombo(engine, tracker, 'sparkle', always)?.combo).toBe('frenzy');
    expect(engine.canCast('frenzy')).toBeNull();
  });
});

describe('the shipped default-cat pack keeps the built-in combos', () => {
  // Regression guard: the session overlays a pack's own `skills` over
  // the built-ins (later sources win), and default-cat redefines
  // sparkle/thunder in its pet.json. When those overlay entries lacked
  // the combo declarations, NO combo could ever fire for the flagship
  // pack even though the engine data was correct — the e2e combo
  // tests caught it; this pins the manifest itself.
  it('sparkle → thunder fires storm-sparkle through the pack overlay', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const manifest = JSON.parse(
      readFileSync(join(process.cwd(), 'pets/default-cat/pet.json'), 'utf8'),
    ) as { skills?: unknown[] };
    const registry = registryWithBuiltins();
    for (const raw of manifest.skills ?? []) registry.registerRaw(raw);
    const engine = new SkillEngine(registry);
    const { tracker } = makeTracker(registry);
    const perform = (): boolean => true;
    expect(performCastWithCombo(engine, tracker, 'sparkle', perform)?.combo).toBeNull();
    expect(performCastWithCombo(engine, tracker, 'thunder', perform)?.combo).toBe(
      'storm-sparkle',
    );
  });
});
