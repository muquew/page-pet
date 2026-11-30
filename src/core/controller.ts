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
import type { PetState } from './index';
import { StateMachine } from './index';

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
}

/** A click target the pet should watch (docs/DESIGN.md §8). */
export interface WatchTarget {
  /** Viewport-space center x of the clicked element. */
  x: number;
  /** Geometry-table element id when the element has a surface, else null. */
  surfaceId: number | null;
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

/** Multi-frame goal the controller is pursuing (platform trip / watch). */
type Goal =
  | { type: 'platform'; surfaceId: number; finalX?: number; thenReact: boolean }
  | { type: 'point'; thenReact: boolean };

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
  private readonly decider: DecisionMaker;
  private readonly boundsFn: () => WorldBounds;
  private readonly world: SurfaceWorld;
  private readonly size: { width: number; height: number };
  private readonly onSleep?: () => void;
  private readonly onClick?: () => void;
  private readonly onDecision?: () => boolean;
  private readonly rng: () => number;
  /** Action to render while in the skill state (e.g. `skill-sparkle`). */
  private skillActionName: string | null = null;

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

  constructor(options: PetControllerOptions) {
    this.boundsFn = options.bounds;
    this.world = options.world ?? floorWorld(options.bounds);
    this.size = options.size ?? { width: 96, height: 96 };
    this.onSleep = options.onSleep;
    this.onClick = options.onClick;
    this.onDecision = options.onDecision;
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
          .map((s) => ({ id: s.elementId as number, baseX: this.approachX(s) })),
      onFloor: () => this.standingId === null && this.body.grounded,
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

  /** Advance behavior by one frame. */
  update(dtMs: number): void {
    this.machine.update(dtMs);
    const dtSec = dtMs / 1000;
    const bounds = this.boundsFn();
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
      this.body.y = fresh.top;
      this.body.groundY = fresh.top;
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
      this.nextDecision();
    }
  }

  // -- Pointer gestures (fed by PetInteraction) -------------------------

  /** The pointer pressed on the pet: pick it up. */
  grab(point: PointerPoint): void {
    this.grabOffset = { x: point.x - this.body.x, y: point.y - this.body.y };
    this.dragTarget = { x: this.body.x, y: this.body.y };
    this.body.vx = 0;
    this.body.vy = 0;
    this.body.grounded = false;
    this.standingId = null;
    this.climbId = null;
    this.goal = null;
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
      this.standingId = this.world.surfaceBelow(this.body.x, this.body.y).elementId;
    }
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
    if (this.machine.state === 'dragged') return;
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
    if (target.surfaceId !== null && this.standingId === null && this.body.grounded) {
      const surface = this.world.surfaceForElement(target.surfaceId);
      if (surface?.climbable) {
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

  // -- Host API ----------------------------------------------------------

  /**
   * Force a behavior by action name (the public `do`). Unknown names —
   * and any call while the user is holding the pet — are a silent no-op.
   */
  doAction(action: string): void {
    if (this.machine.state === 'dragged') return;
    if (!DOABLE_STATES.has(action)) return;
    this.goal = null;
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
    // The skill layer may claim this beat (autonomous cast).
    if (this.onDecision?.()) return;

    // While on a platform, sometimes hop back down to the floor.
    if (this.standingId !== null && this.rng() < PLATFORM_LEAVE_CHANCE) {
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
      this.standingId = ground.elementId;
      this.machine.set('react');
      this.behaviorLeftMs = REACT_MS;
    }
    this.body.clampX(bounds.minX, bounds.maxX);
  }

  private updateWalk(dtSec: number, state: 'walk' | 'run'): void {
    const speed = state === 'walk' ? WALK_SPEED_PX_PER_SEC : RUN_SPEED_PX_PER_SEC;
    const dx = this.targetX - this.body.x;
    if (dx !== 0) {
      const stepX = this.body.x + Math.sign(dx) * Math.min(Math.abs(dx), speed * dtSec);
      // Obstacle probe: surfaces blocking the pet's body span at the
      // step (its own platform and the floor never block).
      const obstacles = this.world
        .surfacesInRect({
          x: Math.min(this.body.x, stepX) - 1,
          y: this.body.y - this.size.height,
          width: Math.abs(stepX - this.body.x) + 2,
          height: this.size.height,
        })
        .filter(
          (s) =>
            s.elementId !== this.standingId &&
            s.kind !== 'floor' &&
            this.body.y - s.top > STEP_UP_MAX_PX,
        );
      if (obstacles.length > 0) {
        const target = obstacles.reduce((a, b) => (b.top < a.top ? b : a));
        if (target.climbable && target.elementId !== null && this.body.y - target.top <= MAX_CLIMB_PX) {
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
    const support = this.world.surfaceBelow(this.body.x, this.body.y - 2);
    if (support.top > this.body.y + SUPPORT_EPS_PX) {
      // Walked past the edge: the next surface is further down.
      this.startFall();
      return;
    }
    if (support.top < this.body.y - SUPPORT_EPS_PX) {
      // A low step the probe let through: step up onto it.
      this.body.y = support.top;
      this.body.groundY = support.top;
    }
    this.standingId = support.elementId;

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
    this.standingId = surface.elementId;
    this.climbId = null;
    this.body.x = this.clampToSurface(this.body.x, surface);

    if (this.goal?.type === 'platform' && this.goal.surfaceId === surface.elementId) {
      const { finalX, thenReact } = this.goal;
      if (finalX !== undefined) {
        this.goal = { type: 'point', thenReact };
        this.targetX = this.clampToSurface(finalX, surface);
        this.machine.set('walk');
        this.behaviorLeftMs = Infinity;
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
      this.goal = null;
      this.nextDecision();
      return;
    }
    if (this.goal?.type === 'point') {
      const { thenReact } = this.goal;
      this.goal = null;
      if (thenReact) {
        this.machine.set('react');
        this.behaviorLeftMs = REACT_MS;
      } else {
        this.nextDecision();
      }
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
    this.body.drop();
    this.standingId = null;
    this.climbId = null;
    this.goal = null;
    this.machine.set('fall');
    this.behaviorLeftMs = Infinity;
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
