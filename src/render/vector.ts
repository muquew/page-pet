/**
 * Vector renderer (docs/SPEC.md §2.6): action strips are SVG files
 * instead of raster WebP. Each strip is rasterized ONCE per action
 * into an offscreen canvas at frame size × devicePixelRatio (capped
 * at 2), then drawn like a sprite strip — plus procedural life on
 * top: a gentle breathing bob, squash-and-stretch while walking, a
 * forward lean at a run and a wobble while falling, so even a
 * single-frame vector pet feels alive.
 *
 * If offscreen rasterization is unavailable (no 2d context), drawing
 * falls back to the source SVG images directly.
 */

import { resolveActionName } from '../assets/index';
import type { PetPack } from '../assets/index';
import { Animator } from './animator';
import type { PetDrawParams, PetRenderer } from './types';

/** Injectable seams for tests (canvas creation, device pixel ratio). */
export interface VectorRendererDeps {
  createCanvas?: () => HTMLCanvasElement;
  dpr?: number;
}

/** Raster size plan for one action strip. */
export interface VectorRasterPlan {
  /** Source-side pixels per frame pixel. */
  scale: number;
  width: number;
  height: number;
}

/**
 * The rasterization plan: the whole strip at frame size × dpr,
 * with dpr capped at 2 (beyond that the bytes buy nothing).
 */
export function vectorRasterPlan(
  frameWidth: number,
  frameHeight: number,
  frames: number,
  dpr: number,
): VectorRasterPlan {
  const scale = Math.min(Math.max(dpr || 1, 0.25), 2);
  return {
    scale,
    width: Math.max(1, Math.round(frameWidth * frames * scale)),
    height: Math.max(1, Math.round(frameHeight * scale)),
  };
}

/** Procedural-life offsets for the vector renderer, in frame pixels. */
export interface VectorPose {
  /** Vertical bob offset (frame px, negative = up). */
  bobY: number;
  scaleX: number;
  scaleY: number;
  /** Extra rotation in radians, added to the scroll tilt. */
  extraRotation: number;
}

const TAU = Math.PI * 2;

/**
 * Pose for a vector pet at `elapsedMs` into `action`. Pure and
 * bounded: bob stays within a few px, squash within ±7%, so a static
 * image reads as breathing/moving without distorting.
 */
export function vectorPose(action: string, elapsedMs: number): VectorPose {
  const t = Math.max(0, elapsedMs);
  switch (action) {
    case 'sleep':
      return {
        bobY: Math.sin((t * TAU) / 2600) * 1.6,
        scaleX: 1,
        scaleY: 1 + Math.sin((t * TAU) / 2600) * 0.02,
        extraRotation: 0,
      };
    case 'walk': {
      const phase = (t * TAU) / 360;
      return {
        bobY: -Math.abs(Math.sin(phase)) * 2.5,
        scaleX: 1 - Math.sin(phase * 2) * 0.03,
        scaleY: 1 + Math.sin(phase * 2) * 0.05,
        extraRotation: 0,
      };
    }
    case 'run': {
      const phase = (t * TAU) / 240;
      return {
        bobY: -Math.abs(Math.sin(phase)) * 3.5,
        scaleX: 1 - Math.sin(phase * 2) * 0.04,
        scaleY: 1 + Math.sin(phase * 2) * 0.07,
        extraRotation: 0.07,
      };
    }
    case 'fall':
      return {
        bobY: 0,
        scaleX: 1,
        scaleY: 1.04,
        extraRotation: Math.sin((t * TAU) / 300) * 0.12,
      };
    case 'dragged':
      return { bobY: 0, scaleX: 0.96, scaleY: 1.08, extraRotation: 0.05 };
    case 'react':
      return {
        bobY: -Math.sin(Math.min(t / 320, 1) * Math.PI) * 6,
        scaleX: 1,
        scaleY: 1,
        extraRotation: 0,
      };
    default:
      // idle and everything else: a slow breathing bob.
      return {
        bobY: Math.sin((t * TAU) / 1700) * 1.3,
        scaleX: 1,
        scaleY: 1 + Math.sin((t * TAU) / 1700) * 0.015,
        extraRotation: 0,
      };
  }
}

interface VectorSource {
  image: CanvasImageSource;
  /** Source-side pixels per frame pixel. */
  sourceScale: number;
}

export class VectorPetRenderer implements PetRenderer {
  private readonly pack: PetPack;
  private readonly deps: VectorRendererDeps;
  private readonly animators = new Map<string, Animator>();
  private rasters: Map<string, HTMLCanvasElement> | null = null;
  private rasterScale = 1;
  private rasterFailed = false;

  constructor(pack: PetPack, deps: VectorRendererDeps = {}) {
    this.pack = pack;
    this.deps = deps;
  }

  resolveAction(action: string): string {
    return resolveActionName(this.pack.manifest, action);
  }

  /** Build the per-action raster canvases once; false when unavailable. */
  private ensureRasters(): boolean {
    if (this.rasters) return true;
    if (this.rasterFailed) return false;
    const { manifest } = this.pack;
    const createCanvas =
      this.deps.createCanvas ?? ((): HTMLCanvasElement => document.createElement('canvas'));
    const dpr =
      this.deps.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const rasters = new Map<string, HTMLCanvasElement>();
    let scale = 1;
    for (const [action, def] of Object.entries(manifest.actions)) {
      const img = this.pack.sprites.get(action);
      if (!img) continue;
      const plan = vectorRasterPlan(manifest.frameWidth, manifest.frameHeight, def.frames, dpr);
      scale = plan.scale;
      let cctx: CanvasRenderingContext2D | null;
      try {
        const canvas = createCanvas();
        canvas.width = plan.width;
        canvas.height = plan.height;
        cctx = canvas.getContext('2d');
        if (cctx) {
          cctx.drawImage(img, 0, 0, plan.width, plan.height);
          rasters.set(action, canvas);
        }
      } catch {
        cctx = null;
      }
      if (!cctx) {
        // Rasterization unavailable (no 2d context / no canvas):
        // drawing falls back to the source SVG images.
        this.rasterFailed = true;
        return false;
      }
    }
    this.rasters = rasters;
    this.rasterScale = scale;
    return true;
  }

  private sourceFor(action: string): VectorSource | null {
    const { manifest } = this.pack;
    if (this.ensureRasters()) {
      const canvas = this.rasters?.get(action);
      if (canvas) return { image: canvas, sourceScale: this.rasterScale };
    }
    const img = this.pack.sprites.get(action);
    if (!img) return null;
    const frames = manifest.actions[action]?.frames ?? 1;
    const natural = (img as HTMLImageElement).naturalWidth ?? 0;
    const sourceScale = natural > 0 ? natural / (frames * manifest.frameWidth) : 1;
    return { image: img, sourceScale };
  }

  draw(ctx: CanvasRenderingContext2D, params: PetDrawParams): void {
    const { manifest } = this.pack;
    const action = this.resolveAction(params.action);
    const source = this.sourceFor(action);
    if (!source) return;
    let animator = this.animators.get(action);
    if (!animator) {
      animator = new Animator(manifest.actions[action]);
      this.animators.set(action, animator);
    }
    const frame = animator.frameAt(params.elapsedMs);
    const pose = vectorPose(action, params.elapsedMs);
    const { frameWidth, frameHeight, anchor } = manifest;
    const s = source.sourceScale;

    ctx.save();
    ctx.translate(params.x, params.y + pose.bobY * params.scale);
    ctx.rotate(params.tilt + pose.extraRotation);
    if (params.facing < 0) ctx.scale(-1, 1);
    ctx.scale(params.scale * pose.scaleX, params.scale * pose.scaleY);
    ctx.drawImage(
      source.image,
      frame * frameWidth * s,
      0,
      frameWidth * s,
      frameHeight * s,
      -anchor.x * frameWidth,
      -anchor.y * frameHeight,
      frameWidth,
      frameHeight,
    );
    ctx.restore();
  }

  dispose(): void {
    this.animators.clear();
    this.rasters = null;
  }
}
