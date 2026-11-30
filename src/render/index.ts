/**
 * Canvas renderer and sprite animator (docs/DESIGN.md §4).
 *
 * One full-viewport canvas inside the overlay; the pet and (later) skill
 * effects share it so coordinates line up. Sprites are horizontal strips:
 * frame `i` sits at x = i * frameWidth in the strip image.
 */

import type { ActionDef } from '../assets/index';

/**
 * Computes the current frame of one action from elapsed time.
 * Pure `frameAt`/`isFinishedAt` do the math; `advance` accumulates time
 * for the render loop.
 */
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

/** Options for {@link Renderer.drawSprite}. */
export interface DrawSpriteOptions {
  /** Logical position of the pet's anchor point, in viewport CSS pixels. */
  x: number;
  y: number;
  /** Uniform scale applied on top of the frame size. */
  scale?: number;
  /** Face left (mirror horizontally). Sprites are authored facing right. */
  flip?: boolean;
  /**
   * Rotation in radians, applied around the anchor point (positive =
   * clockwise, as canvas rotates with y down). Defaults to 0. Used by
   * the scroll-physics tilt.
   */
  rotation?: number;
}

/**
 * Owns the overlay canvas: sizing (DPR-aware), clearing, and drawing one
 * sprite frame with anchor-point positioning.
 */
export class Renderer {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly onResize = (): void => this.resize();

  constructor(container: HTMLElement) {
    this.canvas = document.createElement('canvas');
    // The canvas never takes pointer events; the host page keeps its clicks.
    this.canvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('page-pet: 2d canvas context unavailable');
    this.ctx = ctx;
    container.appendChild(this.canvas);
    this.resize();
    window.addEventListener('resize', this.onResize);
  }

  /** The 2D context, DPR-transformed to CSS pixels (shared with effects). */
  get context(): CanvasRenderingContext2D {
    return this.ctx;
  }

  /** Viewport size in CSS pixels. */
  get width(): number {
    return window.innerWidth;
  }

  get height(): number {
    return window.innerHeight;
  }

  /** Refit the backing store to the viewport and device pixel ratio. */
  resize(): void {
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    // Draw in CSS pixels from here on.
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  clear(): void {
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  /**
   * Draw frame `frame` of a sprite strip so that the frame's anchor point
   * (ratio inside the frame) lands exactly on (x, y).
   */
  drawSprite(
    image: HTMLImageElement,
    frameWidth: number,
    frameHeight: number,
    anchor: { x: number; y: number },
    frame: number,
    options: DrawSpriteOptions,
  ): void {
    const scale = options.scale ?? 1;
    const dw = frameWidth * scale;
    const dh = frameHeight * scale;
    const dx = options.x - anchor.x * dw;
    const dy = options.y - anchor.y * dh;
    const sx = frame * frameWidth;
    const rotation = options.rotation ?? 0;
    if (options.flip || rotation !== 0) {
      // Transform path: move to the anchor, rotate around it, mirror
      // when flipped, then draw the frame relative to the anchor.
      // Drawing relative to the anchor keeps the anchor fixed under
      // both mirroring and rotation for any anchor ratio.
      this.ctx.save();
      this.ctx.translate(options.x, options.y);
      if (rotation !== 0) this.ctx.rotate(rotation);
      if (options.flip) this.ctx.scale(-1, 1);
      this.ctx.drawImage(image, sx, 0, frameWidth, frameHeight, -anchor.x * dw, -anchor.y * dh, dw, dh);
      this.ctx.restore();
    } else {
      this.ctx.drawImage(image, sx, 0, frameWidth, frameHeight, dx, dy, dw, dh);
    }
  }

  /** Remove the canvas and stop listening for resizes. */
  destroy(): void {
    window.removeEventListener('resize', this.onResize);
    this.canvas.remove();
  }
}
