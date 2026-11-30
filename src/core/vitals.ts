/**
 * Personality parameters and the mood/energy meters (docs/ROADMAP.md
 * block 2, docs/SPEC.md §4). Personality is four numbers in [0, 1] that
 * scale the decision maker's weights, chances and durations; mood and
 * energy are 0..100 meters that drift with activity and interaction
 * and feed back into decisions (a tired pet sleeps, a glum pet seeks
 * the user out, a delighted pet runs and performs more).
 *
 * The preset/parameter mapping is calibrated so the `calm` baseline
 * reproduces the pre-personality behavior exactly: every scale factor
 * in the decision maker evaluates to 1 at the baseline parameters and
 * at the neutral meter readings (mood 70, energy 90).
 */

import type { PetState } from './index';

/** The four personality parameters, each in [0, 1]. */
export interface PersonalityParams {
  /** Walk/run weights and how short idles are. */
  activity: number;
  /** Exploration: platform trips, price curiosity, favorite visits. */
  curiosity: number;
  /** Sleep probability and sleep length. */
  sleepiness: number;
  /** Willingness to climb tall platforms and accept big drops. */
  bravery: number;
}

/** Named personality presets accepted by the host config. */
export type PersonalityPreset = 'lively' | 'calm' | 'curious' | 'lazy';

/** Host-facing personality input: a preset name or per-parameter overrides. */
export type PersonalityInput = PersonalityPreset | Partial<PersonalityParams>;

/** The neutral baseline: reproduces the pre-personality behavior. */
export const CALM_PERSONALITY: PersonalityParams = {
  activity: 0.5,
  curiosity: 0.5,
  sleepiness: 0.5,
  bravery: 0.5,
};

export const PERSONALITY_PRESETS: Record<PersonalityPreset, PersonalityParams> = {
  calm: { ...CALM_PERSONALITY },
  lively: { activity: 0.9, curiosity: 0.7, sleepiness: 0.25, bravery: 0.7 },
  curious: { activity: 0.6, curiosity: 1, sleepiness: 0.4, bravery: 0.8 },
  lazy: { activity: 0.2, curiosity: 0.3, sleepiness: 0.9, bravery: 0.3 },
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

/**
 * Resolve host input into full parameters: a preset name selects that
 * preset; an object overrides individual parameters over the `calm`
 * baseline. Absent input (and unrecognized strings, per the SPEC §4
 * "unknown values are ignored" principle) yields the calm baseline.
 */
export function resolvePersonality(input?: PersonalityInput | null): PersonalityParams {
  if (typeof input === 'string') {
    const preset = PERSONALITY_PRESETS[input as PersonalityPreset];
    return preset ? { ...preset } : { ...CALM_PERSONALITY };
  }
  const resolved = { ...CALM_PERSONALITY };
  if (input && typeof input === 'object') {
    for (const key of ['activity', 'curiosity', 'sleepiness', 'bravery'] as const) {
      const value = input[key];
      if (typeof value === 'number') resolved[key] = clamp01(value);
    }
  }
  return resolved;
}

/**
 * Tallest rise (px, from the pet's current footing to a platform top)
 * the pet will attempt to climb, by bravery. The controller's absolute
 * climb cap still applies on top of this.
 */
export function maxClimbRisePx(params: PersonalityParams): number {
  return 120 + params.bravery * 660;
}

// -- Meters ---------------------------------------------------------------

/** Meter readings at spawn. */
export const ENERGY_START = 90;
export const MOOD_START = 70;
/** Below this, decisions bias hard toward sleep and walks shorten. */
export const LOW_ENERGY = 25;
/** Below this, the pet hugs the floor and seeks the user's cursor. */
export const LOW_MOOD = 30;
/** At or above this, the pet is exuberant: more running and reacting. */
export const HIGH_MOOD = 80;

/** Energy change per second while in each state (sleep restores). */
export const ENERGY_RATE_PER_SEC: Record<PetState, number> = {
  idle: -0.2,
  walk: -1.5,
  run: -3.5,
  sleep: 8,
  fall: -2.5,
  climb: -3,
  react: -0.5,
  dragged: -0.5,
  skill: -1,
};

/** Mood drift per second (slower while asleep). */
export const MOOD_DECAY_PER_SEC = -0.25;
export const MOOD_DECAY_SLEEP_PER_SEC = -0.1;

/** Mood boosts from positive interaction. */
export const MOOD_CLICK_BOOST = 6;
export const MOOD_DRAG_PLAY_BOOST = 5;
export const MOOD_SAY_BOOST = 5;
export const MOOD_SKILL_BOOST = 7;
export const MOOD_WATCH_BOOST = 6;
export const MOOD_CELEBRATE_BOOST = 5;
export const MOOD_MEDIA_WATCH_BOOST = 4;

/** Mood drops from rough handling. */
export const MOOD_HARD_THROW_DROP = 8;
export const MOOD_FAR_FALL_DROP = 5;
/** Release speed (px/s) above which a throw counts as "hard". */
export const HARD_THROW_SPEED_PX_PER_SEC = 900;
/** Fall distance (px) beyond which a landing sours the mood. */
export const FAR_FALL_PX = 300;

/** A point-in-time reading of the meters, as fed to the decision maker. */
export interface VitalsSnapshot {
  mood: number;
  energy: number;
}

/** The neutral snapshot: no decision modifiers apply. */
export const NEUTRAL_VITALS: VitalsSnapshot = { mood: MOOD_START, energy: ENERGY_START };

function clampMeter(value: number): number {
  return Math.min(100, Math.max(0, value));
}

/**
 * The mood/energy meters. Ticked by the controller once per frame with
 * the current state; interaction code nudges mood through
 * {@link Vitals.boostMood} / {@link Vitals.dropMood}. All rates live in
 * the constants above.
 */
export class Vitals {
  mood = MOOD_START;
  energy = ENERGY_START;

  /** Advance both meters by one frame spent in `state`. */
  tick(dtMs: number, state: PetState): void {
    const dtSec = dtMs / 1000;
    this.energy = clampMeter(this.energy + ENERGY_RATE_PER_SEC[state] * dtSec);
    const decay = state === 'sleep' ? MOOD_DECAY_SLEEP_PER_SEC : MOOD_DECAY_PER_SEC;
    this.mood = clampMeter(this.mood + decay * dtSec);
  }

  boostMood(amount: number): void {
    this.mood = clampMeter(this.mood + amount);
  }

  dropMood(amount: number): void {
    this.mood = clampMeter(this.mood - amount);
  }

  get snapshot(): VitalsSnapshot {
    return { mood: this.mood, energy: this.energy };
  }
}
