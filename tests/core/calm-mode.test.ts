import { describe, expect, it, vi } from 'vitest';
import { DecisionMaker, PetController } from '../../src/core/index';
import type { Decision, PetState } from '../../src/core/index';

/**
 * Reduced-motion calm mode (docs/SPEC.md §4, `respectReducedMotion`):
 * while calm, the pet must never roam — decisions are stationary only,
 * watch paths decline, and autonomous beats are never claimed — while
 * direct commands (`do`) keep working.
 */

/** Deterministic RNG (mulberry32) so decision sequences are reproducible. */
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

const BOUNDS = () => ({ minX: 10, maxX: 790 });
const CTRL_BOUNDS = () => ({ minX: 10, maxX: 790, groundY: 600, minY: 96 });
const FRAME_MS = 16;

function runChain(maker: DecisionMaker, steps: number): Decision[] {
  const decisions: Decision[] = [];
  let from: PetState = 'idle';
  for (let i = 0; i < steps; i++) {
    const decision = maker.decide(from);
    decisions.push(decision);
    from = decision.state;
  }
  return decisions;
}

describe('DecisionMaker calm mode', () => {
  it('only ever chooses idle or sleep, never locomotion or react', () => {
    const maker = new DecisionMaker({
      rng: mulberry32(3),
      bounds: BOUNDS,
      calm: () => true,
    });
    const decisions = runChain(maker, 500);
    for (const decision of decisions) {
      expect(['idle', 'sleep']).toContain(decision.state);
      expect(decision.targetX).toBeUndefined();
      expect(decision.platformId).toBeUndefined();
    }
    // Both stationary behaviors do occur (quiet idles + naps).
    const seen = new Set(decisions.map((d) => d.state));
    expect(seen.has('idle')).toBe(true);
    expect(seen.has('sleep')).toBe(true);
  });

  it('calm idles are long (at least the normal maximum)', () => {
    const maker = new DecisionMaker({
      rng: mulberry32(9),
      bounds: BOUNDS,
      calm: () => true,
    });
    const decisions = runChain(maker, 200);
    for (const decision of decisions) {
      if (decision.state === 'idle' && decision.durationMs !== undefined) {
        expect(decision.durationMs).toBeGreaterThanOrEqual(2000);
      }
    }
  });

  it('follows the live calm flag: roaming resumes when it clears', () => {
    let calm = true;
    const maker = new DecisionMaker({
      rng: mulberry32(21),
      bounds: BOUNDS,
      calm: () => calm,
    });
    const calmDecisions = runChain(maker, 100);
    expect(calmDecisions.every((d) => d.state === 'idle' || d.state === 'sleep')).toBe(true);
    calm = false;
    const freeDecisions = runChain(maker, 300);
    expect(freeDecisions.some((d) => d.state === 'walk' || d.state === 'run')).toBe(true);
  });
});

describe('PetController calm mode', () => {
  function makeCalmController(extra: { onDecision?: () => boolean } = {}): PetController {
    return new PetController({
      bounds: CTRL_BOUNDS,
      start: { x: 700, y: 600 },
      rng: mulberry32(11),
      calm: () => true,
      onDecision: extra.onDecision,
    });
  }

  it('never leaves its anchor over a long simulated session', () => {
    const controller = makeCalmController();
    const startX = controller.body.x;
    for (let i = 0; i < 60 * 60 * 5; i++) {
      // ~5 simulated minutes.
      controller.update(FRAME_MS);
      expect(['idle', 'sleep']).toContain(controller.state);
    }
    expect(controller.body.x).toBeCloseTo(startX, 6);
    expect(controller.body.grounded).toBe(true);
  });

  it('never consults the autonomous-beat hook while calm', () => {
    const onDecision = vi.fn(() => true);
    const controller = makeCalmController({ onDecision });
    for (let i = 0; i < 60 * 60; i++) controller.update(FRAME_MS);
    expect(onDecision).not.toHaveBeenCalled();
  });

  it('watch() and watchMedia() decline while calm', () => {
    const controller = makeCalmController();
    const startX = controller.body.x;
    controller.watch({ x: 100, surfaceId: null });
    controller.watchMedia({ spotX: 120, surfaceId: null, faceX: 200 });
    for (let i = 0; i < 600; i++) controller.update(FRAME_MS);
    expect(controller.body.x).toBeCloseTo(startX, 6);
    expect(['idle', 'sleep']).toContain(controller.state);
  });

  it('direct commands still work while calm: do(sleep), do(react), click', () => {
    const controller = makeCalmController();
    controller.doAction('sleep');
    expect(controller.state).toBe('sleep');
    controller.doAction('idle');
    controller.doAction('react');
    expect(controller.state).toBe('react');
    // After the forced behaviors complete, calm decisions resume.
    for (let i = 0; i < 60 * 30; i++) controller.update(FRAME_MS);
    expect(['idle', 'sleep']).toContain(controller.state);
    expect(controller.body.x).toBeCloseTo(700, 6);
  });
});
