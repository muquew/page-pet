/**
 * Multi-pet social coordinator (docs/ROADMAP.md block 4).
 *
 * When several pets share a page, each pet still runs its own
 * controller, vitals and decision maker; this coordinator is the thin
 * layer that lets them notice each other. Pet runtimes register a
 * {@link SocialPetHandle} per pet (live position/state reads plus a
 * few behavior verbs implemented by the controller) and the
 * coordinator:
 *
 * - is consulted at each pet's decision points ({@link claimBeat}):
 *   a pet may decide to chase a nearby companion, or to lie down next
 *   to one that is already sleeping (co-sleep);
 * - tracks active chases frame by frame ({@link update}): when the
 *   chaser catches up, the target may flee once — extending the chase —
 *   and otherwise both pets react;
 * - applies soft separation every frame so two pets never stack
 *   exactly on the same spot;
 * - makes nearby pets face and react when one of them casts a skill
 *   ({@link onSkillCast}).
 *
 * Interactions never interrupt a pet that is dragged, falling,
 * climbing, clinging or mid-cast: the handles' verbs refuse in those
 * states and the coordinator checks state before asking. All
 * probabilities run through an injectable RNG, so behavior is
 * deterministic under test.
 */

import type { PetState } from './index';

/** One pet as the coordinator sees it: live reads + behavior verbs. */
export interface SocialPetHandle {
  /** Pet pack id (e.g. `default-cat`). */
  readonly petId: string;
  /** Index within the session's pet list. */
  readonly index: number;
  /** Live anchor position, viewport px. */
  readonly x: number;
  readonly y: number;
  /** Live state-machine state. */
  readonly state: PetState;
  /** Whether the pet is standing on a surface or the floor. */
  readonly grounded: boolean;
  /** Frame width in viewport px (spacing math). */
  readonly width: number;
  /** Turn to face anchor x. */
  faceToward(x: number): void;
  /** Play a brief react in place; false when refused. */
  react(): boolean;
  /** Walk/run to anchor x and react on arrival; false when refused. */
  chasePoint(x: number, run: boolean): boolean;
  /** Run away to anchor x; false when refused. */
  fleePoint(x: number): boolean;
  /** Lie down at (or walk to and lie down at) anchor x; false when refused. */
  sleepBesidePoint(x: number): boolean;
  /** Gentle positional push for separation; positional only. */
  nudgeX(dx: number): void;
}

export interface SocialCoordinatorOptions {
  /** Random source; injectable for tests. Defaults to Math.random. */
  rng?: () => number;
  /** Chance per decision point to start a chase. Default 0.18. */
  chaseChance?: number;
  /** Chance a caught target flees (once per chase). Default 0.45. */
  fleeChance?: number;
  /** Chance per decision point to co-sleep by a sleeper. Default 0.35. */
  cosleepChance?: number;
}

/** Vertical distance within which two pets count as "on the same level". */
const SAME_LEVEL_DY_PX = 48;
/** Horizontal distance at which a chase counts as caught up. */
const ARRIVE_DIST_PX = 76;
/** Farthest horizontal distance a chase will be started over. */
const CHASE_MAX_DX_PX = 900;
/** How far a fleeing pet runs, px. */
const FLEE_DIST_PX = 260;
/** A sleeping partner within this range invites a co-sleep. */
const COSLEEP_RANGE_PX = 320;
/** Skill-cast audience radius, px (anchor distance). */
const AUDIENCE_RANGE_PX = 400;
/** Resting distance kept between two pets, as a factor of mean width. */
const SEPARATION_GAP_FACTOR = 0.8;
/** Fraction of the overlap corrected per frame (per pet, each side). */
const SEPARATION_RATE = 0.25;
/** Co-sleep spot offset from the sleeper, as a factor of mean width. */
const COSLEEP_OFFSET_FACTOR = 0.95;

/** States in which a pet may start or receive a social interaction. */
const FREE_STATES: ReadonlySet<PetState> = new Set(['idle', 'walk', 'run', 'react']);

interface ActiveChase {
  target: number;
  fled: boolean;
}

export class SocialCoordinator {
  private readonly handles: SocialPetHandle[] = [];
  private readonly rng: () => number;
  private readonly chaseChance: number;
  private readonly fleeChance: number;
  private readonly cosleepChance: number;
  /** Active chases, keyed by chaser index. */
  private readonly chases = new Map<number, ActiveChase>();

  constructor(options: SocialCoordinatorOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.chaseChance = options.chaseChance ?? 0.18;
    this.fleeChance = options.fleeChance ?? 0.45;
    this.cosleepChance = options.cosleepChance ?? 0.35;
  }

  /** Register one pet's handle (call once per pet, in index order). */
  register(handle: SocialPetHandle): void {
    this.handles[handle.index] = handle;
  }

  /** Number of registered pets. */
  get petCount(): number {
    return this.handles.filter(Boolean).length;
  }

  /** Whether a chase is currently active for `chaserIndex` (tests). */
  isChasing(chaserIndex: number): boolean {
    return this.chases.has(chaserIndex);
  }

  private isFree(pet: SocialPetHandle): boolean {
    return pet.grounded && FREE_STATES.has(pet.state);
  }

  /**
   * Decision-point hook for one pet: maybe claim this beat for a
   * social interaction. Returns true when the pet was given a social
   * behavior (the caller then skips its normal decision for the beat).
   * With fewer than two pets this always returns false.
   */
  claimBeat(index: number): boolean {
    const me = this.handles[index];
    if (!me || this.petCount < 2 || !this.isFree(me)) return false;
    if (this.chases.has(index)) return false;

    // Co-sleep: a companion is already asleep nearby — lie down by it.
    for (const other of this.handles) {
      if (!other || other.index === index) continue;
      if (other.state !== 'sleep' || !other.grounded) continue;
      if (Math.abs(other.y - me.y) > SAME_LEVEL_DY_PX) continue;
      if (Math.abs(other.x - me.x) > COSLEEP_RANGE_PX) continue;
      if (this.rng() >= this.cosleepChance) continue;
      const side = me.x <= other.x ? -1 : 1;
      const spot = other.x + side * ((me.width + other.width) / 2) * COSLEEP_OFFSET_FACTOR;
      if (me.sleepBesidePoint(spot)) return true;
    }

    // Chase: the nearest free companion on the same level.
    let target: SocialPetHandle | null = null;
    let targetDx = Infinity;
    for (const other of this.handles) {
      if (!other || other.index === index) continue;
      if (!this.isFree(other)) continue;
      if (Math.abs(other.y - me.y) > SAME_LEVEL_DY_PX) continue;
      const dx = Math.abs(other.x - me.x);
      if (dx <= ARRIVE_DIST_PX || dx > CHASE_MAX_DX_PX) continue;
      if (dx < targetDx) {
        target = other;
        targetDx = dx;
      }
    }
    if (!target) return false;
    if (this.rng() >= this.chaseChance) return false;
    const run = this.rng() < 0.5;
    if (!me.chasePoint(target.x, run)) return false;
    this.chases.set(index, { target: target.index, fled: false });
    return true;
  }

  /**
   * A pet cast a skill: companions within {@link AUDIENCE_RANGE_PX}
   * turn to face the caster and react. Sleeping, held, airborne,
   * climbing and mid-cast pets are left alone.
   */
  onSkillCast(casterIndex: number): void {
    const caster = this.handles[casterIndex];
    if (!caster) return;
    for (const other of this.handles) {
      if (!other || other.index === casterIndex) continue;
      if (!other.grounded) continue;
      if (!FREE_STATES.has(other.state)) continue;
      const dist = Math.hypot(other.x - caster.x, other.y - caster.y);
      if (dist > AUDIENCE_RANGE_PX) continue;
      other.faceToward(caster.x);
      other.react();
    }
  }

  /**
   * Per-frame upkeep: advance active chases (arrival → flee once or
   * mutual react) and apply soft separation between overlapping pets.
   */
  update(_dtMs: number): void {
    void _dtMs;
    this.updateChases();
    this.updateSeparation();
  }

  private updateChases(): void {
    for (const [chaserIndex, chase] of [...this.chases]) {
      const chaser = this.handles[chaserIndex];
      const target = this.handles[chase.target];
      if (!chaser || !target) {
        this.chases.delete(chaserIndex);
        continue;
      }
      // Either pet got grabbed, thrown or started casting: chase off.
      const busy = (p: SocialPetHandle): boolean =>
        p.state === 'dragged' || p.state === 'fall' || p.state === 'climb' || p.state === 'skill';
      if (busy(chaser) || busy(target)) {
        this.chases.delete(chaserIndex);
        continue;
      }
      const dx = Math.abs(chaser.x - target.x);
      const dy = Math.abs(chaser.y - target.y);
      if (dx <= ARRIVE_DIST_PX && dy <= SAME_LEVEL_DY_PX) {
        // Caught up. The target may flee — once — extending the chase.
        if (!chase.fled && this.isFree(target) && this.rng() < this.fleeChance) {
          const dir = target.x >= chaser.x ? 1 : -1;
          const dest = target.x + dir * FLEE_DIST_PX;
          if (target.fleePoint(dest)) {
            chase.fled = true;
            chaser.chasePoint(dest, true);
            continue;
          }
        }
        // No (more) fleeing: the target reacts; the chaser's own
        // arrival reaction comes from its chase goal.
        if (this.isFree(target)) target.react();
        this.chases.delete(chaserIndex);
        continue;
      }
      // The chaser stopped moving toward the target without arriving
      // (blocked, distracted, went to sleep): the chase fizzles out.
      if (chaser.state !== 'walk' && chaser.state !== 'run') {
        this.chases.delete(chaserIndex);
      }
    }
  }

  private updateSeparation(): void {
    for (let i = 0; i < this.handles.length; i++) {
      const a = this.handles[i];
      if (!a) continue;
      for (let j = i + 1; j < this.handles.length; j++) {
        const b = this.handles[j];
        if (!b) continue;
        if (!a.grounded || !b.grounded) continue;
        if (a.state === 'dragged' || b.state === 'dragged') continue;
        if (Math.abs(a.y - b.y) > SAME_LEVEL_DY_PX) continue;
        const minGap = ((a.width + b.width) / 2) * SEPARATION_GAP_FACTOR;
        const dx = b.x - a.x;
        const overlap = minGap - Math.abs(dx);
        if (overlap <= 0) continue;
        const dir = dx > 0 ? 1 : dx < 0 ? -1 : a.index < b.index ? 1 : -1;
        const push = overlap * SEPARATION_RATE;
        a.nudgeX(-dir * push);
        b.nudgeX(dir * push);
      }
    }
  }
}
