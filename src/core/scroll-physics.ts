/**
 * Scroll tracking: turns raw page scroll offsets into a smoothed
 * scroll velocity the behavior core can react to (docs/DESIGN.md §7/§8
 * scroll interactions). The source is injectable so tests can script
 * scroll positions frame by frame; the runtime feeds `window.scrollX/Y`.
 * Reading two numbers per frame is all this does — no layout access.
 */

/** A scroll position sample, in CSS pixels (document offsets). */
export interface ScrollSample {
  x: number;
  y: number;
}

/** Smoothing time constant for the velocity estimate, ms. */
const SMOOTH_TAU_MS = 90;

/**
 * Samples a scroll source once per frame and exposes the scroll
 * velocity (px/s), exponentially smoothed so a single jumpy frame
 * cannot teleport the pet's reactions, while a genuine flick still
 * registers within a frame or two.
 */
export class ScrollTracker {
  private readonly source: () => ScrollSample;
  private last: ScrollSample | null = null;
  private vx = 0;
  private vy = 0;
  private dx = 0;
  private dy = 0;

  constructor(source: () => ScrollSample) {
    this.source = source;
  }

  /** Horizontal scroll velocity, px/s (positive = page scrolled right). */
  get velocityX(): number {
    return this.vx;
  }

  /** Vertical scroll velocity, px/s (positive = page scrolled down). */
  get velocityY(): number {
    return this.vy;
  }

  /** Scroll delta of the latest sample, px. */
  get deltaX(): number {
    return this.dx;
  }

  /** Scroll delta of the latest sample, px. */
  get deltaY(): number {
    return this.dy;
  }

  /** Take a new sample and update the velocity estimate. */
  update(dtMs: number): void {
    const now = this.source();
    if (this.last === null) {
      // First sample only establishes the baseline.
      this.last = now;
      this.dx = 0;
      this.dy = 0;
      return;
    }
    this.dx = now.x - this.last.x;
    this.dy = now.y - this.last.y;
    this.last = now;
    if (dtMs <= 0) return;
    const dtSec = dtMs / 1000;
    const rawVx = this.dx / dtSec;
    const rawVy = this.dy / dtSec;
    // Exponential smoothing: weight of the new sample grows with dt.
    const alpha = 1 - Math.exp(-dtMs / SMOOTH_TAU_MS);
    this.vx += (rawVx - this.vx) * alpha;
    this.vy += (rawVy - this.vy) * alpha;
  }

  /** Forget position and velocity (e.g. after a teleport). */
  reset(): void {
    this.last = null;
    this.vx = 0;
    this.vy = 0;
    this.dx = 0;
    this.dy = 0;
  }
}
