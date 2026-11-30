import { describe, expect, it, vi } from 'vitest';
import { DecisionMaker } from '../../src/core/index';
import type { Decision, PetState } from '../../src/core/index';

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

const VALID_STATES: PetState[] = ['idle', 'walk', 'run', 'sleep', 'react'];
const BOUNDS = () => ({ minX: 10, maxX: 790 });

/** Run a realistic decision chain: each decision's state completes next. */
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

describe('DecisionMaker', () => {
  it('only ever chooses valid self-driven states', () => {
    const maker = new DecisionMaker({ rng: mulberry32(42), bounds: BOUNDS });
    const decisions = runChain(maker, 1000);
    for (const decision of decisions) {
      expect(VALID_STATES).toContain(decision.state);
    }
    // And the chain actually exercises the main behaviors.
    const seen = new Set(decisions.map((d) => d.state));
    expect(seen.has('idle')).toBe(true);
    expect(seen.has('walk')).toBe(true);
    expect(seen.has('sleep')).toBe(true);
  });

  it('emits sleep exactly once per sleep decision', () => {
    const onSleep = vi.fn();
    const maker = new DecisionMaker({ rng: mulberry32(7), bounds: BOUNDS, onSleep });
    const decisions = runChain(maker, 1000);
    const sleepCount = decisions.filter((d) => d.state === 'sleep').length;
    expect(sleepCount).toBeGreaterThan(0);
    expect(onSleep).toHaveBeenCalledTimes(sleepCount);
  });

  it('produces durations and targets inside their specified ranges', () => {
    const maker = new DecisionMaker({ rng: mulberry32(123), bounds: BOUNDS });
    for (const decision of runChain(maker, 1000)) {
      if (decision.state === 'idle') {
        expect(decision.durationMs).toBeGreaterThanOrEqual(2000);
        expect(decision.durationMs).toBeLessThanOrEqual(6000);
      } else if (decision.state === 'sleep') {
        expect(decision.durationMs).toBeGreaterThanOrEqual(6000);
        expect(decision.durationMs).toBeLessThanOrEqual(15000);
      } else if (decision.state === 'walk' || decision.state === 'run') {
        expect(decision.durationMs).toBeUndefined();
        expect(decision.targetX).toBeGreaterThanOrEqual(10);
        expect(decision.targetX).toBeLessThanOrEqual(790);
      } else if (decision.state === 'react') {
        expect(decision.durationMs).toBe(600);
      }
    }
  });

  it('is deterministic for a given seed', () => {
    const a = runChain(new DecisionMaker({ rng: mulberry32(99), bounds: BOUNDS }), 200);
    const b = runChain(new DecisionMaker({ rng: mulberry32(99), bounds: BOUNDS }), 200);
    expect(a).toEqual(b);
  });

  it('settles back to idle after interaction-ish states', () => {
    const maker = new DecisionMaker({ rng: mulberry32(5), bounds: BOUNDS });
    for (const from of ['react', 'fall', 'dragged'] as PetState[]) {
      const decision = maker.decide(from);
      expect(decision.state).toBe('idle');
    }
    // Waking from sleep also lands in idle.
    expect(maker.decide('sleep').state).toBe('idle');
  });
});
