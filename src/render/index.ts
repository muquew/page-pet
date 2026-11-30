/**
 * Rendering subsystem (docs/DESIGN.md §4, docs/SPEC.md §2).
 *
 * One full-viewport canvas inside the overlay (the {@link Renderer});
 * the pets and skill effects share it so coordinates line up. What a
 * pet LOOKS like is a {@link PetRenderer} chosen by the pack's
 * `renderer` field — sprite strips, SVG strips, layered puppets or a
 * Live2D model — created per pet by {@link createPetRenderer}.
 */

import type { PetPack } from '../assets/index';
import { drawSpriteFrame } from './draw';
import { Live2dPetRenderer } from './live2d';
import { PuppetPetRenderer } from './puppet';
import { SpritePetRenderer } from './sprite';
import type { PetRenderer } from './types';
import { VectorPetRenderer } from './vector';

export { Animator } from './animator';
export { drawSpriteFrame } from './draw';
export type { DrawSpriteOptions } from './draw';
export {
  DEFAULT_LIVE2D_CORE_URL,
  Live2dPetRenderer,
  live2dMotionGroup,
  loadLive2dCore,
  prepareLive2dPet,
} from './live2d';
export type {
  Live2dDeps,
  Live2dModelHandle,
  Live2dRenderTransform,
  Live2dRuntimeFactory,
  Live2dWindow,
  PrepareLive2dOptions,
} from './live2d';
export { PuppetAnimator, PuppetPetRenderer, puppetPoseGroup } from './puppet';
export type { LayerTransform, PuppetPose, PuppetRendererDeps } from './puppet';
export { SpritePetRenderer } from './sprite';
export type { PetDrawParams, PetRenderer } from './types';
export { VectorPetRenderer, vectorPose, vectorRasterPlan } from './vector';
export type { VectorPose, VectorRasterPlan, VectorRendererDeps } from './vector';

/** Dependencies forwarded to the per-kind renderers (test seams). */
export interface PetRendererDeps {
  vector?: import('./vector').VectorRendererDeps;
  puppet?: import('./puppet').PuppetRendererDeps;
}

/**
 * Create the renderer for one loaded pack, per its manifest's
 * `renderer` field. Live2D packs must have been prepared first
 * (`prepareLive2dPet`, called during pack loading); an unprepared
 * live2d pack yields a renderer that draws nothing.
 */
export function createPetRenderer(pack: PetPack, deps: PetRendererDeps = {}): PetRenderer {
  switch (pack.manifest.renderer) {
    case 'vector':
      return new VectorPetRenderer(pack, deps.vector);
    case 'puppet':
      return new PuppetPetRenderer(pack, deps.puppet);
    case 'live2d':
      return new Live2dPetRenderer(pack);
    case 'sprite':
    default:
      return new SpritePetRenderer(pack);
  }
}

/**
 * Owns the overlay canvas: sizing (DPR-aware), clearing, and drawing
 * one sprite frame with anchor-point positioning.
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
    options: import('./draw').DrawSpriteOptions,
  ): void {
    drawSpriteFrame(this.ctx, image, frameWidth, frameHeight, anchor, frame, options);
  }

  /** Remove the canvas and stop listening for resizes. */
  destroy(): void {
    window.removeEventListener('resize', this.onResize);
    this.canvas.remove();
  }
}
