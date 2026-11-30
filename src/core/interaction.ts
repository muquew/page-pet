/**
 * Pointer interaction: turns raw pointer events on the pet's hit element
 * into grab / drag / release / click gestures (docs/DESIGN.md §8).
 *
 * A press that barely moves and lifts quickly is a click. Any other press
 * is a drag; on release the adapter reports the pointer's recent velocity
 * (px/s, from the trailing sample window) so the caller can throw the pet
 * with it. A pointercancel or a window blur ends the gesture as a gentle
 * release with zero velocity, so the pet is never left "held" by a
 * pointer that went away.
 */

export interface PointerPoint {
  x: number;
  y: number;
}

export interface ReleaseInfo {
  /** Release velocity of the pointer, px/s. */
  vx: number;
  vy: number;
}

export interface PetInteractionOptions {
  onGrab: (point: PointerPoint) => void;
  onDrag: (point: PointerPoint) => void;
  /** A drag ended. Not called for clicks. */
  onRelease: (info: ReleaseInfo) => void;
  /** A quick, near-stationary press ended. Not called for drags. */
  onClick: () => void;
  /** Clock, injectable for tests. Defaults to performance.now. */
  now?: () => number;
  /** Max press→release movement for a click, px. Default 8. */
  clickMaxDistancePx?: number;
  /** Max press→release duration for a click, ms. Default 400. */
  clickMaxDurationMs?: number;
}

/** How far back release velocity is measured, ms. */
const VELOCITY_WINDOW_MS = 120;
/** At/above this speed (px/s) a release counts as a throw. */
export const THROW_MIN_SPEED_PX_PER_SEC = 250;

interface Sample {
  t: number;
  x: number;
  y: number;
}

export class PetInteraction {
  private readonly el: HTMLElement;
  private readonly opts: PetInteractionOptions;
  private readonly now: () => number;
  private readonly clickMaxDistancePx: number;
  private readonly clickMaxDurationMs: number;

  private dragging = false;
  private startX = 0;
  private startY = 0;
  private startT = 0;
  private samples: Sample[] = [];

  constructor(el: HTMLElement, options: PetInteractionOptions) {
    this.el = el;
    this.opts = options;
    this.now = options.now ?? (() => performance.now());
    this.clickMaxDistancePx = options.clickMaxDistancePx ?? 8;
    this.clickMaxDurationMs = options.clickMaxDurationMs ?? 400;
    el.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('blur', this.onBlur);
  }

  /** Whether a gesture is currently in progress. */
  get active(): boolean {
    return this.dragging;
  }

  destroy(): void {
    this.el.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('blur', this.onBlur);
    this.detachWindowListeners();
    this.dragging = false;
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.dragging) return;
    e.preventDefault();
    this.dragging = true;
    this.startX = e.clientX;
    this.startY = e.clientY;
    this.startT = this.now();
    this.samples = [{ t: this.startT, x: e.clientX, y: e.clientY }];
    // Capture so move/up keep arriving even off the element; jsdom and
    // some embedded webviews lack it, hence the guard.
    if (typeof this.el.setPointerCapture === 'function') {
      try {
        this.el.setPointerCapture(e.pointerId);
      } catch {
        // Capture is an optimization; window listeners below still work.
      }
    }
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerCancel);
    this.opts.onGrab({ x: e.clientX, y: e.clientY });
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    this.pushSample(e.clientX, e.clientY);
    this.opts.onDrag({ x: e.clientX, y: e.clientY });
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (!this.dragging) return;
    this.pushSample(e.clientX, e.clientY);
    const distance = Math.hypot(e.clientX - this.startX, e.clientY - this.startY);
    const durationMs = this.now() - this.startT;
    const velocity = this.releaseVelocity();
    this.endGesture();
    if (distance <= this.clickMaxDistancePx && durationMs <= this.clickMaxDurationMs) {
      this.opts.onClick();
    } else {
      this.opts.onRelease(velocity);
    }
  };

  private readonly onPointerCancel = (): void => {
    if (!this.dragging) return;
    this.endGesture();
    this.opts.onRelease({ vx: 0, vy: 0 });
  };

  private readonly onBlur = (): void => {
    if (!this.dragging) return;
    this.endGesture();
    this.opts.onRelease({ vx: 0, vy: 0 });
  };

  private pushSample(x: number, y: number): void {
    const t = this.now();
    this.samples.push({ t, x, y });
    const cutoff = t - VELOCITY_WINDOW_MS * 2;
    while (this.samples.length > 2 && this.samples[0].t < cutoff) {
      this.samples.shift();
    }
  }

  /** Velocity between the oldest in-window sample and the newest one. */
  private releaseVelocity(): ReleaseInfo {
    const newest = this.samples[this.samples.length - 1];
    if (!newest) return { vx: 0, vy: 0 };
    const cutoff = newest.t - VELOCITY_WINDOW_MS;
    let oldest = newest;
    for (const sample of this.samples) {
      if (sample.t >= cutoff) {
        oldest = sample;
        break;
      }
    }
    const dtSec = (newest.t - oldest.t) / 1000;
    if (dtSec <= 0) return { vx: 0, vy: 0 };
    return {
      vx: (newest.x - oldest.x) / dtSec,
      vy: (newest.y - oldest.y) / dtSec,
    };
  }

  private endGesture(): void {
    this.dragging = false;
    this.samples = [];
    this.detachWindowListeners();
  }

  private detachWindowListeners(): void {
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerCancel);
  }
}
