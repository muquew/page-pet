/**
 * Pet controller: the behavior brain. Owns the state machine, the motion
 * body and the decision maker, and advances them one tick at a time
 * (docs/DESIGN.md §6). It knows nothing about the DOM or rendering — the
 * entry point feeds it pointer gestures and reads back state/body to
 * draw — which keeps the whole behavior layer unit-testable.
 */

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

export class PetController {
  readonly machine = new StateMachine();
  readonly body: Body;
  private readonly decider: DecisionMaker;
  private readonly boundsFn: () => WorldBounds;
  private readonly onSleep?: () => void;
  private readonly onClick?: () => void;
  private readonly rng: () => number;

  /** Ms left in the current timed behavior; Infinity for walk/run/fall. */
  private behaviorLeftMs = Infinity;
  /** Walk/run destination anchor x. */
  private targetX: number;
  /** Where the pointer wants the anchor while dragged. */
  private dragTarget: PointerPoint | null = null;
  /** Pointer-minus-anchor offset captured at grab time (no jump on grab). */
  private grabOffset: PointerPoint = { x: 0, y: 0 };

  constructor(options: PetControllerOptions) {
    this.boundsFn = options.bounds;
    this.onSleep = options.onSleep;
    this.onClick = options.onClick;
    this.rng = options.rng ?? Math.random;
    const { groundY } = options.bounds();
    this.body = new Body(options.start.x, options.start.y, groundY);
    if (options.facing) this.body.facing = options.facing;
    this.targetX = this.body.x;
    this.decider = new DecisionMaker({
      rng: this.rng,
      onSleep: options.onSleep,
      bounds: () => {
        const b = this.boundsFn();
        return { minX: b.minX, maxX: b.maxX };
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

  /** Advance behavior by one frame. */
  update(dtMs: number): void {
    this.machine.update(dtMs);
    const dtSec = dtMs / 1000;
    const bounds = this.boundsFn();
    this.body.groundY = bounds.groundY;
    const state = this.machine.state;

    if (state === 'dragged') {
      this.updateDragged(dtSec, bounds);
      return;
    }

    if (state === 'fall') {
      if (this.body.stepFall(dtSec)) {
        // Landed: a brief reaction, then decisions resume.
        this.machine.set('react');
        this.behaviorLeftMs = REACT_MS;
      }
      this.body.clampX(bounds.minX, bounds.maxX);
      return;
    }

    if (state === 'walk' || state === 'run') {
      const speed = state === 'walk' ? WALK_SPEED_PX_PER_SEC : RUN_SPEED_PX_PER_SEC;
      if (this.body.moveToward(this.targetX, speed, dtSec)) {
        this.nextDecision();
      }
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
    if (this.body.y >= this.body.groundY) {
      // A click never actually lifted the pet off the ground.
      this.body.y = this.body.groundY;
      this.body.grounded = true;
    }
    this.onClick?.();
    this.machine.set('react');
    this.behaviorLeftMs = REACT_MS;
  }

  // -- Host API ----------------------------------------------------------

  /**
   * Force a behavior by action name (the public `do`). Unknown names —
   * and any call while the user is holding the pet — are a silent no-op.
   */
  doAction(action: string): void {
    if (this.machine.state === 'dragged') return;
    if (!DOABLE_STATES.has(action)) return;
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
        this.body.drop();
        this.machine.set('fall');
        this.behaviorLeftMs = Infinity;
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
    const decision: Decision = this.decider.decide(this.machine.state);
    this.machine.set(decision.state);
    if ((decision.state === 'walk' || decision.state === 'run') && decision.targetX !== undefined) {
      this.targetX = decision.targetX;
    }
    this.behaviorLeftMs = decision.durationMs ?? Infinity;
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
