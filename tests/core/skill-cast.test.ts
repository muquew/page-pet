import { describe, expect, it } from 'vitest';
import { PetController } from '../../src/core/index';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BOUNDS = () => ({ minX: 10, maxX: 790, groundY: 600, minY: 96 });
const FRAME_MS = 16;

function makeController(extra: { onDecision?: () => boolean } = {}): PetController {
  return new PetController({
    bounds: BOUNDS,
    start: { x: 400, y: 600 },
    rng: mulberry32(7),
    onDecision: extra.onDecision,
  });
}

describe('PetController.castSkill', () => {
  it('enters the skill state and renders the skill action', () => {
    const controller = makeController();
    expect(controller.castSkill('skill-sparkle', 900)).toBe(true);
    expect(controller.state).toBe('skill');
    expect(controller.actionName).toBe('skill-sparkle');
  });

  it('returns to autonomous behavior after the cast duration', () => {
    const controller = makeController();
    controller.castSkill('skill-sparkle', 900);
    for (let i = 0; i < 200 && controller.state === 'skill'; i++) {
      controller.update(FRAME_MS);
    }
    expect(controller.state).not.toBe('skill');
    expect(controller.actionName).toBe(controller.state);
  });

  it('is refused while the pet is dragged', () => {
    const controller = makeController();
    controller.grab({ x: 400, y: 600 });
    expect(controller.state).toBe('dragged');
    expect(controller.castSkill('skill-sparkle', 900)).toBe(false);
    expect(controller.state).toBe('dragged');
  });

  it('is refused while the pet is falling', () => {
    const controller = makeController();
    controller.doAction('fall');
    expect(controller.state).toBe('fall');
    expect(controller.castSkill('skill-sparkle', 900)).toBe(false);
  });

  it('actionName falls back to the state name outside the skill state', () => {
    const controller = makeController();
    expect(controller.actionName).toBe(controller.state);
  });
});

describe('PetController onDecision hook', () => {
  it('lets the hook claim a decision beat', () => {
    let claims = 0;
    // The hook already fires during construction (first decision), so
    // it reaches the controller through a holder filled in afterwards.
    const holder: { c: PetController | null } = { c: null };
    const controller = makeController({
      onDecision: () => {
        if (!holder.c) return false;
        claims++;
        // Claim the beat by casting.
        return holder.c.castSkill('skill-sparkle', 500);
      },
    });
    holder.c = controller;
    // Force decision points by expiring timed states until one is claimed.
    for (let i = 0; i < 3000 && claims === 0; i++) controller.update(FRAME_MS);
    expect(claims).toBeGreaterThan(0);
    expect(controller.state).toBe('skill');
  });

  it('falls through to the decision maker when the hook declines', () => {
    const controller = makeController({ onDecision: () => false });
    const before = controller.state;
    for (let i = 0; i < 400; i++) controller.update(FRAME_MS);
    // The pet kept behaving autonomously (some state was visited).
    expect(['idle', 'walk', 'run', 'sleep', 'react', before]).toContain(controller.state);
  });
});
