/**
 * Sprite-strip frame timing (docs/DESIGN.md §4).
 *
 * Computes the current frame of one action from elapsed time.
 * Pure `frameAt`/`isFinishedAt` do the math; `advance` accumulates time
 * for the render loop.
 */

import type { ActionDef } from '../assets/index';

export class Animator {
  private readonly def: ActionDef;
  private elapsedMs = 0;

  constructor(def: ActionDef) {
    this.def = def;
  }

  /** Frame duration in milliseconds. */
  get frameDurationMs(): number {
    return 1000 / this.def.fps;
  }

  /** Frame index shown at `elapsedMs` after the action started. */
  frameAt(elapsedMs: number): number {
    const raw = Math.floor(Math.max(0, elapsedMs) / this.frameDurationMs);
    if (this.def.loop) return raw % this.def.frames;
    return Math.min(raw, this.def.frames - 1);
  }

  /** Whether a non-looping action has run past its last frame. */
  isFinishedAt(elapsedMs: number): boolean {
    if (this.def.loop) return false;
    return Math.floor(Math.max(0, elapsedMs) / this.frameDurationMs) >= this.def.frames;
  }

  /** Restart the action from frame 0. */
  reset(): void {
    this.elapsedMs = 0;
  }

  /** Advance by `dtMs` and return the frame to draw now. */
  advance(dtMs: number): number {
    this.elapsedMs += dtMs;
    return this.frameAt(this.elapsedMs);
  }

  /** Whether the action has finished (always false for looping actions). */
  get finished(): boolean {
    return this.isFinishedAt(this.elapsedMs);
  }

  /** Total runtime of one play-through, in milliseconds. */
  get durationMs(): number {
    return this.def.frames * this.frameDurationMs;
  }
}
