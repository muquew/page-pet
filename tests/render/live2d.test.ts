import { describe, expect, it, vi } from 'vitest';
import { PetPackError, parseManifest } from '../../src/assets/index';
import type { PetPack } from '../../src/assets/index';
import {
  DEFAULT_LIVE2D_CORE_URL,
  Live2dPetRenderer,
  live2dMotionGroup,
  prepareLive2dPet,
} from '../../src/render/index';
import type { Live2dModelHandle } from '../../src/render/index';

function live2dPack(): PetPack {
  const manifest = parseManifest({
    id: 'live2d-cat',
    name: 'Live2D Cat',
    version: '0.1.0',
    author: 'page-pet',
    renderer: 'live2d',
    model: 'model/live2d-cat.model3.json',
    frameWidth: 220,
    frameHeight: 260,
    anchor: { x: 0.5, y: 1 },
  });
  return { manifest, sprites: new Map(), baseUrl: 'packs/live2d-cat' };
}

function fakeHandle(): Live2dModelHandle & {
  motions: string[];
  params: Array<[string, number]>;
  renders: number;
  disposed: boolean;
} {
  return {
    motions: [],
    params: [],
    renders: 0,
    disposed: false,
    startMotion(group: string) {
      this.motions.push(group);
    },
    setParameterValueById(id: string, value: number) {
      this.params.push([id, value]);
    },
    update() {},
    render() {
      this.renders++;
    },
    dispose() {
      this.disposed = true;
    },
  };
}

const okCore = async (): Promise<unknown> => ({ fake: 'cubism-core' });

describe('prepareLive2dPet (the runtime seam)', () => {
  it('wires the factory with the loaded core and the resolved model URL', async () => {
    const pack = live2dPack();
    const handle = fakeHandle();
    const seen: unknown[] = [];
    const prepared = await prepareLive2dPet(pack, {
      coreUrl: 'https://example.com/core.js',
      deps: {
        loadCore: async (url) => {
          seen.push(url);
          return okCore();
        },
        factory: async (core, modelUrl) => {
          seen.push(core, modelUrl);
          return handle;
        },
      },
    });
    expect(prepared).toBe(handle);
    expect(pack.live2d).toBe(handle);
    expect(seen[0]).toBe('https://example.com/core.js');
    expect(seen[2]).toBe('packs/live2d-cat/model/live2d-cat.model3.json');
  });

  it('uses the default core URL when none is configured', async () => {
    let usedUrl = '';
    await prepareLive2dPet(live2dPack(), {
      deps: {
        loadCore: async (url) => {
          usedUrl = url;
          return okCore();
        },
        factory: () => fakeHandle(),
      },
    });
    expect(usedUrl).toBe(DEFAULT_LIVE2D_CORE_URL);
  });

  it('rejects when no runtime factory is registered anywhere', async () => {
    await expect(
      prepareLive2dPet(live2dPack(), { deps: { loadCore: okCore, window: {} as never } }),
    ).rejects.toThrow(PetPackError);
    await expect(
      prepareLive2dPet(live2dPack(), { deps: { loadCore: okCore, window: {} as never } }),
    ).rejects.toThrow(/runtime unavailable/);
  });

  it('rejects when the core script fails to load', async () => {
    await expect(
      prepareLive2dPet(live2dPack(), {
        deps: {
          loadCore: async () => {
            throw new PetPackError('failed to load live2d core script');
          },
          factory: () => fakeHandle(),
        },
      }),
    ).rejects.toThrow(/core/);
  });

  it('rejects when the factory declines the model', async () => {
    await expect(
      prepareLive2dPet(live2dPack(), {
        deps: { loadCore: okCore, factory: () => null },
      }),
    ).rejects.toThrow(/declined/);
  });

  it('rejects for a pack that is not a live2d pack', async () => {
    const pack = live2dPack();
    pack.manifest = parseManifest({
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
    await expect(prepareLive2dPet(pack, { deps: { loadCore: okCore, factory: () => fakeHandle() } }))
      .rejects.toThrow(PetPackError);
  });
});

describe('live2dMotionGroup', () => {
  it('maps actions to the conventional Cubism motion groups', () => {
    expect(live2dMotionGroup('idle')).toBe('Idle');
    expect(live2dMotionGroup('sleep')).toBe('Idle');
    expect(live2dMotionGroup('walk')).toBe('Walk');
    expect(live2dMotionGroup('fall')).toBe('Fall');
    expect(live2dMotionGroup('skill-thunder')).toBe('Tap');
    expect(live2dMotionGroup('something-else')).toBe('Idle');
  });
});

describe('Live2dPetRenderer', () => {
  const params = { elapsedMs: 0, facing: 1, tilt: 0, scale: 1, x: 10, y: 20 };
  const ctx = null as unknown as CanvasRenderingContext2D;

  it('starts the idle motion, renders each frame and disposes the handle', () => {
    const pack = live2dPack();
    const handle = fakeHandle();
    pack.live2d = handle;
    let now = 0;
    const renderer = new Live2dPetRenderer(pack, { rng: () => 0.5, now: () => now });
    renderer.draw(ctx, { ...params, action: 'idle' });
    now += 16;
    renderer.draw(ctx, { ...params, action: 'walk' });
    expect(handle.motions).toEqual(['Idle', 'Walk']);
    expect(handle.renders).toBe(2);
    renderer.dispose();
    expect(handle.disposed).toBe(true);
  });

  it('keeps the eyes shut while sleeping via the standard eye parameters', () => {
    const pack = live2dPack();
    const handle = fakeHandle();
    pack.live2d = handle;
    const renderer = new Live2dPetRenderer(pack, { rng: () => 0.5, now: () => 0 });
    renderer.draw(ctx, { ...params, action: 'sleep' });
    expect(handle.params).toContainEqual(['ParamEyeLOpen', 0]);
    expect(handle.params).toContainEqual(['ParamEyeROpen', 0]);
  });

  it('blinks over time: eye parameters dip and recover', () => {
    const pack = live2dPack();
    const handle = fakeHandle();
    pack.live2d = handle;
    // rng = 0 → first blink scheduled at 1400 ms, 120 ms long; the
    // blink starts on the frame that crosses the schedule, so the
    // eyes are fully closed 60 ms after that frame.
    let now = 0;
    const renderer = new Live2dPetRenderer(pack, { rng: () => 0, now: () => now });
    renderer.draw(ctx, { ...params, action: 'idle' });
    now = 1460; // this frame starts the blink (eyes still open)
    renderer.draw(ctx, { ...params, action: 'idle' });
    now = 1520; // mid-blink → fully closed
    renderer.draw(ctx, { ...params, action: 'idle' });
    const eyeValues = handle.params.filter(([id]) => id === 'ParamEyeLOpen').map(([, v]) => v);
    expect(eyeValues[0]).toBe(1);
    expect(eyeValues[eyeValues.length - 1]).toBe(0);
  });

  it('draws nothing and warns when the pack was never prepared', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const renderer = new Live2dPetRenderer(live2dPack());
    expect(() => renderer.draw(ctx, { ...params, action: 'idle' })).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
