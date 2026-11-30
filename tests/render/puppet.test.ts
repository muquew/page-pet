import { describe, expect, it } from 'vitest';
import { PUPPET_LAYERS, parseManifest } from '../../src/assets/index';
import type { PetPack, PuppetLayerName } from '../../src/assets/index';
import { PuppetAnimator, PuppetPetRenderer, createPetRenderer, puppetPoseGroup } from '../../src/render/index';

describe('puppetPoseGroup', () => {
  it('maps states to pose groups, skills to the skill pose, unknowns to idle', () => {
    expect(puppetPoseGroup('walk')).toBe('walk');
    expect(puppetPoseGroup('sleep')).toBe('sleep');
    expect(puppetPoseGroup('skill-sparkle')).toBe('skill');
    expect(puppetPoseGroup('dance')).toBe('idle');
  });
});

describe('PuppetAnimator poses', () => {
  it('breathes in idle: body scale oscillates gently', () => {
    const animator = new PuppetAnimator(() => 0.5);
    const scales = [0, 500, 1000, 1500].map((t) => animator.pose('idle', t).layers.body.scaleY);
    expect(Math.max(...scales)).toBeGreaterThan(1.01);
    expect(Math.min(...scales)).toBeLessThan(0.99);
  });

  it('swings the legs in opposite phases while walking', () => {
    const animator = new PuppetAnimator(() => 0.5);
    const pose = animator.pose('walk', 90); // quarter period
    expect(pose.layers.legL.rotation).toBeGreaterThan(0.4);
    expect(pose.layers.legR.rotation).toBeLessThan(-0.4);
    expect(pose.layers.legL.rotation).toBeCloseTo(-pose.layers.legR.rotation);
  });

  it('splays the limbs while falling', () => {
    const animator = new PuppetAnimator(() => 0.5);
    const pose = animator.pose('fall', 0);
    expect(pose.layers.legL.rotation).toBeLessThan(-0.8);
    expect(pose.layers.legR.rotation).toBeGreaterThan(0.8);
    expect(pose.layers.earL.rotation).toBeLessThan(0);
    expect(pose.layers.earR.rotation).toBeGreaterThan(0);
  });

  it('droops the head and shuts the eyes while sleeping', () => {
    const animator = new PuppetAnimator(() => 0.5);
    const pose = animator.pose('sleep', 0);
    expect(pose.layers.head.dy).toBe(7);
    expect(pose.eyesClosed).toBe(true);
    expect(pose.layers.eyeOpen.visible).toBe(false);
    expect(pose.layers.eyeClosed.visible).toBe(true);
  });

  it('stretches the body while dragged', () => {
    const animator = new PuppetAnimator(() => 0.5);
    expect(animator.pose('dragged', 0).layers.body.scaleY).toBeCloseTo(1.08);
  });

  it('blinks on its timer: eyes close briefly every few seconds', () => {
    // rng = 0 → first blink scheduled at 1200 ms, closed for 130 ms.
    const animator = new PuppetAnimator(() => 0);
    animator.update(1199);
    expect(animator.pose('idle', 0).eyesClosed).toBe(false);
    animator.update(1); // t = 1200: blink starts
    expect(animator.pose('idle', 0).eyesClosed).toBe(true);
    animator.update(129); // t = 1329: still inside the 130 ms window
    expect(animator.pose('idle', 0).eyesClosed).toBe(true);
    animator.update(1); // t = 1330: blink over
    expect(animator.pose('idle', 0).eyesClosed).toBe(false);
  });

  it('twitches an ear on its timer, overlaying any pose', () => {
    // rng = 0 → first twitch fires at 2500 ms on earR (alternation L→R).
    const animator = new PuppetAnimator(() => 0);
    const before = animator.pose('idle', 0).layers.earR.rotation;
    animator.update(2500); // twitch starts
    animator.update(60); // inside the 260 ms twitch window
    const during = animator.pose('idle', 0).layers.earR.rotation;
    expect(during).not.toBeCloseTo(before);
  });
});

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

function puppetPack(): PetPack {
  const manifest = parseManifest({
    id: 'puppet-cat',
    name: 'Puppet Cat',
    version: '0.1.0',
    author: 'page-pet',
    renderer: 'puppet',
    frameWidth: 96,
    frameHeight: 96,
    anchor: { x: 0.5, y: 1 },
    layers: {
      body: 'layers/body.webp',
      head: 'layers/head.webp',
      earL: 'layers/ear-l.webp',
      earR: 'layers/ear-r.webp',
      tail: 'layers/tail.webp',
      eyeOpen: 'layers/eye-open.webp',
      eyeClosed: 'layers/eye-closed.webp',
      legL: 'layers/leg-l.webp',
      legR: 'layers/leg-r.webp',
    },
    pivots: { head: { x: 48, y: 52 }, tail: { x: 70, y: 80 } },
  });
  const images = new Map<string, HTMLImageElement>();
  for (const name of PUPPET_LAYERS) {
    images.set(name, { layerName: name } as unknown as HTMLImageElement);
  }
  return { manifest, sprites: new Map(), layers: images, baseUrl: 'packs/puppet-cat' };
}

describe('PuppetPetRenderer', () => {
  it('is what createPetRenderer builds for a puppet pack', () => {
    expect(createPetRenderer(puppetPack())).toBeInstanceOf(PuppetPetRenderer);
  });

  it('draws the layers back-to-front, showing exactly one eye layer', () => {
    const pack = puppetPack();
    let now = 0;
    const renderer = new PuppetPetRenderer(pack, { rng: () => 0.99, now: () => now });
    const ctx = fakeCtx();
    renderer.draw(ctx, { action: 'idle', elapsedMs: 0, facing: 1, tilt: 0, scale: 1, x: 100, y: 200 });
    const drawn = ctx.calls
      .filter((c) => c.method === 'drawImage')
      .map((c) => (c.args[0] as unknown as { layerName: PuppetLayerName }).layerName);
    // eyeClosed is hidden outside a blink → 8 of the 9 layers, in order.
    expect(drawn).toEqual(PUPPET_LAYERS.filter((n) => n !== 'eyeClosed'));
    now += 16;
  });

  it('draws the closed-eye layer instead while sleeping', () => {
    const pack = puppetPack();
    const renderer = new PuppetPetRenderer(pack, { rng: () => 0.99, now: () => 0 });
    const ctx = fakeCtx();
    renderer.draw(ctx, { action: 'sleep', elapsedMs: 0, facing: 1, tilt: 0, scale: 1, x: 100, y: 200 });
    const drawn = ctx.calls
      .filter((c) => c.method === 'drawImage')
      .map((c) => (c.args[0] as unknown as { layerName: PuppetLayerName }).layerName);
    expect(drawn).toContain('eyeClosed');
    expect(drawn).not.toContain('eyeOpen');
  });
});
