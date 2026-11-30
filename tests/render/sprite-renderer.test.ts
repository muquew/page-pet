import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../src/assets/index';
import type { PetPack } from '../../src/assets/index';
import { SpritePetRenderer, createPetRenderer } from '../../src/render/index';

/** A recording 2D context: captures every call the renderer makes. */
function fakeCtx() {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const record =
    (method: string) =>
    (...args: unknown[]): void => {
      calls.push({ method, args });
    };
  const ctx = {
    calls,
    save: record('save'),
    restore: record('restore'),
    translate: record('translate'),
    rotate: record('rotate'),
    scale: record('scale'),
    drawImage: record('drawImage'),
  };
  return ctx as unknown as CanvasRenderingContext2D & {
    calls: Array<{ method: string; args: unknown[] }>;
  };
}

function fakeImage(): HTMLImageElement {
  return { naturalWidth: 384, naturalHeight: 96 } as unknown as HTMLImageElement;
}

function spritePack(): PetPack {
  const manifest = parseManifest({
    id: 'default-cat',
    name: 'Default Cat',
    version: '0.1.0',
    author: 'page-pet',
    frameWidth: 96,
    frameHeight: 96,
    anchor: { x: 0.5, y: 1 },
    actions: {
      idle: { sprite: 'sprites/idle.webp', frames: 4, fps: 4, loop: true, interruptible: true },
      walk: { sprite: 'sprites/walk.webp', frames: 4, fps: 8, loop: true, interruptible: true },
      fall: { sprite: 'sprites/fall.webp', frames: 2, fps: 6, loop: true, interruptible: false },
    },
  });
  return {
    manifest,
    sprites: new Map([
      ['idle', fakeImage()],
      ['walk', fakeImage()],
      ['fall', fakeImage()],
    ]),
    baseUrl: 'packs/default-cat',
  };
}

const baseParams = { elapsedMs: 0, facing: 1, tilt: 0, scale: 1, x: 200, y: 300 };

describe('SpritePetRenderer', () => {
  it('is what createPetRenderer builds for a sprite pack', () => {
    expect(createPetRenderer(spritePack())).toBeInstanceOf(SpritePetRenderer);
  });

  it('resolves missing actions to idle (SPEC §2.5 fallback)', () => {
    const renderer = new SpritePetRenderer(spritePack());
    expect(renderer.resolveAction('sleep')).toBe('idle');
    expect(renderer.resolveAction('walk')).toBe('walk');
  });

  it('draws the frame for the elapsed time at the anchor position', () => {
    const renderer = new SpritePetRenderer(spritePack());
    const ctx = fakeCtx();
    // idle runs at 4 fps → 250 ms per frame; 300 ms in = frame 1.
    renderer.draw(ctx, { ...baseParams, action: 'idle', elapsedMs: 300 });
    const draws = ctx.calls.filter((c) => c.method === 'drawImage');
    expect(draws).toHaveLength(1);
    const [, sx, sy, sw, sh, dx, dy, dw, dh] = draws[0].args as number[];
    expect([sx, sy, sw, sh]).toEqual([96, 0, 96, 96]);
    // Anchor (0.5, 1) at (200, 300): dx = 200 - 48, dy = 300 - 96.
    expect([dx, dy, dw, dh]).toEqual([152, 204, 96, 96]);
  });

  it('uses the transform path (mirror) when facing left', () => {
    const renderer = new SpritePetRenderer(spritePack());
    const ctx = fakeCtx();
    renderer.draw(ctx, { ...baseParams, action: 'walk', facing: -1 });
    const methods = ctx.calls.map((c) => c.method);
    expect(methods).toContain('save');
    expect(methods).toContain('restore');
    const scaleCall = ctx.calls.find((c) => c.method === 'scale');
    expect(scaleCall?.args).toEqual([-1, 1]);
  });

  it('draws nothing for an action whose sprite failed to load', () => {
    const pack = spritePack();
    pack.sprites.delete('fall');
    const renderer = new SpritePetRenderer(pack);
    const ctx = fakeCtx();
    renderer.draw(ctx, { ...baseParams, action: 'fall' });
    expect(ctx.calls.filter((c) => c.method === 'drawImage')).toHaveLength(0);
  });
});
