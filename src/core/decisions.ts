/**
 * Decision maker: picks the pet's next behavior with weighted randomness
 * (docs/DESIGN.md §6). Consulted whenever a behavior completes — a timed
 * state expires, a walk arrives, a fall lands. It only ever chooses from
 * the self-driven states (idle/walk/run/sleep/react); interaction states
 * (dragged, fall) and skills are entered through other paths.
 *
 * Personality parameters, the mood/energy meters and element memory
 * scale the weights and chances (see vitals.ts / memory.ts); every
 * scale factor is calibrated to 1 at the calm baseline with neutral
 * meters, so an unconfigured pet behaves exactly as before.
 */

import type { PetState } from './index';
import type { PersonalityParams, VitalsSnapshot } from './vitals';
import {
  CALM_PERSONALITY,
  HIGH_MOOD,
  LOW_ENERGY,
  LOW_MOOD,
  NEUTRAL_VITALS,
  maxClimbRisePx,
} from './vitals';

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
  /**
   * When set, the walk heads to the floor point below this platform and
   * then climbs it (P1 page sensing). `targetX` is the floor-side
   * approach point; the controller orchestrates the climb on arrival.
   */
  platformId?: number;
}

/** A climbable platform the decision maker may send the pet to. */
export interface PlatformOption {
  /** Surface element id (from the geometry table). */
  id: number;
  /** Floor-side approach x: where the pet stands before climbing. */
  baseX: number;
  /**
   * Height of the platform top above the pet's current footing, px.
   * When set, the bravery parameter gates the pick: rises beyond
   * {@link maxClimbRisePx} are never chosen. Undefined = ungated.
   */
  risePx?: number;
  /** Memory descriptor key for this platform's element, if known. */
  memoryKey?: string | null;
}

export interface DecisionMakerOptions {
  /** Random source in [0, 1). Injectable so tests can seed it. */
  rng?: () => number;
  /** Called exactly once each time a sleep behavior is chosen. */
  onSleep?: () => void;
  /** Roaming range used to pick walk/run targets. */
  bounds?: () => { minX: number; maxX: number };
  /** Climbable platforms currently available (P1 sensing), if any. */
  platforms?: () => PlatformOption[];
  /** Whether the pet is currently standing on the viewport floor. */
  onFloor?: () => boolean;
  /** Resolved personality parameters; defaults to the calm baseline. */
  personality?: PersonalityParams;
  /** Live mood/energy readings; defaults to neutral (no modifiers). */
  vitals?: () => VitalsSnapshot;
  /** Extra decision weight for a platform the pet remembers (≥ 0). */
  memoryBonus?: (option: PlatformOption) => number;
  /**
   * The pet's favorite platform among the given (bravery-filtered)
   * options, or null. Consulted before the generic platform roll.
   */
  favoritePlatform?: (options: PlatformOption[]) => PlatformOption | null;
  /** The pet's current anchor x; used to shorten walks when tired. */
  currentX?: () => number;
  /**
   * Reduced-motion calm mode (docs/SPEC.md §4, `respectReducedMotion`):
   * while this returns true the maker only ever chooses stationary
   * behaviors — long quiet idles and the occasional nap — so the pet
   * stays at its anchor instead of roaming. Read live on every call,
   * so an OS preference change takes effect at the next decision.
   */
  calm?: () => boolean;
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
/** Chance of heading to a climbable platform per decision while on the floor. */
const PLATFORM_CHANCE = 0.25;
/** Base chance of falling asleep per decision while idling. */
const SLEEP_BASE_CHANCE = 0.04;
/** Sleep chance once the pet has idled through several decisions. */
const SLEEP_STREAK_CHANCE = 0.35;
/** Consecutive idle decisions that count as a "long idle streak". */
const IDLE_STREAK_FOR_SLEEP = 3;
/** Sleep chance floor per decision once energy runs low. */
const LOW_ENERGY_SLEEP_CHANCE = 0.55;
/** Chance per floor decision to head straight back to the favorite platform. */
const FAVORITE_RETURN_CHANCE = 0.15;
/** Exploration multiplier while mood is low: the pet hugs the floor. */
const LOW_MOOD_EXPLORATION_FACTOR = 0.4;
/** Fraction of the roaming span a tired pet's walks are confined to. */
const TIRED_WALK_SPAN_FACTOR = 0.35;

interface WeightedChoice {
  state: PetState;
  weight: number;
}

export class DecisionMaker {
  private readonly rng: () => number;
  private readonly onSleep?: () => void;
  private readonly bounds: () => { minX: number; maxX: number };
  private readonly platformsFn?: () => PlatformOption[];
  private readonly onFloorFn?: () => boolean;
  private readonly personality: PersonalityParams;
  private readonly vitalsFn?: () => VitalsSnapshot;
  private readonly memoryBonusFn?: (option: PlatformOption) => number;
  private readonly favoritePlatformFn?: (options: PlatformOption[]) => PlatformOption | null;
  private readonly currentXFn?: () => number;
  private readonly calmFn?: () => boolean;
  /** Consecutive decisions spent idling; long streaks invite sleep. */
  private idleStreak = 0;
  /** Vitals as read by the in-flight decide() call (reused by helpers). */
  private lastVitals: VitalsSnapshot = NEUTRAL_VITALS;

  constructor(options: DecisionMakerOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.onSleep = options.onSleep;
    this.bounds = options.bounds ?? (() => ({ minX: 0, maxX: 0 }));
    this.platformsFn = options.platforms;
    this.onFloorFn = options.onFloor;
    this.personality = options.personality ?? { ...CALM_PERSONALITY };
    this.vitalsFn = options.vitals;
    this.memoryBonusFn = options.memoryBonus;
    this.favoritePlatformFn = options.favoritePlatform;
    this.currentXFn = options.currentX;
    this.calmFn = options.calm;
  }

  /** Choose the next behavior, given the state that just completed. */
  decide(from: PetState): Decision {
    if (from === 'sleep') {
      // Waking up: reset the streak and stand idle for a short while.
      this.idleStreak = 0;
      return { state: 'idle', durationMs: this.range(IDLE_MIN_MS, 4000) };
    }
    if (this.calmFn?.()) {
      // Calm mode (reduced motion): never any locomotion — long quiet
      // idles, and after a long idle streak the occasional nap.
      this.idleStreak = from === 'idle' ? this.idleStreak + 1 : 0;
      if (this.idleStreak >= IDLE_STREAK_FOR_SLEEP && this.rng() < 0.5) {
        return this.sleepDecision();
      }
      return { state: 'idle', durationMs: this.range(IDLE_MAX_MS, IDLE_MAX_MS * 2) };
    }
    if (from !== 'idle' && from !== 'walk' && from !== 'run') {
      // react/fall/dragged/climb/skill always settle back into idle first.
      return { state: 'idle', durationMs: this.range(IDLE_MIN_MS, 5000) };
    }

    this.idleStreak = from === 'idle' ? this.idleStreak + 1 : 0;
    const params = this.personality;
    const vitals = this.vitalsFn?.() ?? NEUTRAL_VITALS;
    this.lastVitals = vitals;

    // An empty tank forces sleep at the next decision point.
    if (vitals.energy <= 0) return this.sleepDecision();

    // Sleepiness scales both sleep chances (factor 1 at the baseline);
    // low energy overrides them with a strong floor.
    const sleepFactor = 0.3 + params.sleepiness * 1.4;
    let sleepChance =
      (this.idleStreak >= IDLE_STREAK_FOR_SLEEP ? SLEEP_STREAK_CHANCE : SLEEP_BASE_CHANCE) *
      sleepFactor;
    if (vitals.energy < LOW_ENERGY) sleepChance = Math.max(sleepChance, LOW_ENERGY_SLEEP_CHANCE);
    if (this.rng() < sleepChance) return this.sleepDecision();

    // A delighted pet performs more often.
    const reactChance = vitals.mood >= HIGH_MOOD ? REACT_CHANCE * 2 : REACT_CHANCE;
    if (this.rng() < reactChance) return { state: 'react', durationMs: REACT_DURATION_MS };

    // Occasionally head for a climbable platform (P1): walk to the
    // floor point below it; the controller climbs on arrival. Bravery
    // filters out rises the pet would not attempt; curiosity scales
    // how often it explores at all (and low mood suppresses it).
    if (this.onFloorFn?.() && this.platformsFn) {
      const platforms = this.bravePlatforms(this.platformsFn());
      if (platforms.length > 0) {
        // Memory: now and then, go straight back to the favorite spot.
        if (this.favoritePlatformFn) {
          const favorite = this.favoritePlatformFn(platforms);
          if (favorite && this.rng() < FAVORITE_RETURN_CHANCE) {
            return { state: 'walk', targetX: favorite.baseX, platformId: favorite.id };
          }
        }
        let platformChance = PLATFORM_CHANCE * (0.3 + params.curiosity * 1.4);
        if (vitals.mood < LOW_MOOD) platformChance *= LOW_MOOD_EXPLORATION_FACTOR;
        if (this.rng() < platformChance) {
          const picked = this.pickPlatform(platforms);
          return { state: 'walk', targetX: picked.baseX, platformId: picked.id };
        }
      }
    }

    // Activity scales locomotion weights (factor 1 at the baseline);
    // low energy halves them, high mood makes running likelier.
    const walkScale = 0.4 + params.activity * 1.2;
    const runScale = (0.2 + params.activity * 1.6) * (vitals.mood >= HIGH_MOOD ? 1.5 : 1);
    const energyScale = vitals.energy < LOW_ENERGY ? 0.5 : 1;
    const choices: WeightedChoice[] =
      from === 'idle'
        ? [
            { state: 'walk', weight: 45 * walkScale * energyScale },
            { state: 'idle', weight: 30 },
            { state: 'run', weight: 12 * runScale * energyScale },
          ]
        : [
            { state: 'idle', weight: 55 },
            { state: 'walk', weight: 25 * walkScale * energyScale },
            { state: 'run', weight: 8 * runScale * energyScale },
          ];
    const picked = this.pick(choices);
    if (picked === 'walk' || picked === 'run') {
      return { state: picked, targetX: this.pickTargetX() };
    }
    // Livelier pets idle for less time (scale 1 at the baseline).
    const idleScale = 1.25 - params.activity * 0.5;
    return { state: 'idle', durationMs: this.range(IDLE_MIN_MS, IDLE_MAX_MS) * idleScale };
  }

  private sleepDecision(): Decision {
    this.idleStreak = 0;
    this.onSleep?.();
    // Sleepier pets sleep longer (scale 1 at the baseline).
    const scale = 0.7 + this.personality.sleepiness * 0.6;
    return { state: 'sleep', durationMs: this.range(SLEEP_MIN_MS, SLEEP_MAX_MS) * scale };
  }

  /** Drop platform options whose rise exceeds what bravery allows. */
  private bravePlatforms(platforms: PlatformOption[]): PlatformOption[] {
    const maxRise = maxClimbRisePx(this.personality);
    return platforms.filter((p) => p.risePx === undefined || p.risePx <= maxRise);
  }

  /**
   * Weighted platform pick: every option weighs 1 plus its memory
   * bonus, so familiar elements attract the pet without starving the
   * others. With no bonuses this is the uniform pick it replaces.
   */
  private pickPlatform(platforms: PlatformOption[]): PlatformOption {
    const weights = platforms.map((p) => 1 + (this.memoryBonusFn?.(p) ?? 0));
    const total = weights.reduce((sum, w) => sum + w, 0);
    let roll = this.rng() * total;
    for (let i = 0; i < platforms.length; i++) {
      roll -= weights[i];
      if (roll < 0) return platforms[i];
    }
    return platforms[platforms.length - 1];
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
    // A tired pet keeps its walks short, around where it already is.
    if (this.lastVitals.energy < LOW_ENERGY && this.currentXFn) {
      const span = Math.max(0, maxX - minX);
      const cx = this.currentXFn();
      const lo = Math.max(minX, cx - span * TIRED_WALK_SPAN_FACTOR);
      const hi = Math.min(maxX, cx + span * TIRED_WALK_SPAN_FACTOR);
      return lo + this.rng() * Math.max(0, hi - lo);
    }
    return minX + this.rng() * Math.max(0, maxX - minX);
  }

  private range(min: number, max: number): number {
    return min + this.rng() * (max - min);
  }
}
