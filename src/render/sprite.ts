/**
 * Sprite renderer (docs/SPEC.md §2.4): the original strip pipeline
 * behind the {@link PetRenderer} interface. Each action is a
 * horizontal WebP strip; the current frame comes from the shared
 * {@link Animator} math, drawn through {@link drawSpriteFrame} — the
 * exact code path the pre-abstraction runtime used, so sprite pets
 * render bit for bit as before.
 */

import { resolveActionName } from '../assets/index';
import type { PetPack } from '../assets/index';
import { Animator } from './animator';
import { drawSpriteFrame } from './draw';
import type { PetDrawParams, PetRenderer } from './types';

export class SpritePetRenderer implements PetRenderer {
  private readonly pack: PetPack;
  private readonly animators = new Map<string, Animator>();

  constructor(pack: PetPack) {
    this.pack = pack;
  }

  resolveAction(action: string): string {
    return resolveActionName(this.pack.manifest, action);
  }

  draw(ctx: CanvasRenderingContext2D, params: PetDrawParams): void {
    const { manifest } = this.pack;
    const action = this.resolveAction(params.action);
    const image = this.pack.sprites.get(action);
    if (!image) return;
    let animator = this.animators.get(action);
    if (!animator) {
      animator = new Animator(manifest.actions[action]);
      this.animators.set(action, animator);
    }
    const frame = animator.frameAt(params.elapsedMs);
    drawSpriteFrame(ctx, image, manifest.frameWidth, manifest.frameHeight, manifest.anchor, frame, {
      x: params.x,
      y: params.y,
      scale: params.scale,
      flip: params.facing < 0,
      rotation: params.tilt,
    });
  }

  dispose(): void {
    this.animators.clear();
  }
}
