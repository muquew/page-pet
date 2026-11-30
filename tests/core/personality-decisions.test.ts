import { describe, expect, it } from 'vitest';
import { DecisionMaker, PERSONALITY_PRESETS } from '../../src/core/index';
import type { Decision, DecisionMakerOptions, PetState } from '../../src/core/index';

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

function count(decisions: Decision[], state: PetState): number {
  return decisions.filter((d) => d.state === state).length;
}

describe('DecisionMaker with personality', () => {
  it('lively pets locomote much more and sleep less than lazy pets', () => {
    const lively = runChain(
      new DecisionMaker({
        rng: mulberry32(101),
        bounds: BOUNDS,
        personality: PERSONALITY_PRESETS.lively,
      }),
      3000,
    );
    const lazy = runChain(
      new DecisionMaker({
        rng: mulberry32(101),
        bounds: BOUNDS,
        personality: PERSONALITY_PRESETS.lazy,
      }),
      3000,
    );
    const livelyMoves = count(lively, 'walk') + count(lively, 'run');
    const lazyMoves = count(lazy, 'walk') + count(lazy, 'run');
    expect(livelyMoves).toBeGreaterThan(lazyMoves * 1.3);
    expect(count(lazy, 'sleep')).toBeGreaterThan(count(lively, 'sleep') * 1.5);
    // Lively pets also run proportionally more of their locomotion.
    expect(count(lively, 'run') / livelyMoves).toBeGreaterThan(count(lazy, 'run') / lazyMoves);
  });

  it('lively pets idle for less time and lazy pets sleep longer', () => {
    const lively = runChain(
      new DecisionMaker({
        rng: mulberry32(202),
        bounds: BOUNDS,
        personality: PERSONALITY_PRESETS.lively,
      }),
      3000,
    );
    const lazy = runChain(
      new DecisionMaker({
        rng: mulberry32(202),
        bounds: BOUNDS,
        personality: PERSONALITY_PRESETS.lazy,
      }),
      3000,
    );
    const avgIdle = (ds: Decision[]): number => {
      const idles = ds.filter((d) => d.state === 'idle' && d.durationMs !== undefined);
      return idles.reduce((sum, d) => sum + (d.durationMs ?? 0), 0) / idles.length;
    };
    const avgSleep = (ds: Decision[]): number => {
      const sleeps = ds.filter((d) => d.state === 'sleep');
      return sleeps.reduce((sum, d) => sum + (d.durationMs ?? 0), 0) / sleeps.length;
    };
    expect(avgIdle(lively)).toBeLessThan(avgIdle(lazy));
    expect(avgSleep(lazy)).toBeGreaterThan(avgSleep(lively));
  });

  it('bravery gates tall platform climbs', () => {
    const platforms = () => [{ id: 1, baseX: 100, risePx: 500 }];
    const shy = new DecisionMaker({
      rng: mulberry32(7),
      bounds: BOUNDS,
      platforms,
      onFloor: () => true,
      personality: { ...PERSONALITY_PRESETS.calm, bravery: 0.05 },
    });
    const bold = new DecisionMaker({
      rng: mulberry32(7),
      bounds: BOUNDS,
      platforms,
      onFloor: () => true,
      personality: { ...PERSONALITY_PRESETS.calm, bravery: 1 },
    });
    let shyPicks = 0;
    let boldPicks = 0;
    for (let i = 0; i < 800; i++) {
      if (shy.decide('idle').platformId === 1) shyPicks++;
      if (bold.decide('idle').platformId === 1) boldPicks++;
    }
    expect(shyPicks).toBe(0);
    expect(boldPicks).toBeGreaterThan(20);
  });

  it('memory bonuses bias platform picks toward familiar elements', () => {
    const options: DecisionMakerOptions = {
      rng: mulberry32(31),
      bounds: BOUNDS,
      platforms: () => [
        { id: 1, baseX: 100, memoryKey: 'a' },
        { id: 2, baseX: 600, memoryKey: 'b' },
      ],
      onFloor: () => true,
      memoryBonus: (option) => (option.memoryKey === 'b' ? 3 : 0),
    };
    const maker = new DecisionMaker(options);
    let a = 0;
    let b = 0;
    for (let i = 0; i < 3000; i++) {
      const decision = maker.decide('idle');
      if (decision.platformId === 1) a++;
      if (decision.platformId === 2) b++;
    }
    expect(a).toBeGreaterThan(20);
    expect(b).toBeGreaterThan(a * 1.8);
  });

  it('returns to the favorite platform on some decisions', () => {
    const maker = new DecisionMaker({
      rng: mulberry32(47),
      bounds: BOUNDS,
      platforms: () => [
        { id: 1, baseX: 100, memoryKey: 'a' },
        { id: 2, baseX: 600, memoryKey: 'b' },
      ],
      onFloor: () => true,
      favoritePlatform: (options) => options.find((o) => o.memoryKey === 'b') ?? null,
    });
    let favoritePicks = 0;
    for (let i = 0; i < 1500; i++) {
      if (maker.decide('idle').platformId === 2) favoritePicks++;
    }
    // Generic weighted picks alone would give ~half the platform trips
    // to b; the favorite channel adds a dedicated stream on top.
    expect(favoritePicks).toBeGreaterThan(60);
  });
});

describe('DecisionMaker with vitals', () => {
  it('forces sleep when energy is empty, whatever the dice say', () => {
    let sleeps = 0;
    const maker = new DecisionMaker({
      rng: mulberry32(3),
      bounds: BOUNDS,
      vitals: () => ({ mood: 70, energy: 0 }),
      onSleep: () => sleeps++,
    });
    expect(maker.decide('idle').state).toBe('sleep');
    expect(maker.decide('walk').state).toBe('sleep');
    expect(maker.decide('run').state).toBe('sleep');
    expect(sleeps).toBe(3);
  });

  it('biases strongly toward sleep when energy is low', () => {
    let lowSleeps = 0;
    let fullSleeps = 0;
    for (let seed = 0; seed < 300; seed++) {
      const low = new DecisionMaker({
        rng: mulberry32(seed),
        bounds: BOUNDS,
        vitals: () => ({ mood: 70, energy: 20 }),
      });
      if (low.decide('idle').state === 'sleep') lowSleeps++;
      const full = new DecisionMaker({
        rng: mulberry32(seed),
        bounds: BOUNDS,
        vitals: () => ({ mood: 70, energy: 90 }),
      });
      if (full.decide('idle').state === 'sleep') fullSleeps++;
    }
    expect(lowSleeps).toBeGreaterThan(140); // ≈55% per decision
    expect(fullSleeps).toBeLessThan(45); // ≈4% per decision
  });

  it('keeps a tired pet\u2019s walks near where it already is', () => {
    const maker = new DecisionMaker({
      rng: mulberry32(9),
      bounds: BOUNDS,
      vitals: () => ({ mood: 70, energy: 10 }),
      currentX: () => 400,
    });
    let sawWalk = false;
    for (let i = 0; i < 500 && !sawWalk; i++) {
      const decision = maker.decide('walk');
      if (decision.state === 'walk' || decision.state === 'run') {
        sawWalk = true;
        // Confined to ±35% of the 780px span around x=400.
        expect(decision.targetX).toBeGreaterThanOrEqual(400 - 780 * 0.35 - 1);
        expect(decision.targetX).toBeLessThanOrEqual(400 + 780 * 0.35 + 1);
      }
    }
    expect(sawWalk).toBe(true);
  });

  it('suppresses platform exploration while mood is low', () => {
    const platforms = () => [{ id: 1, baseX: 100 }];
    const countPicks = (mood: number): number => {
      const maker = new DecisionMaker({
        rng: mulberry32(55),
        bounds: BOUNDS,
        platforms,
        onFloor: () => true,
        vitals: () => ({ mood, energy: 90 }),
      });
      let picks = 0;
      for (let i = 0; i < 1500; i++) {
        if (maker.decide('idle').platformId === 1) picks++;
      }
      return picks;
    };
    const normal = countPicks(70);
    const glum = countPicks(20);
    expect(normal).toBeGreaterThan(40);
    expect(glum).toBeLessThan(normal * 0.65);
  });

  it('reacts more often while mood is high', () => {
    const countReacts = (mood: number): number => {
      const maker = new DecisionMaker({
        rng: mulberry32(77),
        bounds: BOUNDS,
        vitals: () => ({ mood, energy: 90 }),
      });
      return count(runChain(maker, 4000), 'react');
    };
    expect(countReacts(90)).toBeGreaterThan(countReacts(70) * 1.3);
  });
});
