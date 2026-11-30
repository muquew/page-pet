/**
 * Behavior core: the pet state machine and the main loop
 * (docs/DESIGN.md §6).
 */

export { Body, GRAVITY_PX_PER_SEC2, RUN_SPEED_PX_PER_SEC, WALK_SPEED_PX_PER_SEC } from './motion';
export { DecisionMaker } from './decisions';
export type { Decision, DecisionMakerOptions } from './decisions';
export { PetInteraction, THROW_MIN_SPEED_PX_PER_SEC } from './interaction';
export type { PetInteractionOptions, PointerPoint, ReleaseInfo } from './interaction';
export { PetController } from './controller';
export type { PetControllerOptions, WorldBounds } from './controller';

/** Standard pet states (docs/SPEC.md §3 action vocabulary). */
export type PetState =
  | 'idle'
  | 'walk'
  | 'run'
  | 'sleep'
  | 'fall'
  | 'climb'
  | 'react'
  | 'dragged'
  | 'skill';

/** Static per-state behavior data. */
export interface StateDef {
  /** If set, the state returns to `returnTo` after this many milliseconds. */
  autoReturnMs?: number;
  /** State entered when `autoReturnMs` elapses. */
  returnTo?: PetState;
}

/** Default state table; `react` is a one-shot that falls back to idle. */
export const STATE_DEFS: Record<PetState, StateDef> = {
  idle: {},
  walk: {},
  run: {},
  sleep: {},
  fall: {},
  climb: {},
  react: { autoReturnMs: 600, returnTo: 'idle' },
  dragged: {},
  skill: {},
};

export interface StateMachineOptions {
  /** Per-state overrides, merged over {@link STATE_DEFS}. */
  defs?: Partial<Record<PetState, StateDef>>;
  /** Called on every actual state change. */
  onTransition?: (from: PetState, to: PetState) => void;
}

/**
 * Minimal data-driven finite state machine. `set()` switches state (and
 * restarts the state's timer); `update(dtMs)` advances timers and applies
 * timed auto-returns such as react → idle.
 */
export class StateMachine {
  private current: PetState = 'idle';
  private timeInStateMs = 0;
  private readonly defs: Record<PetState, StateDef>;
  private readonly onTransition?: (from: PetState, to: PetState) => void;

  constructor(options: StateMachineOptions = {}) {
    this.defs = { ...STATE_DEFS };
    if (options.defs) {
      for (const [state, def] of Object.entries(options.defs)) {
        this.defs[state as PetState] = { ...this.defs[state as PetState], ...def };
      }
    }
    this.onTransition = options.onTransition;
  }

  get state(): PetState {
    return this.current;
  }

  /** Milliseconds spent in the current state since the last `set()`. */
  get elapsedMs(): number {
    return this.timeInStateMs;
  }

  /** Switch to `next`. Re-setting the current state restarts its timer. */
  set(next: PetState): void {
    const from = this.current;
    this.current = next;
    this.timeInStateMs = 0;
    if (from !== next) this.onTransition?.(from, next);
  }

  /** Advance timers; applies an auto-return when its time has come. */
  update(dtMs: number): void {
    this.timeInStateMs += dtMs;
    const def = this.defs[this.current];
    if (def.autoReturnMs !== undefined && this.timeInStateMs >= def.autoReturnMs) {
      this.set(def.returnTo ?? 'idle');
    }
  }
}

/**
 * requestAnimationFrame loop with clamped delta time. Automatically
 * pauses while the document is hidden and resumes when it becomes
 * visible again (docs/DESIGN.md §6).
 */
export class Loop {
  private readonly callback: (dtMs: number) => void;
  private rafId: number | null = null;
  private lastTs: number | null = null;
  private wantsRunning = false;

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.cancelFrame();
    } else if (this.wantsRunning) {
      this.schedule();
    }
  };

  private readonly tick = (ts: number): void => {
    if (!this.wantsRunning) return;
    if (this.lastTs !== null) {
      // Clamp dt so a background tab or a long frame cannot teleport the pet.
      const dt = Math.min(Math.max(ts - this.lastTs, 0), 100);
      this.callback(dt);
    }
    this.lastTs = ts;
    this.rafId = requestAnimationFrame(this.tick);
  };

  constructor(callback: (dtMs: number) => void) {
    this.callback = callback;
  }

  get running(): boolean {
    return this.wantsRunning;
  }

  start(): void {
    if (this.wantsRunning) return;
    if (typeof requestAnimationFrame === 'undefined') return;
    this.wantsRunning = true;
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    if (!document.hidden) this.schedule();
  }

  stop(): void {
    this.wantsRunning = false;
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.cancelFrame();
  }

  private schedule(): void {
    this.lastTs = null;
    this.rafId = requestAnimationFrame(this.tick);
  }

  private cancelFrame(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.lastTs = null;
  }
}
