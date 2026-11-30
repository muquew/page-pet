import { describe, expect, it } from 'vitest';
import { DecisionMaker } from '../../src/core/index';

const BOUNDS = () => ({ minX: 10, maxX: 790 });

/** RNG fed from a queue; falls back to 0.9 (no sleep/react/platform). */
function queueRng(values: number[]): () => number {
  const queue = [...values];
  return () => queue.shift() ?? 0.9;
}

describe('DecisionMaker platform choices', () => {
  it('sometimes sends the pet to a climbable platform while on the floor', () => {
    const maker = new DecisionMaker({
      // sleep roll, react roll, platform roll (hit), platform pick.
      rng: queueRng([0.9, 0.9, 0.1, 0.0]),
      bounds: BOUNDS,
      platforms: () => [{ id: 7, baseX: 250 }],
      onFloor: () => true,
    });
    const decision = maker.decide('idle');
    expect(decision.state).toBe('walk');
    expect(decision.platformId).toBe(7);
    expect(decision.targetX).toBe(250);
  });

  it('never picks a platform while the pet is not on the floor', () => {
    const maker = new DecisionMaker({
      rng: queueRng([0.9, 0.9]),
      bounds: BOUNDS,
      platforms: () => [{ id: 7, baseX: 250 }],
      onFloor: () => false,
    });
    const decision = maker.decide('idle');
    expect(decision.platformId).toBeUndefined();
  });

  it('never picks a platform when sensing found none', () => {
    const maker = new DecisionMaker({
      rng: queueRng([0.9, 0.9]),
      bounds: BOUNDS,
      platforms: () => [],
      onFloor: () => true,
    });
    const decision = maker.decide('idle');
    expect(decision.platformId).toBeUndefined();
  });
});
