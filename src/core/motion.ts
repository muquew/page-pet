/**
 * Motion system: a physics-lite body for the pet (docs/DESIGN.md §6,
 * ground mode). Positions are the pet's anchor point in viewport CSS
 * pixels (y grows downward); velocities are px/s. The only ground in P0
 * is the viewport bottom — element platforms arrive with page sensing
 * in P1.
 */

/** Gravity acceleration, px/s². Tuned so a screen-height fall feels snappy. */
export const GRAVITY_PX_PER_SEC2 = 2000;

/** Horizontal speeds for the locomotion states, px/s. */
export const WALK_SPEED_PX_PER_SEC = 55;
export const RUN_SPEED_PX_PER_SEC = 150;

/**
 * The pet's physical body: position, velocity, facing and groundedness.
 * Pure math — no DOM — so behavior tests can step it directly.
 */
export class Body {
  /** Anchor position, viewport CSS pixels. */
  x: number;
  y: number;
  /** Velocity, px/s. */
  vx = 0;
  vy = 0;
  /** 1 = facing right (sprite direction), -1 = facing left. */
  facing: 1 | -1 = 1;
  /** Y of the ground plane the body lands on (viewport bottom in P0). */
  groundY: number;
  /** Whether the body is resting on the ground plane. */
  grounded: boolean;

  constructor(x: number, y: number, groundY: number) {
    this.x = x;
    this.y = Math.min(y, groundY);
    this.groundY = groundY;
    this.grounded = this.y >= groundY;
  }

  /** Start airborne with the given velocity (e.g. a throw on release). */
  launch(vx: number, vy: number): void {
    this.vx = vx;
    this.vy = vy;
    this.grounded = false;
    if (vx !== 0) this.facing = vx > 0 ? 1 : -1;
  }

  /** Start airborne from rest (released gently, or forced `fall`). */
  drop(): void {
    this.vx = 0;
    this.vy = 0;
    this.grounded = false;
  }

  /**
   * Integrate one airborne step under gravity. Horizontal velocity is
   * kept as-is while airborne (no air drag); there is no bounce — the
   * body lands directly. Returns true on the step the body lands.
   */
  stepFall(dtSec: number): boolean {
    if (this.grounded) return false;
    this.vy += GRAVITY_PX_PER_SEC2 * dtSec;
    this.x += this.vx * dtSec;
    this.y += this.vy * dtSec;
    if (this.y >= this.groundY) {
      this.y = this.groundY;
      this.vx = 0;
      this.vy = 0;
      this.grounded = true;
      return true;
    }
    return false;
  }

  /**
   * Move horizontally toward `targetX` at `speed` px/s, updating facing.
   * Returns true when the target is reached (position snaps exactly).
   */
  moveToward(targetX: number, speed: number, dtSec: number): boolean {
    const dx = targetX - this.x;
    if (dx === 0) return true;
    this.facing = dx > 0 ? 1 : -1;
    const step = speed * dtSec;
    if (Math.abs(dx) <= step) {
      this.x = targetX;
      return true;
    }
    this.x += Math.sign(dx) * step;
    return false;
  }

  /** Keep the anchor inside [minX, maxX] (the viewport, minus margins). */
  clampX(minX: number, maxX: number): void {
    if (minX > maxX) return;
    this.x = Math.min(Math.max(this.x, minX), maxX);
  }
}
