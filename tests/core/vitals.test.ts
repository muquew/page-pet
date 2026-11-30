import { describe, expect, it } from 'vitest';
import {
  CALM_PERSONALITY,
  PERSONALITY_PRESETS,
  Vitals,
  maxClimbRisePx,
  resolvePersonality,
} from '../../src/core/index';

describe('resolvePersonality', () => {
  it('defaults to the calm baseline when absent', () => {
    expect(resolvePersonality()).toEqual(CALM_PERSONALITY);
    expect(resolvePersonality(undefined)).toEqual(CALM_PERSONALITY);
    expect(resolvePersonality(null)).toEqual(CALM_PERSONALITY);
  });

  it('maps preset names to their parameter sets', () => {
    expect(resolvePersonality('lively')).toEqual(PERSONALITY_PRESETS.lively);
    expect(resolvePersonality('calm')).toEqual(PERSONALITY_PRESETS.calm);
    expect(resolvePersonality('curious')).toEqual(PERSONALITY_PRESETS.curious);
    expect(resolvePersonality('lazy')).toEqual(PERSONALITY_PRESETS.lazy);
    // The presets actually differ where it matters.
    expect(PERSONALITY_PRESETS.lazy.sleepiness).toBeGreaterThan(
      PERSONALITY_PRESETS.lively.sleepiness,
    );
    expect(PERSONALITY_PRESETS.lively.activity).toBeGreaterThan(
      PERSONALITY_PRESETS.lazy.activity,
    );
    expect(PERSONALITY_PRESETS.curious.curiosity).toBe(1);
  });

  it('applies object overrides individually over the calm baseline', () => {
    const resolved = resolvePersonality({ activity: 0.1 });
    expect(resolved.activity).toBe(0.1);
    expect(resolved.curiosity).toBe(CALM_PERSONALITY.curiosity);
    expect(resolved.sleepiness).toBe(CALM_PERSONALITY.sleepiness);
    expect(resolved.bravery).toBe(CALM_PERSONALITY.bravery);
  });

  it('clamps out-of-range parameters into [0, 1]', () => {
    const resolved = resolvePersonality({ activity: 7, bravery: -2 });
    expect(resolved.activity).toBe(1);
    expect(resolved.bravery).toBe(0);
  });

  it('ignores an unrecognized preset name (calm baseline)', () => {
    expect(resolvePersonality('hyper' as never)).toEqual(CALM_PERSONALITY);
  });
});

describe('maxClimbRisePx', () => {
  it('grows with bravery', () => {
    const shy = maxClimbRisePx({ ...CALM_PERSONALITY, bravery: 0 });
    const baseline = maxClimbRisePx(CALM_PERSONALITY);
    const bold = maxClimbRisePx({ ...CALM_PERSONALITY, bravery: 1 });
    expect(shy).toBeLessThan(baseline);
    expect(baseline).toBeLessThan(bold);
    expect(shy).toBe(120);
    expect(bold).toBe(780);
  });
});

describe('Vitals', () => {
  it('starts at the documented readings', () => {
    const vitals = new Vitals();
    expect(vitals.energy).toBe(90);
    expect(vitals.mood).toBe(70);
    expect(vitals.snapshot).toEqual({ mood: 70, energy: 90 });
  });

  it('drains energy faster when running than walking, and slowest idling', () => {
    const running = new Vitals();
    const walking = new Vitals();
    const idling = new Vitals();
    for (let i = 0; i < 100; i++) {
      running.tick(100, 'run');
      walking.tick(100, 'walk');
      idling.tick(100, 'idle');
    }
    // 10 simulated seconds each.
    expect(running.energy).toBeCloseTo(90 - 35, 5);
    expect(walking.energy).toBeCloseTo(90 - 15, 5);
    expect(idling.energy).toBeCloseTo(90 - 2, 5);
    expect(running.energy).toBeLessThan(walking.energy);
    expect(walking.energy).toBeLessThan(idling.energy);
  });

  it('restores energy while sleeping, up to a full tank', () => {
    const vitals = new Vitals();
    vitals.energy = 20;
    vitals.tick(1000, 'sleep');
    expect(vitals.energy).toBeCloseTo(28, 5);
    // A long sleep restores fully and clamps at 100.
    for (let i = 0; i < 200; i++) vitals.tick(100, 'sleep');
    expect(vitals.energy).toBe(100);
  });

  it('never lets the meters leave [0, 100]', () => {
    const vitals = new Vitals();
    for (let i = 0; i < 1000; i++) vitals.tick(100, 'run');
    expect(vitals.energy).toBe(0);
    vitals.dropMood(500);
    expect(vitals.mood).toBe(0);
    vitals.boostMood(500);
    expect(vitals.mood).toBe(100);
  });

  it('decays mood slowly over time, slower while asleep', () => {
    const awake = new Vitals();
    const asleep = new Vitals();
    for (let i = 0; i < 100; i++) {
      awake.tick(100, 'idle');
      asleep.tick(100, 'sleep');
    }
    expect(awake.mood).toBeCloseTo(70 - 2.5, 5);
    expect(asleep.mood).toBeCloseTo(70 - 1, 5);
    expect(asleep.mood).toBeGreaterThan(awake.mood);
  });
});
