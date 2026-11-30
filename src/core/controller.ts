/**
 * Pet controller: the behavior brain. Owns the state machine, the motion
 * body and the decision maker, and advances them one tick at a time
 * (docs/DESIGN.md §6). It knows nothing about the DOM or rendering — the
 * entry point feeds it pointer gestures and reads back state/body to
 * draw — which keeps the whole behavior layer unit-testable.
 *
 * Grounding comes from a {@link SurfaceWorld}: with P1 page sensing the
 * world resolves element top edges as platforms; without one, a
 * floor-only world reproduces the P0 behavior (viewport bottom only).
 * The pet stands on a surface, follows it as it moves, walks off its
 * edge and falls, and climbs climbable elements to reach their top.
 */

import type { ResolvedSurface, SurfaceWorld } from '../sensing/index';
import type { Decision } from './decisions';
import { DecisionMaker } from './decisions';
import type { PointerPoint } from './interaction';
import { Body, RUN_SPEED_PX_PER_SEC, WALK_SPEED_PX_PER_SEC } from './motion';
import type { ScrollSample } from './scroll-physics';
import { ScrollTracker } from './scroll-physics';
import type { PetState } from './index';
import { StateMachine } from './index';
import type { PersonalityInput, PersonalityParams } from './vitals';
import {
  FAR_FALL_PX,
  HARD_THROW_SPEED_PX_PER_SEC,
  LOW_MOOD,
  MOOD_CELEBRATE_BOOST,
  MOOD_CLICK_BOOST,
  MOOD_DRAG_PLAY_BOOST,
  MOOD_FAR_FALL_DROP,
  MOOD_HARD_THROW_DROP,
  MOOD_MEDIA_WATCH_BOOST,
  MOOD_WATCH_BOOST,
  Vitals,
  maxClimbRisePx,
  resolvePersonality,
} from './vitals';

/** Live geometry of the pet's world, re-read whenever it may change. */
export interface WorldBounds {
  /** Roaming range for the anchor point. */
  minX: number;
  maxX: number;
  /** Y of the ground plane (viewport bottom). */
  groundY: number;
  /** Highest the anchor may be dragged (keeps the pet on screen). */
  minY: number;
}

export interface PetControllerOptions {
  bounds: () => WorldBounds;
  /** Starting anchor position. */
  start: PointerPoint;
  /** Initial facing; sprites face right, so -1 shows the flipped side. */
  facing?: 1 | -1;
  /** Random source for the decision maker; injectable for tests. */
  rng?: () => number;
  /** Fired once when a sleep behavior starts (decision or `do`). */
  onSleep?: () => void;
  /** Fired when the pet is clicked (quick, near-stationary press). */
  onClick?: () => void;
  /**
   * Consulted at every decision point before the decision maker runs.
   * Return true to take over this beat entirely (e.g. the skill layer
   * casts a skill); the decision maker is then skipped for this beat.
   */
  onDecision?: () => boolean;
  /**
   * Surface world from page sensing (P1). Defaults to a floor-only
   * world: the pet then lives on the viewport bottom, as in P0.
   */
  world?: SurfaceWorld;
  /** Pet frame size in viewport px (scaled); gates steps and climbs. */
  size?: { width: number; height: number };
  /**
   * Live page scroll offsets. When provided, a {@link ScrollTracker}
   * feeds the scroll physics (slide, tilt, edge cling). Without it the
   * pet is scroll-oblivious, as in P0/P1.
   */
  scrollSource?: () => ScrollSample;
  /**
   * Occasionally consulted at decision points (small probability):
   * return a page element the pet should go watch — used for price
   * curiosity (semantic sensing). Null means "nothing interesting".
   */
  onPriceCuriosity?: () => WatchTarget | null;
  /** Personality input (preset name or parameter overrides). */
  personality?: PersonalityInput;
  /** Element-memory hooks: descriptor keys, bonuses, the favorite. */
  memory?: MemoryHooks;
  /** Last known pointer position in viewport px (low-mood seeking). */
  lastPointer?: () => PointerPoint | null;
  /**
   * The pet's favorite element as a watch target when it is currently
   * on screen (memory). Consulted at decision points; null when the
   * favorite is not around.
   */
  favoriteSpot?: () => WatchTarget | null;
  /** Fired when the pet starts standing on a new element surface. */
  onStand?: (surfaceId: number) => void;
  /**
   * Reduced-motion calm mode (docs/SPEC.md §4, `respectReducedMotion`):
   * while this returns true the pet stays at its anchor — no autonomous
   * roaming, no autonomous skill casts, no click/video watching, no
   * price curiosity or cursor seeking. Direct host commands (`do`,
   * `do('skill:…')`) and pointer interaction (click, drag) still work.
   * Read live, so an OS preference change applies immediately.
   */
  calm?: () => boolean;
}

/**
 * Element-memory seam (see memory.ts): the runtime owns the memory and
 * the descriptor keys; the controller only asks questions.
 */
export interface MemoryHooks {
  /** Descriptor key for a surface's element (null when unknown). */
  keyForSurface?: (surfaceId: number) => string | null;
  /** Decision weight bonus for a memory key (≥ 0). */
  bonusFor?: (key: string) => number;
  /** The favorite element's key, if the pet remembers anything. */
  favoriteKey?: () => string | null;
}

/** A click target the pet should watch (docs/DESIGN.md §8). */
export interface WatchTarget {
  /** Viewport-space center x of the clicked element. */
  x: number;
  /** Geometry-table element id when the element has a surface, else null. */
  surfaceId: number | null;
  /**
   * The element is the pet's remembered favorite: worth an
   * extraordinary trip (down from another platform, then up this one).
   */
  favorite?: boolean;
}

/** Public snapshot of the pet's live state (the `getState()` API). */
export interface PetStateSnapshot {
  /** Current state-machine state name. */
  state: PetState;
  /** Mood meter, 0..100 (rounded). */
  mood: number;
  /** Energy meter, 0..100 (rounded). */
  energy: number;
  /** The resolved personality parameters in effect. */
  personality: PersonalityParams;
}

/** A media element the pet should settle down and watch (semantic sensing). */
export interface MediaWatchTarget {
  /** Anchor x the pet should stand at while watching. */
  spotX: number;
  /** Surface to stand on (a platform id), or null for a floor spot. */
  surfaceId: number | null;
  /** Viewport-space x of the watched thing; the pet faces it. */
  faceX: number;
  /** Watch length cap in ms; defaults to {@link MEDIA_WATCH_DEFAULT_MS}. */
  durationMs?: number;
}

/** States the host API (`do`) may force. */
const DOABLE_STATES: ReadonlySet<string> = new Set(['idle', 'walk', 'run', 'sleep', 'fall', 'react']);
/** Smoothing rate for drag following, per second (higher = tighter). */
const DRAG_FOLLOW_RATE = 18;
/** Fixed stay for `do('idle')` / `do('sleep')` before decisions resume. */
const DO_IDLE_MS = 3000;
const DO_SLEEP_MS = 8000;
/** Matches the state machine's react auto-return (600 ms). */
const REACT_MS = 600;
/** Vertical speed while climbing an element's side, px/s. */
const CLIMB_SPEED_PX_PER_SEC = 70;
/** Rises at or below this are stepped up silently instead of climbed. */
const STEP_UP_MAX_PX = 14;
/** Tallest rise the pet will climb; anything taller blocks the walk. */
const MAX_CLIMB_PX = 480;
/** Slack when comparing the pet's y with a surface top. */
const SUPPORT_EPS_PX = 2;
/** Chance per decision, while on a platform, to walk off and drop down. */
const PLATFORM_LEAVE_CHANCE = 0.25;

// -- Scroll physics (driven by the ScrollTracker) ----------------------
/** How much of the scroll velocity becomes slide velocity. */
const SCROLL_SLIP_GAIN = 0.45;
/** First-order chase rate of slide velocity toward its target, /s. */
const SCROLL_SLIDE_RESPONSE = 7;
/** Sideways slide acceleration per radian of tilt, px/s². */
const SCROLL_TOPPLE_ACCEL = 1400;
/** Spring rate pulling the vertical slip offset back to zero, /s. */
const SCROLL_SLIP_RETURN_RATE = 4.5;
/** Hard clamp on the vertical slip offset, px. */
const MAX_SLIP_PX = 150;
/** Slip offset beyond this multiple of the pet's height = grip lost. */
const SLIP_OFF_FACTOR = 1.05;
/** Tilt (radians) per px/s of horizontal slide velocity. */
const TILT_PER_SLIDE_PX = 0.0009;
/** Tilt (radians) per px/s of vertical slip velocity. */
const TILT_PER_SLIP_PX = 0.00055;
/** Hard clamp on the rendered tilt, radians (~20°). */
const MAX_TILT_RAD = 0.35;
/** Tilt spring stiffness, /s², and damping, /s. */
const TILT_SPRING_PER_SEC2 = 90;
const TILT_DAMPING_PER_SEC = 16;
/** Scroll velocity above which a rushing surface triggers a cling, px/s. */
const CLING_MIN_SCROLL_PX_PER_SEC = 700;
/** Surface top must be this fraction of the pet's height above the viewport. */
const CLING_TOP_FRACTION = 0.35;
/** Longest an edge cling lasts before the pet lets go, ms. */
const CLING_MAX_MS = 800;

// -- Semantic reactions --------------------------------------------------
/** Chance per decision to go look at a price element. */
const PRICE_CURIOSITY_CHANCE = 0.08;

// -- Personality / vitals / memory ---------------------------------------
/** Chance per decision, while mood is low, to seek the user's cursor. */
const CURSOR_SEEK_CHANCE = 0.3;
/** Chance per decision to revisit the remembered favorite element. */
const FAVORITE_VISIT_CHANCE = 0.1;
/** A held drag longer than this counts as play (mood boost on release). */
const DRAG_PLAY_MIN_MS = 300;
/** Exploration suppression factor while mood is low (mirrors decisions). */
const LOW_MOOD_FACTOR = 0.4;
/** Default cap on a media watch, ms. */
const MEDIA_WATCH_DEFAULT_MS = 30_000;
/** Chance per watch cycle to react instead of idly watching. */
const MEDIA_WATCH_REACT_CHANCE = 0.35;

// -- Social behavior (multi-pet coordinator) ------------------------------
/** How long a co-sleep (lying down next to a sleeping pet) lasts, ms. */
const CO_SLEEP_MS = 10_000;

/** Payload carried by goals that end in a media watch. */
interface MediaGoal {
  faceX: number;
  durationMs: number;
}

/** Multi-frame goal the controller is pursuing (platform trip / watch). */
type Goal =
  | { type: 'platform'; surfaceId: number; finalX?: number; thenReact: boolean; media?: MediaGoal }
  | { type: 'point'; thenReact: boolean; thenSleep?: boolean; media?: MediaGoal };

/** The P0 world: nothing but the viewport floor. */
function floorWorld(bounds: () => WorldBounds): SurfaceWorld {
  return {
    surfaceBelow: () => {
      const b = bounds();
      return {
        elementId: null,
        kind: 'floor',
        el: null,
        top: b.groundY,
        x1: b.minX,
        x2: b.maxX,
        bottom: b.groundY,
        climbable: false,
      };
    },
    surfaceForElement: () => null,
    surfacesInRect: () => [],
    platforms: () => [],
  };
}

export class PetController {
  readonly machine = new StateMachine();
  readonly body: Body;
  /** Mood/energy meters, ticked every frame (see vitals.ts). */
  readonly vitals = new Vitals();
  /** The resolved personality parameters in effect. */
  readonly personality: PersonalityParams;
  private readonly decider: DecisionMaker;
  private readonly boundsFn: () => WorldBounds;
  private readonly world: SurfaceWorld;
  private size: { width: number; height: number };
  private readonly onSleep?: () => void;
  private readonly onClick?: () => void;
  private readonly onDecision?: () => boolean;
  private readonly onPriceCuriosity?: () => WatchTarget | null;
  private readonly calmFn?: () => boolean;
  private readonly memory?: MemoryHooks;
  private readonly lastPointerFn?: () => PointerPoint | null;
  private readonly favoriteSpotFn?: () => WatchTarget | null;
  private readonly onStand?: (surfaceId: number) => void;
  /** Tallest rise this pet will climb, from its bravery (px). */
  private maxClimbRise: number;
  private readonly rng: () => number;
  /** Scroll tracker, when a scroll source was provided. */
  private readonly tracker: ScrollTracker | null;
  /** Action to render while in the skill state (e.g. `skill-sparkle`). */
  private skillActionName: string | null = null;

  // -- Scroll physics state ---------------------------------------------
  /** Horizontal slide velocity, px/s (scroll drag + lean topple). */
  private slideVelX = 0;
  /** Vertical slip velocity relative to the standing surface, px/s. */
  private slideVelY = 0;
  /** Vertical slip offset from the standing surface's top edge, px. */
  private slideOffsetY = 0;
  /** Current rendered tilt, radians, and its spring velocity. */
  private tiltRad = 0;
  private tiltVel = 0;
  /** Active edge cling: the surface being clung to and time left, ms. */
  private cling: { surfaceId: number; leftMs: number } | null = null;

  // -- Semantic reaction state -------------------------------------------
  /** Active media watch: what to face and how long is left, ms. */
  private mediaWatch: { faceX: number; leftMs: number } | null = null;

  /** Ms left in the current timed behavior; Infinity for walk/run/fall. */
  private behaviorLeftMs = Infinity;
  /** Walk/run destination anchor x. */
  private targetX: number;
  /** Where the pointer wants the anchor while dragged. */
  private dragTarget: PointerPoint | null = null;
  /** Pointer-minus-anchor offset captured at grab time (no jump on grab). */
  private grabOffset: PointerPoint = { x: 0, y: 0 };
  /** Element id of the surface the pet stands on; null = viewport floor. */
  private standingId: number | null = null;
  /** Element id currently being climbed, if any. */
  private climbId: number | null = null;
  /** Active multi-frame goal (platform trip or watch), if any. */
  private goal: Goal | null = null;
  /** How long the current drag has been held, ms (play detection). */
  private draggedMs = 0;
  /** Anchor y where the current fall started (far-fall mood drop). */
  private fallFromY = 0;
  /**
   * A favorite platform to climb once the pet lands on the floor —
   * the second leg of a cross-platform favorite trip (see watch()).
   */
  private pendingFavorite: { surfaceId: number; finalX: number } | null = null;

  constructor(options: PetControllerOptions) {
    this.boundsFn = options.bounds;
    this.world = options.world ?? floorWorld(options.bounds);
    this.size = options.size ?? { width: 96, height: 96 };
    this.onSleep = options.onSleep;
    this.onClick = options.onClick;
    this.onDecision = options.onDecision;
    this.onPriceCuriosity = options.onPriceCuriosity;
    this.calmFn = options.calm;
    this.memory = options.memory;
    this.lastPointerFn = options.lastPointer;
    this.favoriteSpotFn = options.favoriteSpot;
    this.onStand = options.onStand;
    this.personality = resolvePersonality(options.personality);
    this.maxClimbRise = maxClimbRisePx(this.personality);
    this.tracker = options.scrollSource ? new ScrollTracker(options.scrollSource) : null;
    this.rng = options.rng ?? Math.random;
    const { groundY } = options.bounds();
    this.body = new Body(options.start.x, options.start.y, groundY);
    if (options.facing) this.body.facing = options.facing;
    this.targetX = this.body.x;
    this.decider = new DecisionMaker({
      rng: this.rng,
      onSleep: options.onSleep,
      bounds: () => {
        // On a platform, roam its top edge; elsewhere, the viewport.
        if (this.standingId !== null) {
          const surface = this.world.surfaceForElement(this.standingId);
          if (surface) return this.surfaceRange(surface);
        }
        const b = this.boundsFn();
        return { minX: b.minX, maxX: b.maxX };
      },
      platforms: () =>
        this.world
          .platforms()
          .filter((s) => s.elementId !== null)
          .map((s) => ({
            id: s.elementId as number,
            baseX: this.approachX(s),
            risePx: Math.max(0, this.body.y - s.top),
            memoryKey: this.memory?.keyForSurface?.(s.elementId as number) ?? null,
          })),
      onFloor: () => this.standingId === null && this.body.grounded,
      personality: this.personality,
      vitals: () => this.vitals.snapshot,
      currentX: () => this.body.x,
      calm: options.calm,
      memoryBonus: (option) =>
        option.memoryKey ? (this.memory?.bonusFor?.(option.memoryKey) ?? 0) : 0,
      favoritePlatform: (options) => {
        const favorite = this.memory?.favoriteKey?.();
        if (!favorite) return null;
        return options.find((o) => o.memoryKey === favorite) ?? null;
      },
    });
    if (this.body.grounded) {
      // Start behaving right away.
      this.nextDecision();
    } else {
      // Airborne start: fall first; the landing path kicks off decisions.
      this.machine.set('fall');
      this.behaviorLeftMs = Infinity;
    }
  }

  get state(): PetState {
    return this.machine.state;
  }

  /** Live state snapshot for the public `getState()` API. */
  getState(): PetStateSnapshot {
    return {
      state: this.machine.state,
      mood: Math.round(this.vitals.mood),
      energy: Math.round(this.vitals.energy),
      personality: { ...this.personality },
    };
  }

  /** Nudge the mood meter up (host interactions: say(), skill casts). */
  boostMood(amount: number): void {
    this.vitals.boostMood(amount);
  }

  /**
   * Hot-swap the personality (config panel sliders): the resolved
   * parameters are mutated in place, so the decision maker — which
   * holds the same object — picks the new values up at its next
   * decision, and the bravery-derived climb cap is recomputed. No
   * restart, no state reset.
   */
  setPersonality(input: PersonalityInput): void {
    const resolved = resolvePersonality(input);
    this.personality.activity = resolved.activity;
    this.personality.curiosity = resolved.curiosity;
    this.personality.sleepiness = resolved.sleepiness;
    this.personality.bravery = resolved.bravery;
    this.maxClimbRise = maxClimbRisePx(this.personality);
  }

  /** Hot-resize the pet's frame (config panel scale slider). */
  setSize(width: number, height: number): void {
    this.size = { width, height };
  }

  /**
   * The action name the renderer should play: the state name, except
   * in the skill state, where it is the casting skill's action.
   */
  get actionName(): string {
    if (this.machine.state === 'skill' && this.skillActionName) return this.skillActionName;
    return this.machine.state;
  }

  /**
   * Enter the skill state playing `actionName` for `durationMs`
   * (docs/DESIGN.md §6: skill is a high-priority timed state). Refused
   * — returns false — while the pet is dragged, falling or climbing,
   * or otherwise airborne; the caller must treat that as "not cast"
   * (in particular, no cooldown may be burned for a refused cast).
   */
  castSkill(actionName: string, durationMs: number): boolean {
    const state = this.machine.state;
    if (state === 'dragged' || state === 'fall' || state === 'climb') return false;
    if (!this.body.grounded) return false;
    this.goal = null;
    this.climbId = null;
    this.skillActionName = actionName;
    this.machine.set('skill');
    this.behaviorLeftMs = durationMs;
    return true;
  }

  /** Element id of the surface the pet stands on (null = floor). */
  get standingSurfaceId(): number | null {
    return this.standingId;
  }

  /** Current scroll-physics tilt, radians (renderer rotation). */
  get tilt(): number {
    return this.tiltRad;
  }

  /** Horizontal slide velocity, px/s (exposed for tests/diagnostics). */
  get slideVelocityX(): number {
    return this.slideVelX;
  }

  /** Whether the pet is settled into a media watch. */
  get isMediaWatching(): boolean {
    return this.mediaWatch !== null;
  }

  /** Whether the pet is clinging to a surface edge at the viewport top. */
  get isClinging(): boolean {
    return this.cling !== null;
  }

  /** Advance behavior by one frame. */
  update(dtMs: number): void {
    this.machine.update(dtMs);
    // The mood/energy meters tick with whatever the pet is doing.
    this.vitals.tick(dtMs, this.machine.state);
    const dtSec = dtMs / 1000;
    const bounds = this.boundsFn();

    // Scroll physics inputs: sample first so this frame's slide, tilt
    // and cling decisions all see the same velocity.
    this.tracker?.update(dtMs);
    this.updateScrollPhysics(dtSec, bounds);

    // Media watch countdown (suspended while held, falling or climbing).
    if (this.mediaWatch && !this.cling) {
      const s = this.machine.state;
      if (s !== 'dragged' && s !== 'fall' && s !== 'climb') {
        this.mediaWatch.leftMs -= dtMs;
        if (this.mediaWatch.leftMs <= 0) this.endMediaWatch();
      }
    }

    if (this.cling) {
      this.updateCling(dtMs, bounds);
      return;
    }
    const state = this.machine.state;

    if (state === 'dragged') {
      this.updateDragged(dtSec, bounds);
      return;
    }
    if (state === 'fall') {
      this.updateFall(dtSec, bounds);
      return;
    }
    if (state === 'climb') {
      this.updateClimb(dtSec);
      return;
    }
    if (!this.body.grounded) {
      // A resting or locomotion state found itself airborne (e.g. a
      // click interrupted a fall): gravity wins.
      this.startFall();
      this.updateFall(dtSec, bounds);
      return;
    }

    // Grounded: track the supporting surface. It may move (scroll or
    // layout) — the pet rides it; it may vanish — the pet falls.
    if (this.standingId !== null) {
      const fresh = this.world.surfaceForElement(this.standingId);
      if (!fresh) {
        this.startFall();
        this.updateFall(dtSec, bounds);
        return;
      }
      // Edge cling: the surface is rushing up out of the viewport top
      // on a fast scroll — the pet grabs its edge instead of riding it
      // off-screen (see updateCling).
      if (
        this.tracker &&
        this.tracker.velocityY > CLING_MIN_SCROLL_PX_PER_SEC &&
        fresh.top < -(this.size.height * CLING_TOP_FRACTION)
      ) {
        this.startCling(fresh);
        return;
      }
      this.body.y = fresh.top + this.slideOffsetY;
      this.body.groundY = fresh.top;
      if (Math.abs(this.slideOffsetY) > this.size.height * SLIP_OFF_FACTOR) {
        // Slipped too far down the surface's face: grip lost.
        this.startFall();
        this.updateFall(dtSec, bounds);
        return;
      }
      if (
        (state === 'idle' || state === 'sleep' || state === 'react') &&
        (this.body.x < fresh.x1 - 1 || this.body.x > fresh.x2 + 1)
      ) {
        // The element moved or shrank out from under the pet.
        this.startFall();
        this.updateFall(dtSec, bounds);
        return;
      }
    } else {
      this.body.groundY = bounds.groundY;
      this.body.y = bounds.groundY;
    }

    if (state === 'walk' || state === 'run') {
      this.updateWalk(dtSec, state);
      return;
    }

    // Timed states: idle, sleep, react (and any other resting state).
    this.behaviorLeftMs -= dtMs;
    if (this.behaviorLeftMs <= 0) {
      if (this.mediaWatch && (state === 'idle' || state === 'react')) {
        this.mediaCycle();
      } else {
        this.nextDecision();
      }
    }
  }

  // -- Pointer gestures (fed by PetInteraction) -------------------------

  /** The pointer pressed on the pet: pick it up. */
  grab(point: PointerPoint): void {
    this.grabOffset = { x: point.x - this.body.x, y: point.y - this.body.y };
    this.dragTarget = { x: this.body.x, y: this.body.y };
    this.draggedMs = 0;
    this.body.vx = 0;
    this.body.vy = 0;
    this.body.grounded = false;
    this.standingId = null;
    this.climbId = null;
    this.cling = null;
    this.mediaWatch = null;
    this.slideOffsetY = 0;
    this.goal = null;
    this.pendingFavorite = null;
    this.machine.set('dragged');
  }

  /** The pointer moved while holding the pet. */
  dragTo(point: PointerPoint): void {
    if (this.machine.state !== 'dragged') return;
    this.dragTarget = { x: point.x - this.grabOffset.x, y: point.y - this.grabOffset.y };
  }

  /** The drag ended: throw the pet with the pointer's release velocity. */
  release(vx: number, vy: number): void {
    if (this.machine.state !== 'dragged') return;
    this.dragTarget = null;
    // Mood bookkeeping: a hard fling sours the pet; a good play
    // session (a real hold, gently released) delights it.
    const speed = Math.hypot(vx, vy);
    if (speed > HARD_THROW_SPEED_PX_PER_SEC) {
      this.vitals.dropMood(MOOD_HARD_THROW_DROP);
    } else if (this.draggedMs > DRAG_PLAY_MIN_MS) {
      this.vitals.boostMood(MOOD_DRAG_PLAY_BOOST);
    }
    this.draggedMs = 0;
    this.fallFromY = this.body.y;
    this.body.launch(vx, vy);
    this.machine.set('fall');
    this.behaviorLeftMs = Infinity;
  }

  /** A quick, near-stationary press on the pet: it reacts. */
  click(): void {
    this.dragTarget = null;
    this.goal = null;
    if (this.body.y >= this.body.groundY) {
      // A click never actually lifted the pet off its surface.
      this.body.y = this.body.groundY;
      this.body.grounded = true;
      this.setStanding(this.world.surfaceBelow(this.body.x, this.body.y).elementId);
    }
    this.vitals.boostMood(MOOD_CLICK_BOOST);
    this.onClick?.();
    this.machine.set('react');
    this.behaviorLeftMs = REACT_MS;
  }

  // -- Watch behavior (user clicked a page element) ----------------------

  /**
   * The user clicked a page element: face it and react. When the
   * element is a platform the pet can reach — the surface it already
   * stands on, or a climbable one while it is on the floor — the pet
   * walks there, climbs if needed, stands on it and reacts.
   */
  watch(target: WatchTarget): void {
    // Calm mode (reduced motion): the pet does not travel to watch.
    if (this.calmFn?.()) return;
    // Never interrupt a skill cast or an edge cling.
    if (this.machine.state === 'dragged' || this.machine.state === 'skill' || this.cling) return;
    this.pendingFavorite = null;
    if (target.x > this.body.x) this.body.facing = 1;
    else if (target.x < this.body.x) this.body.facing = -1;

    if (target.surfaceId !== null && target.surfaceId === this.standingId) {
      const surface = this.world.surfaceForElement(target.surfaceId);
      if (surface) {
        this.goal = { type: 'point', thenReact: true };
        this.targetX = this.clampToSurface(target.x, surface);
        this.machine.set('walk');
        this.behaviorLeftMs = Infinity;
        return;
      }
    }
    // A remembered favorite on another platform is worth an
    // extraordinary trip: walk off this platform, drop to the floor,
    // then climb the favorite (the landing resumes the chain).
    if (
      target.favorite &&
      target.surfaceId !== null &&
      this.standingId !== null &&
      target.surfaceId !== this.standingId &&
      this.body.grounded
    ) {
      const surface = this.world.surfaceForElement(target.surfaceId);
      const current = this.world.surfaceForElement(this.standingId);
      if (
        surface?.climbable &&
        current &&
        this.body.y - surface.top <= this.maxClimbRise
      ) {
        this.pendingFavorite = { surfaceId: target.surfaceId, finalX: target.x };
        const halfW = this.size.width / 2;
        const leftDist = this.body.x - current.x1;
        const rightDist = current.x2 - this.body.x;
        this.targetX =
          leftDist <= rightDist ? current.x1 - halfW - 24 : current.x2 + halfW + 24;
        this.goal = null;
        this.machine.set('walk');
        this.behaviorLeftMs = Infinity;
        return;
      }
    }
    if (target.surfaceId !== null && this.standingId === null && this.body.grounded) {
      const surface = this.world.surfaceForElement(target.surfaceId);
      if (surface?.climbable && this.body.y - surface.top <= this.maxClimbRise) {
        this.goal = {
          type: 'platform',
          surfaceId: target.surfaceId,
          finalX: target.x,
          thenReact: true,
        };
        this.targetX = this.approachX(surface);
        this.machine.set('walk');
        this.behaviorLeftMs = Infinity;
        return;
      }
    }
    // Unreachable: react where it stands.
    if (this.body.grounded) {
      this.goal = null;
      this.machine.set('react');
      this.behaviorLeftMs = REACT_MS;
    }
  }

  /**
   * A video started playing (semantic sensing): go to the viewing spot
   * — on the target surface when reachable, on the floor below, or, when
   * neither is reachable, right where the pet is — and watch: idle
   * facing the video with an occasional react, until {@link stopMediaWatch}
   * is called or the duration cap (default 30 s) runs out. Decisions are
   * suspended for the duration. Never interrupts a drag, a fall, a climb
   * or a skill cast.
   */
  watchMedia(target: MediaWatchTarget): void {
    // Calm mode (reduced motion): no travelling to a viewing spot.
    if (this.calmFn?.()) return;
    const state = this.machine.state;
    if (state === 'dragged' || state === 'fall' || state === 'climb' || state === 'skill') return;
    if (this.cling) return;
    const media: MediaGoal = {
      faceX: target.faceX,
      durationMs: target.durationMs ?? MEDIA_WATCH_DEFAULT_MS,
    };
    if (target.faceX > this.body.x) this.body.facing = 1;
    else if (target.faceX < this.body.x) this.body.facing = -1;

    if (target.surfaceId !== null && target.surfaceId === this.standingId) {
      const surface = this.world.surfaceForElement(target.surfaceId);
      if (surface) {
        const spot = this.clampToSurface(target.spotX, surface);
        if (Math.abs(spot - this.body.x) <= 2) {
          this.beginMediaWatch(media);
          return;
        }
        this.goal = { type: 'point', thenReact: false, media };
        this.targetX = spot;
        this.machine.set('walk');
        this.behaviorLeftMs = Infinity;
        return;
      }
    }
    if (target.surfaceId !== null && this.standingId === null && this.body.grounded) {
      const surface = this.world.surfaceForElement(target.surfaceId);
      if (surface?.climbable) {
        this.goal = {
          type: 'platform',
          surfaceId: target.surfaceId,
          finalX: target.spotX,
          thenReact: false,
          media,
        };
        this.targetX = this.approachX(surface);
        this.machine.set('walk');
        this.behaviorLeftMs = Infinity;
        return;
      }
    }
    if (target.surfaceId === null && this.standingId === null && this.body.grounded) {
      if (Math.abs(target.spotX - this.body.x) <= 2) {
        this.beginMediaWatch(media);
        return;
      }
      this.goal = { type: 'point', thenReact: false, media };
      this.targetX = target.spotX;
      this.machine.set('walk');
      this.behaviorLeftMs = Infinity;
      return;
    }
    // The spot is not reachable from here: watch from the current perch.
    this.goal = null;
    this.beginMediaWatch(media);
  }

  /** End a media watch early (the video paused or ended). */
  stopMediaWatch(): void {
    if (!this.mediaWatch && !this.goal?.media) return;
    this.endMediaWatch();
    const state = this.machine.state;
    if (state === 'idle' || state === 'react') this.nextDecision();
  }

  /**
   * Celebrate in place (semantic sensing: a form was submitted). A
   * brief react; refused while dragged, airborne, climbing, clinging
   * or mid-cast.
   */
  celebrate(): void {
    const state = this.machine.state;
    if (state === 'dragged' || state === 'fall' || state === 'climb' || state === 'skill') return;
    if (this.cling || !this.body.grounded) return;
    this.goal = null;
    this.mediaWatch = null;
    this.vitals.boostMood(MOOD_CELEBRATE_BOOST);
    this.machine.set('react');
    this.behaviorLeftMs = REACT_MS;
  }

  // -- Social behavior (driven by the multi-pet coordinator) ------------

  /** Face toward anchor x (no-op when already facing it). */
  faceToward(x: number): void {
    if (x > this.body.x) this.body.facing = 1;
    else if (x < this.body.x) this.body.facing = -1;
  }

  /**
   * Whether the pet may take part in a social interaction right now:
   * grounded, not held, not falling/climbing/clinging, not mid-cast
   * and not settled into a media watch.
   */
  private canSocialize(): boolean {
    const s = this.machine.state;
    return (
      this.body.grounded &&
      !this.cling &&
      !this.mediaWatch &&
      s !== 'dragged' &&
      s !== 'fall' &&
      s !== 'climb' &&
      s !== 'skill'
    );
  }

  /** Clamp a social target x to the current surface / roaming bounds. */
  private socialTargetX(x: number): number {
    if (this.standingId !== null) {
      const surface = this.world.surfaceForElement(this.standingId);
      if (surface) return this.clampToSurface(x, surface);
    }
    const b = this.boundsFn();
    return Math.min(Math.max(x, b.minX), b.maxX);
  }

  /**
   * Chase: walk (or run) to anchor x on the current surface/floor and
   * react on arrival. Returns false when the pet cannot comply now
   * (held, airborne, climbing, casting, watching media, or asleep).
   */
  chasePoint(x: number, run: boolean): boolean {
    if (!this.canSocialize() || this.machine.state === 'sleep') return false;
    this.pendingFavorite = null;
    this.goal = { type: 'point', thenReact: true };
    this.targetX = this.socialTargetX(x);
    this.machine.set(run ? 'run' : 'walk');
    this.behaviorLeftMs = Infinity;
    return true;
  }

  /**
   * Flee: run to anchor x (a point away from a pursuer) and resume
   * normal decisions on arrival — no triumphant react at the end.
   * Same refusal rules as {@link chasePoint}.
   */
  fleePoint(x: number): boolean {
    if (!this.canSocialize() || this.machine.state === 'sleep') return false;
    this.pendingFavorite = null;
    this.goal = { type: 'point', thenReact: false };
    this.targetX = this.socialTargetX(x);
    this.machine.set('run');
    this.behaviorLeftMs = Infinity;
    return true;
  }

  /**
   * Co-sleep: lie down at anchor x — immediately when already beside
   * the spot, otherwise walk there and sleep on arrival. Same refusal
   * rules as {@link chasePoint}.
   */
  sleepBesidePoint(x: number): boolean {
    if (!this.canSocialize() || this.machine.state === 'sleep') return false;
    this.pendingFavorite = null;
    if (Math.abs(x - this.body.x) <= this.size.width * 0.35) {
      this.goal = null;
      this.machine.set('sleep');
      this.onSleep?.();
      this.behaviorLeftMs = CO_SLEEP_MS;
      return true;
    }
    this.goal = { type: 'point', thenReact: false, thenSleep: true };
    this.targetX = this.socialTargetX(x);
    this.machine.set('walk');
    this.behaviorLeftMs = Infinity;
    return true;
  }

  /**
   * Soft separation: nudge the anchor sideways by `dx`, clamped to the
   * roaming bounds and — while standing on a surface — to that
   * surface's range, so two pets never stack exactly on one spot.
   * Positional only: never changes state, and refused while the pet is
   * airborne, held, climbing or clinging.
   */
  nudgeX(dx: number): void {
    const s = this.machine.state;
    if (!this.body.grounded || s === 'dragged' || s === 'fall' || s === 'climb' || this.cling) {
      return;
    }
    const bounds = this.boundsFn();
    let nx = Math.min(Math.max(this.body.x + dx, bounds.minX), bounds.maxX);
    if (this.standingId !== null) {
      const surface = this.world.surfaceForElement(this.standingId);
      if (surface) {
        const range = this.surfaceRange(surface);
        nx = Math.min(Math.max(nx, range.minX), range.maxX);
      }
    }
    this.body.x = nx;
  }

  // -- Host API ----------------------------------------------------------

  /**
   * Force a behavior by action name (the public `do`). Unknown names —
   * and any call while the user is holding the pet — are a silent no-op.
   */
  doAction(action: string): void {
    if (this.machine.state === 'dragged') return;
    if (this.cling) return;
    if (!DOABLE_STATES.has(action)) return;
    this.goal = null;
    this.mediaWatch = null;
    this.pendingFavorite = null;
    const state = action as PetState;
    switch (state) {
      case 'idle':
        this.machine.set('idle');
        this.behaviorLeftMs = DO_IDLE_MS;
        break;
      case 'walk':
      case 'run': {
        const { minX, maxX } = this.boundsFn();
        this.targetX = minX + this.rng() * Math.max(0, maxX - minX);
        this.machine.set(state);
        this.behaviorLeftMs = Infinity;
        break;
      }
      case 'sleep':
        this.machine.set('sleep');
        this.onSleep?.();
        this.behaviorLeftMs = DO_SLEEP_MS;
        break;
      case 'fall':
        this.startFall();
        break;
      case 'react':
        this.machine.set('react');
        this.behaviorLeftMs = REACT_MS;
        break;
      default:
        break;
    }
  }

  // -- Internals ----------------------------------------------------------

  private nextDecision(): void {
    // Calm mode (reduced motion): none of the self-driven excursions
    // below happen — no autonomous casts or social beats (onDecision),
    // no price curiosity, cursor seeking, favorite revisits or platform
    // hops. The (calm-aware) decision maker settles the pet into a
    // quiet idle or a nap at its anchor. A media watch cannot be active
    // here: watchMedia() declines to start one while calm.
    const calm = this.calmFn?.() ?? false;
    if (!calm) {
      // The skill layer may claim this beat (autonomous cast).
      if (this.onDecision?.()) return;

      // A media watch suspends normal decisions until it ends.
      if (this.mediaWatch) {
        this.mediaCycle();
        return;
      }
    }

    // Price curiosity (semantic sensing): occasionally go look at a
    // price element the runtime spotted, via the normal watch path.
    // The curiosity parameter scales the base chance (factor 1 at the
    // baseline); low mood suppresses it.
    const priceChance =
      PRICE_CURIOSITY_CHANCE *
      (0.3 + this.personality.curiosity * 1.4) *
      (this.vitals.mood < LOW_MOOD ? LOW_MOOD_FACTOR : 1);
    if (
      !calm &&
      this.onPriceCuriosity &&
      !this.mediaWatch &&
      this.body.grounded &&
      this.rng() < priceChance
    ) {
      const target = this.onPriceCuriosity();
      if (target) {
        this.watch(target);
        return;
      }
    }

    // Low mood: a glum pet seeks out the user's cursor, walks to it
    // and reacts there — its way of asking for attention.
    if (
      !calm &&
      this.vitals.mood < LOW_MOOD &&
      this.lastPointerFn &&
      this.standingId === null &&
      this.body.grounded &&
      this.rng() < CURSOR_SEEK_CHANCE
    ) {
      const pointer = this.lastPointerFn();
      if (pointer) {
        const b = this.boundsFn();
        this.goal = { type: 'point', thenReact: true };
        this.targetX = Math.min(Math.max(pointer.x, b.minX), b.maxX);
        this.machine.set('walk');
        this.behaviorLeftMs = Infinity;
        return;
      }
    }

    // Memory: now and then, revisit the favorite element (故地重游)
    // when it is currently on screen.
    if (!calm && this.favoriteSpotFn && this.body.grounded && this.rng() < FAVORITE_VISIT_CHANCE) {
      const spot = this.favoriteSpotFn();
      if (spot) {
        this.watch({ ...spot, favorite: true });
        return;
      }
    }

    // While on a platform, sometimes hop back down to the floor.
    if (!calm && this.standingId !== null && this.rng() < PLATFORM_LEAVE_CHANCE) {
      const surface = this.world.surfaceForElement(this.standingId);
      if (surface) {
        const halfW = this.size.width / 2;
        const leftDist = this.body.x - surface.x1;
        const rightDist = surface.x2 - this.body.x;
        this.targetX =
          leftDist <= rightDist ? surface.x1 - halfW - 24 : surface.x2 + halfW + 24;
        this.goal = null;
        this.machine.set('walk');
        this.behaviorLeftMs = Infinity;
        return;
      }
    }

    const decision: Decision = this.decider.decide(this.machine.state);
    this.machine.set(decision.state);
    if (decision.platformId !== undefined) {
      // Head to the platform's approach point; climb on arrival.
      this.goal = { type: 'platform', surfaceId: decision.platformId, thenReact: false };
      this.targetX = decision.targetX ?? this.body.x;
      this.behaviorLeftMs = Infinity;
      return;
    }
    if ((decision.state === 'walk' || decision.state === 'run') && decision.targetX !== undefined) {
      this.targetX = decision.targetX;
    }
    this.behaviorLeftMs = decision.durationMs ?? Infinity;
  }

  private updateFall(dtSec: number, bounds: WorldBounds): void {
    const ground = this.world.surfaceBelow(this.body.x, this.body.y);
    this.body.groundY = ground.top;
    if (this.body.stepFall(dtSec)) {
      // A long drop sours the mood a little.
      if (this.body.y - this.fallFromY > FAR_FALL_PX) {
        this.vitals.dropMood(MOOD_FAR_FALL_DROP);
      }
      this.setStanding(ground.elementId);
      // Second leg of a favorite trip: landed on the floor — now go
      // climb the favorite platform instead of the landing reaction.
      if (this.pendingFavorite) {
        const pending = this.pendingFavorite;
        this.pendingFavorite = null;
        if (ground.elementId === null) {
          const surface = this.world.surfaceForElement(pending.surfaceId);
          if (surface && surface.climbable) {
            this.goal = {
              type: 'platform',
              surfaceId: pending.surfaceId,
              finalX: pending.finalX,
              thenReact: true,
            };
            this.targetX = this.approachX(surface);
            this.machine.set('walk');
            this.behaviorLeftMs = Infinity;
            this.body.clampX(bounds.minX, bounds.maxX);
            return;
          }
        }
      }
      this.machine.set('react');
      this.behaviorLeftMs = REACT_MS;
    }
    this.body.clampX(bounds.minX, bounds.maxX);
  }

  /**
   * Assign the standing surface, firing `onStand` when the pet starts
   * standing on a new element (memory records the visit).
   */
  private setStanding(id: number | null): void {
    const previous = this.standingId;
    this.standingId = id;
    if (id !== null && id !== previous) this.onStand?.(id);
  }

  private updateWalk(dtSec: number, state: 'walk' | 'run'): void {
    const speed = state === 'walk' ? WALK_SPEED_PX_PER_SEC : RUN_SPEED_PX_PER_SEC;
    // Support resolves against the un-slipped base: the scroll slip
    // offset is a visual lag on top of the surface, not a new footing.
    const baseY = this.body.y - this.slideOffsetY;
    const dx = this.targetX - this.body.x;
    if (dx !== 0) {
      const stepX = this.body.x + Math.sign(dx) * Math.min(Math.abs(dx), speed * dtSec);
      // Obstacle probe: surfaces blocking the pet's body span at the
      // step (its own platform and the floor never block).
      const obstacles = this.world
        .surfacesInRect({
          x: Math.min(this.body.x, stepX) - 1,
          y: baseY - this.size.height,
          width: Math.abs(stepX - this.body.x) + 2,
          height: this.size.height,
        })
        .filter(
          (s) =>
            s.elementId !== this.standingId &&
            s.kind !== 'floor' &&
            baseY - s.top > STEP_UP_MAX_PX,
        );
      if (obstacles.length > 0) {
        const target = obstacles.reduce((a, b) => (b.top < a.top ? b : a));
        if (
          target.climbable &&
          target.elementId !== null &&
          baseY - target.top <= Math.min(MAX_CLIMB_PX, this.maxClimbRise)
        ) {
          this.startClimb(target);
          return;
        }
        // Blocked by something it cannot climb: abandon this walk.
        this.goal = null;
        this.nextDecision();
        return;
      }
    }

    const arrived = this.body.moveToward(this.targetX, speed, dtSec);

    // Support check at the new position.
    const support = this.world.surfaceBelow(this.body.x, baseY - 2);
    if (support.top > baseY + SUPPORT_EPS_PX) {
      // Walked past the edge: the next surface is further down.
      this.startFall();
      return;
    }
    if (support.top < baseY - SUPPORT_EPS_PX) {
      // A low step the probe let through: step up onto it.
      this.body.y = support.top + this.slideOffsetY;
      this.body.groundY = support.top;
    }
    this.setStanding(support.elementId);

    if (arrived) this.onArrive();
  }

  private updateClimb(dtSec: number): void {
    if (this.climbId === null) {
      this.startFall();
      return;
    }
    const surface = this.world.surfaceForElement(this.climbId);
    if (!surface) {
      // The element vanished mid-climb.
      this.startFall();
      return;
    }
    this.body.y -= CLIMB_SPEED_PX_PER_SEC * dtSec;
    if (this.body.y > surface.top) return;

    // Reached the top: step onto the platform.
    this.body.y = surface.top;
    this.body.groundY = surface.top;
    this.body.grounded = true;
    this.setStanding(surface.elementId);
    this.climbId = null;
    this.body.x = this.clampToSurface(this.body.x, surface);

    if (this.goal?.type === 'platform' && this.goal.surfaceId === surface.elementId) {
      const { finalX, thenReact, media } = this.goal;
      if (finalX !== undefined) {
        this.goal = { type: 'point', thenReact, media };
        this.targetX = this.clampToSurface(finalX, surface);
        this.machine.set('walk');
        this.behaviorLeftMs = Infinity;
      } else if (media) {
        this.goal = null;
        this.beginMediaWatch(media);
      } else {
        this.goal = null;
        this.nextDecision();
      }
      return;
    }
    this.nextDecision();
  }

  /** A walk/run arrived at its target: continue any active goal. */
  private onArrive(): void {
    if (this.goal?.type === 'platform') {
      const surface = this.world.surfaceForElement(this.goal.surfaceId);
      if (surface && surface.climbable) {
        this.startClimb(surface);
        return;
      }
      const { media } = this.goal;
      this.goal = null;
      if (media) this.beginMediaWatch(media);
      else this.nextDecision();
      return;
    }
    if (this.goal?.type === 'point') {
      const { thenReact, thenSleep, media } = this.goal;
      this.goal = null;
      if (media) {
        this.beginMediaWatch(media);
      } else if (thenSleep) {
        // Arrived beside a sleeping pet: lie down next to it.
        this.machine.set('sleep');
        this.onSleep?.();
        this.behaviorLeftMs = CO_SLEEP_MS;
      } else if (thenReact) {
        // Arriving at what the user pointed at is a small triumph.
        this.vitals.boostMood(MOOD_WATCH_BOOST);
        this.machine.set('react');
        this.behaviorLeftMs = REACT_MS;
      } else {
        this.nextDecision();
      }
      return;
    }
    // No goal, but a favorite trip is waiting on a drop (the pet
    // reached the platform edge while still supported): drop now so
    // the landing can resume the chain.
    if (this.pendingFavorite) {
      this.startFall();
      return;
    }
    this.nextDecision();
  }

  private startClimb(surface: ResolvedSurface): void {
    if (surface.elementId === null) return;
    this.climbId = surface.elementId;
    this.body.grounded = false;
    this.body.vx = 0;
    this.body.vy = 0;
    const center = (surface.x1 + surface.x2) / 2;
    this.body.facing = this.body.x <= center ? 1 : -1;
    this.machine.set('climb');
    this.behaviorLeftMs = Infinity;
  }

  private startFall(): void {
    this.fallFromY = this.body.y;
    this.body.drop();
    this.standingId = null;
    this.climbId = null;
    this.cling = null;
    this.goal = null;
    this.machine.set('fall');
    this.behaviorLeftMs = Infinity;
  }

  // -- Scroll physics -----------------------------------------------------

  /**
   * Advance the slide/tilt model one frame. Slide applies only while
   * the pet is grounded in a resting or locomotion state; airborne,
   * dragged and clinging frames just bleed the velocities off. The
   * tilt spring always runs so the sprite settles back to upright.
   */
  private updateScrollPhysics(dtSec: number, bounds: WorldBounds): void {
    const state = this.machine.state;
    const applicable =
      this.cling === null &&
      this.body.grounded &&
      state !== 'dragged' &&
      state !== 'fall' &&
      state !== 'climb';
    const scrollVelX = this.tracker?.velocityX ?? 0;
    const scrollVelY = this.tracker?.velocityY ?? 0;

    if (applicable) {
      // Horizontal: page content appears to rush past at -scrollVel;
      // friction drags the pet along with a slip factor.
      const targetSlideX = -scrollVelX * SCROLL_SLIP_GAIN;
      this.slideVelX += (targetSlideX - this.slideVelX) * Math.min(1, dtSec * SCROLL_SLIDE_RESPONSE);
      // Vertical: the pet lags behind its surface's rush, slipping in
      // the scroll direction relative to the surface.
      const targetSlideY = scrollVelY * SCROLL_SLIP_GAIN;
      this.slideVelY += (targetSlideY - this.slideVelY) * Math.min(1, dtSec * SCROLL_SLIDE_RESPONSE);
      // A leaning pet topples toward its lean.
      this.slideVelX += this.tiltRad * SCROLL_TOPPLE_ACCEL * dtSec;

      if (this.slideVelX !== 0) {
        this.body.x = Math.min(
          Math.max(this.body.x + this.slideVelX * dtSec, bounds.minX),
          bounds.maxX,
        );
      }
      if (this.standingId !== null) {
        this.slideOffsetY += this.slideVelY * dtSec;
        this.slideOffsetY -= this.slideOffsetY * Math.min(1, dtSec * SCROLL_SLIP_RETURN_RATE);
        this.slideOffsetY = Math.min(Math.max(this.slideOffsetY, -MAX_SLIP_PX), MAX_SLIP_PX);
      } else {
        // The floor has nothing to slip against.
        this.slideOffsetY = 0;
      }
    } else {
      const bleed = Math.max(0, 1 - dtSec * SCROLL_SLIDE_RESPONSE);
      this.slideVelX *= bleed;
      this.slideVelY *= bleed;
      if (!this.body.grounded) this.slideOffsetY = 0;
    }

    // Tilt: lean with the horizontal slide, lean back against a
    // vertical slip; spring back to upright.
    const leanX = Math.min(
      Math.max(this.slideVelX * TILT_PER_SLIDE_PX, -MAX_TILT_RAD),
      MAX_TILT_RAD,
    );
    const leanY = Math.min(
      Math.max(-this.body.facing * this.slideVelY * TILT_PER_SLIP_PX, -MAX_TILT_RAD * 0.7),
      MAX_TILT_RAD * 0.7,
    );
    const target = Math.min(Math.max(leanX + leanY, -MAX_TILT_RAD), MAX_TILT_RAD);
    const accel = (target - this.tiltRad) * TILT_SPRING_PER_SEC2 - this.tiltVel * TILT_DAMPING_PER_SEC;
    this.tiltVel += accel * dtSec;
    this.tiltRad += this.tiltVel * dtSec;
  }

  /** Grab the top edge of a surface that is rushing out of the viewport. */
  private startCling(surface: ResolvedSurface): void {
    if (surface.elementId === null) return;
    this.cling = { surfaceId: surface.elementId, leftMs: CLING_MAX_MS };
    this.standingId = null;
    this.climbId = null;
    this.goal = null;
    this.slideOffsetY = 0;
    this.body.grounded = false;
    this.body.vx = 0;
    this.body.vy = 0;
    // Hang at the viewport's top edge, in the climb pose.
    this.body.y = this.size.height;
    this.machine.set('climb');
    this.behaviorLeftMs = Infinity;
  }

  /**
   * While clinging, the pet hangs at the viewport top for up to
   * CLING_MAX_MS: if its surface comes back into view it re-stands (or
   * drops the last few pixels onto it); otherwise it lets go and falls.
   */
  private updateCling(dtMs: number, bounds: WorldBounds): void {
    const cling = this.cling;
    if (!cling) return;
    cling.leftMs -= dtMs;
    this.body.y = this.size.height;
    this.body.clampX(bounds.minX, bounds.maxX);

    const surface = this.world.surfaceForElement(cling.surfaceId);
    if (surface) {
      const inX = this.body.x >= surface.x1 - 1 && this.body.x <= surface.x2 + 1;
      if (inX && surface.top >= this.body.y + SUPPORT_EPS_PX && surface.top <= bounds.groundY) {
        // The surface sank back below the pet: drop onto it.
        this.cling = null;
        this.startFall();
        return;
      }
      if (inX && surface.top >= 0 && surface.top < this.body.y) {
        // Its top edge is back in view: re-stand on it.
        this.cling = null;
        this.setStanding(surface.elementId);
        this.body.y = surface.top;
        this.body.groundY = surface.top;
        this.body.grounded = true;
        this.machine.set('idle');
        this.behaviorLeftMs = 1200;
        return;
      }
    }
    if (cling.leftMs <= 0) {
      this.cling = null;
      this.startFall();
    }
  }

  // -- Media watch ---------------------------------------------------------

  /** Settle into watching: idle facing the target, decisions suspended. */
  private beginMediaWatch(media: MediaGoal): void {
    this.vitals.boostMood(MOOD_MEDIA_WATCH_BOOST);
    this.mediaWatch = { faceX: media.faceX, leftMs: media.durationMs };
    if (media.faceX > this.body.x) this.body.facing = 1;
    else if (media.faceX < this.body.x) this.body.facing = -1;
    this.machine.set('idle');
    this.behaviorLeftMs = 1200 + this.rng() * 1200;
  }

  /** Clear the watch mode and any goal still heading toward a watch. */
  private endMediaWatch(): void {
    this.mediaWatch = null;
    if (this.goal?.media) this.goal = null;
  }

  /** One watch beat: mostly idle gazing, sometimes a react. */
  private mediaCycle(): void {
    const watch = this.mediaWatch;
    if (!watch) {
      this.nextDecision();
      return;
    }
    if (watch.faceX > this.body.x) this.body.facing = 1;
    else if (watch.faceX < this.body.x) this.body.facing = -1;
    if (this.rng() < MEDIA_WATCH_REACT_CHANCE) {
      this.machine.set('react');
      this.behaviorLeftMs = REACT_MS;
    } else {
      this.machine.set('idle');
      this.behaviorLeftMs = 2000 + this.rng() * 2000;
    }
  }

  /** Floor-side approach point for a platform: just outside its nearer edge. */
  private approachX(surface: ResolvedSurface): number {
    const halfW = this.size.width / 2;
    const bounds = this.boundsFn();
    const center = (surface.x1 + surface.x2) / 2;
    const raw = this.body.x <= center ? surface.x1 - halfW - 2 : surface.x2 + halfW + 2;
    return Math.min(Math.max(raw, bounds.minX), bounds.maxX);
  }

  /** Roaming range on a surface, inset by half the pet's width. */
  private surfaceRange(surface: ResolvedSurface): { minX: number; maxX: number } {
    const halfW = this.size.width / 2;
    const lo = surface.x1 + halfW;
    const hi = surface.x2 - halfW;
    if (lo <= hi) return { minX: lo, maxX: hi };
    const center = (surface.x1 + surface.x2) / 2;
    return { minX: center, maxX: center };
  }

  private clampToSurface(x: number, surface: ResolvedSurface): number {
    const range = this.surfaceRange(surface);
    return Math.min(Math.max(x, range.minX), range.maxX);
  }

  private updateDragged(dtSec: number, bounds: WorldBounds): void {
    this.draggedMs += dtSec * 1000;
    if (!this.dragTarget) return;
    const tx = Math.min(Math.max(this.dragTarget.x, bounds.minX), bounds.maxX);
    const ty = Math.min(Math.max(this.dragTarget.y, bounds.minY), bounds.groundY);
    const k = Math.min(1, dtSec * DRAG_FOLLOW_RATE);
    const nx = this.body.x + (tx - this.body.x) * k;
    const ny = this.body.y + (ty - this.body.y) * k;
    if (Math.abs(nx - this.body.x) > 2) {
      this.body.facing = nx > this.body.x ? 1 : -1;
    }
    this.body.x = nx;
    this.body.y = ny;
  }
}
