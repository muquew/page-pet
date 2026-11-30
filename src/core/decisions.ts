/**
 * Decision maker: picks the pet's next behavior with weighted randomness
 * (docs/DESIGN.md §6). Consulted whenever a behavior completes — a timed
 * state expires, a walk arrives, a fall lands. It only ever chooses from
 * the self-driven states (idle/walk/run/sleep/react); interaction states
 * (dragged, fall) and skills are entered through other paths.
 */

import type { PetState } from './index';

/** One chosen behavior. */
export interface Decision {
  state: PetState;
  /**
   * How long to stay in the state, ms. Undefined for walk/run, which end
   * on arrival at `targetX` instead.
   */
  durationMs?: number;
  /** Walk/run destination: anchor x in viewport pixels. */
  targetX?: number;
}

export interface DecisionMakerOptions {
  /** Random source in [0, 1). Injectable so tests can seed it. */
  rng?: () => number;
  /** Called exactly once each time a sleep behavior is chosen. */
  onSleep?: () => void;
  /** Roaming range used to pick walk/run targets. */
  bounds?: () => { minX: number; maxX: number };
}

/** Behavior durations, ms (docs/DESIGN.md §6, docs/SPEC.md §3). */
export const IDLE_MIN_MS = 2000;
export const IDLE_MAX_MS = 6000;
export const SLEEP_MIN_MS = 6000;
export const SLEEP_MAX_MS = 15000;
/** Matches the state machine's react auto-return (600 ms). */
export const REACT_DURATION_MS = 600;
/** Chance of an unprovoked reaction per decision. */
const REACT_CHANCE = 0.06;
/** Base chance of falling asleep per decision while idling. */
const SLEEP_BASE_CHANCE = 0.04;
/** Sleep chance once the pet has idled through several decisions. */
const SLEEP_STREAK_CHANCE = 0.35;
/** Consecutive idle decisions that count as a "long idle streak". */
const IDLE_STREAK_FOR_SLEEP = 3;

interface WeightedChoice {
  state: PetState;
  weight: number;
}

export class DecisionMaker {
  private readonly rng: () => number;
  private readonly onSleep?: () => void;
  private readonly bounds: () => { minX: number; maxX: number };
  /** Consecutive decisions spent idling; long streaks invite sleep. */
  private idleStreak = 0;

  constructor(options: DecisionMakerOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.onSleep = options.onSleep;
    this.bounds = options.bounds ?? (() => ({ minX: 0, maxX: 0 }));
  }

  /** Choose the next behavior, given the state that just completed. */
  decide(from: PetState): Decision {
    if (from === 'sleep') {
      // Waking up: reset the streak and stand idle for a short while.
      this.idleStreak = 0;
      return { state: 'idle', durationMs: this.range(IDLE_MIN_MS, 4000) };
    }
    if (from !== 'idle' && from !== 'walk' && from !== 'run') {
      // react/fall/dragged/climb/skill always settle back into idle first.
      return { state: 'idle', durationMs: this.range(IDLE_MIN_MS, 5000) };
    }

    this.idleStreak = from === 'idle' ? this.idleStreak + 1 : 0;

    const sleepChance = this.idleStreak >= IDLE_STREAK_FOR_SLEEP ? SLEEP_STREAK_CHANCE : SLEEP_BASE_CHANCE;
    if (this.rng() < sleepChance) return this.sleepDecision();
    if (this.rng() < REACT_CHANCE) return { state: 'react', durationMs: REACT_DURATION_MS };

    const choices: WeightedChoice[] =
      from === 'idle'
        ? [
            { state: 'walk', weight: 45 },
            { state: 'idle', weight: 30 },
            { state: 'run', weight: 12 },
          ]
        : [
            { state: 'idle', weight: 55 },
            { state: 'walk', weight: 25 },
            { state: 'run', weight: 8 },
          ];
    const picked = this.pick(choices);
    if (picked === 'walk' || picked === 'run') {
      return { state: picked, targetX: this.pickTargetX() };
    }
    return { state: 'idle', durationMs: this.range(IDLE_MIN_MS, IDLE_MAX_MS) };
  }

  private sleepDecision(): Decision {
    this.idleStreak = 0;
    this.onSleep?.();
    return { state: 'sleep', durationMs: this.range(SLEEP_MIN_MS, SLEEP_MAX_MS) };
  }

  private pick(choices: WeightedChoice[]): PetState {
    const total = choices.reduce((sum, c) => sum + c.weight, 0);
    let roll = this.rng() * total;
    for (const choice of choices) {
      roll -= choice.weight;
      if (roll < 0) return choice.state;
    }
    return choices[choices.length - 1].state;
  }

  private pickTargetX(): number {
    const { minX, maxX } = this.bounds();
    return minX + this.rng() * Math.max(0, maxX - minX);
  }

  private range(min: number, max: number): number {
    return min + this.rng() * (max - min);
  }
}
