import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../src/assets/index';
import type { PetPack } from '../../src/assets/index';
import { VectorPetRenderer, createPetRenderer, vectorPose, vectorRasterPlan } from '../../src/render/index';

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

function fakeImage(naturalWidth = 384): HTMLImageElement {
  return { naturalWidth, naturalHeight: 96 } as unknown as HTMLImageElement;
}

function vectorPack(): PetPack {
  const manifest = parseManifest({
    id: 'vector-cat',
    name: 'Vector Cat',
    version: '0.1.0',
    author: 'page-pet',
    renderer: 'vector',
    frameWidth: 96,
    frameHeight: 96,
    anchor: { x: 0.5, y: 1 },
    actions: {
      idle: { sprite: 'sprites/idle.svg', frames: 2, fps: 2, loop: true, interruptible: true },
      walk: { sprite: 'sprites/walk.svg', frames: 4, fps: 8, loop: true, interruptible: true },
      fall: { sprite: 'sprites/fall.svg', frames: 1, fps: 6, loop: true, interruptible: false },
    },
  });
  return {
    manifest,
    sprites: new Map([
      ['idle', fakeImage(192)],
      ['walk', fakeImage(384)],
      ['fall', fakeImage(96)],
    ]),
    baseUrl: 'packs/vector-cat',
  };
}

interface FakeCanvas {
  width: number;
  height: number;
  ctx: ReturnType<typeof fakeCtx>;
  getContext: () => CanvasRenderingContext2D;
}

function fakeCanvasFactory(made: FakeCanvas[]): () => HTMLCanvasElement {
  return () => {
    const canvas: FakeCanvas = {
      width: 0,
      height: 0,
      ctx: fakeCtx(),
      getContext() {
        return this.ctx as unknown as CanvasRenderingContext2D;
      },
    };
    made.push(canvas);
    return canvas as unknown as HTMLCanvasElement;
  };
}

const baseParams = { facing: 1, tilt: 0, scale: 1, x: 200, y: 300 };

describe('vectorRasterPlan', () => {
  it('sizes the raster at frame size × dpr', () => {
    expect(vectorRasterPlan(96, 96, 4, 1)).toEqual({ scale: 1, width: 384, height: 96 });
    expect(vectorRasterPlan(96, 96, 4, 1.5)).toEqual({ scale: 1.5, width: 576, height: 144 });
  });

  it('caps the raster scale at 2× however high the dpr', () => {
    expect(vectorRasterPlan(96, 96, 2, 3)).toEqual({ scale: 2, width: 384, height: 192 });
    expect(vectorRasterPlan(96, 96, 2, 4)).toEqual({ scale: 2, width: 384, height: 192 });
  });
});

describe('vectorPose', () => {
  it('keeps the idle bob gentle and bounded', () => {
    for (const t of [0, 300, 850, 1700, 5000]) {
      const pose = vectorPose('idle', t);
      expect(Math.abs(pose.bobY)).toBeLessThanOrEqual(1.3);
      expect(pose.scaleY).toBeGreaterThanOrEqual(0.98);
      expect(pose.scaleY).toBeLessThanOrEqual(1.02);
    }
  });

  it('squashes while walking and leans while running', () => {
    // Walk squash runs at twice the step frequency: peak at t=45 ms.
    const walkScales = [0, 45, 90, 135].map((t) => vectorPose('walk', t).scaleY);
    expect(Math.max(...walkScales)).toBeGreaterThan(1.03);
    expect(vectorPose('run', 0).extraRotation).toBeGreaterThan(0);
    expect(vectorPose('walk', 120).bobY).toBeLessThanOrEqual(0);
  });

  it('wobbles while falling and stretches while dragged', () => {
    const rotations = [0, 75, 150, 225].map((t) => vectorPose('fall', t).extraRotation);
    expect(Math.max(...rotations)).toBeGreaterThan(0.1);
    expect(Math.min(...rotations)).toBeLessThan(-0.1);
    expect(vectorPose('dragged', 0).scaleY).toBeGreaterThan(1.05);
  });
});

describe('VectorPetRenderer', () => {
  it('is what createPetRenderer builds for a vector pack', () => {
    expect(createPetRenderer(vectorPack())).toBeInstanceOf(VectorPetRenderer);
  });

  it('rasterizes each strip once at dpr scale and draws frames from the raster', () => {
    const made: FakeCanvas[] = [];
    const renderer = new VectorPetRenderer(vectorPack(), {
      createCanvas: fakeCanvasFactory(made),
      dpr: 2,
    });
    const ctx = fakeCtx();
    renderer.draw(ctx, { ...baseParams, action: 'walk', elapsedMs: 0 });
    // One raster per action (idle/walk/fall), each at 2× frame size.
    expect(made).toHaveLength(3);
    const walkRaster = made.find((c) => c.width === 768);
    expect(walkRaster).toBeDefined();
    expect(walkRaster?.height).toBe(192);
    // The rasterization itself drew the source SVG exactly once per action.
    for (const canvas of made) {
      expect(canvas.ctx.calls.filter((c) => c.method === 'drawImage')).toHaveLength(1);
    }
    // Main draw: frame 0 of the walk raster (source rect scaled by 2).
    const draws = ctx.calls.filter((c) => c.method === 'drawImage');
    expect(draws).toHaveLength(1);
    expect(draws[0].args[0]).toBe(walkRaster);
    const [, sx, , sw] = draws[0].args as number[];
    expect([sx, sw]).toEqual([0, 192]);

    // A second draw reuses the rasters (no new canvases).
    renderer.draw(ctx, { ...baseParams, action: 'walk', elapsedMs: 125 });
    expect(made).toHaveLength(3);
    const draws2 = ctx.calls.filter((c) => c.method === 'drawImage');
    expect(draws2[1].args[1]).toBe(192); // frame 1 → sx = 1 × 96 × 2
  });

  it('falls back to the source SVG when rasterization is unavailable', () => {
    const pack = vectorPack();
    const renderer = new VectorPetRenderer(pack, {
      createCanvas: () => {
        throw new Error('no canvas here');
      },
      dpr: 2,
    });
    const ctx = fakeCtx();
    // The canvas factory throws: the renderer must contain that and
    // draw from the source image instead.
    expect(() => renderer.draw(ctx, { ...baseParams, action: 'idle', elapsedMs: 0 })).not.toThrow();
    const draws = ctx.calls.filter((c) => c.method === 'drawImage');
    expect(draws).toHaveLength(1);
    expect(draws[0].args[0]).toBe(pack.sprites.get('idle'));
  });
});
