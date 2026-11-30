import { describe, expect, it, vi } from 'vitest';
import { PetController } from '../../src/core/index';
import type {
  ElementKind,
  Rect,
  ResolvedSurface,
  SurfaceWorld,
} from '../../src/sensing/index';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BOUNDS = () => ({ minX: 10, maxX: 790, groundY: 600, minY: 96 });
const FRAME_MS = 16;

interface FakeSurface {
  id: number;
  kind: ElementKind;
  x1: number;
  x2: number;
  top: number;
  bottom: number;
  climbable: boolean;
}

/** A SurfaceWorld over a mutable list of fake platforms. */
class FakeWorld implements SurfaceWorld {
  surfaces: FakeSurface[] = [];
  floorTop = 600;

  private resolve(s: FakeSurface): ResolvedSurface {
    return {
      elementId: s.id,
      kind: s.kind,
      el: null,
      top: s.top,
      x1: s.x1,
      x2: s.x2,
      bottom: s.bottom,
      climbable: s.climbable,
    };
  }

  private floor(): ResolvedSurface {
    return {
      elementId: null,
      kind: 'floor',
      el: null,
      top: this.floorTop,
      x1: 0,
      x2: 800,
      bottom: this.floorTop,
      climbable: false,
    };
  }

  surfaceBelow(x: number, y: number): ResolvedSurface {
    let best: FakeSurface | null = null;
    for (const s of this.surfaces) {
      if (x < s.x1 || x > s.x2) continue;
      if (s.top < y - 2) continue;
      if (!best || s.top < best.top) best = s;
    }
    return best ? this.resolve(best) : this.floor();
  }

  surfaceForElement(elementId: number): ResolvedSurface | null {
    const found = this.surfaces.find((s) => s.id === elementId);
    return found ? this.resolve(found) : null;
  }

  surfacesInRect(rect: Rect): ResolvedSurface[] {
    return this.surfaces
      .filter(
        (s) =>
          s.x1 < rect.x + rect.width &&
          s.x2 > rect.x &&
          s.top < rect.y + rect.height &&
          s.bottom > rect.y,
      )
      .map((s) => this.resolve(s));
  }

  platforms(): ResolvedSurface[] {
    return this.surfaces.filter((s) => s.climbable).map((s) => this.resolve(s));
  }
}

function stepUntil(controller: PetController, done: () => boolean, maxSteps = 60000): void {
  for (let i = 0; i < maxSteps && !done(); i++) {
    controller.update(FRAME_MS);
  }
}

function step(controller: PetController, seconds: number): void {
  const steps = Math.round((seconds * 1000) / FRAME_MS);
  for (let i = 0; i < steps; i++) controller.update(FRAME_MS);
}

describe('PetController vitals', () => {
  it('getState reports state, meters and the resolved personality', () => {
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(11),
    });
    const state = controller.getState();
    expect(state.mood).toBe(70);
    expect(state.energy).toBe(90);
    expect(state.personality).toEqual({
      activity: 0.5,
      curiosity: 0.5,
      sleepiness: 0.5,
      bravery: 0.5,
    });
    expect(typeof state.state).toBe('string');

    const lazy = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(11),
      personality: 'lazy',
    });
    expect(lazy.getState().personality.sleepiness).toBe(0.9);
    expect(lazy.getState().personality.activity).toBe(0.2);

    const custom = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(11),
      personality: { bravery: 0.9 },
    });
    expect(custom.getState().personality.bravery).toBe(0.9);
    expect(custom.getState().personality.activity).toBe(0.5);
  });

  it('drains energy much faster while running than while idling', () => {
    const runner = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(21),
    });
    const idler = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(21),
    });
    // Keep one pet running and the other idling for 10 simulated seconds.
    for (let i = 0; i < Math.round(10_000 / FRAME_MS); i++) {
      if (runner.state !== 'run') runner.doAction('run');
      runner.update(FRAME_MS);
      if (idler.state !== 'idle') idler.doAction('idle');
      idler.update(FRAME_MS);
    }
    expect(runner.getState().energy).toBeLessThan(idler.getState().energy - 10);
  });

  it('restores energy while sleeping', () => {
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(11),
    });
    controller.vitals.energy = 20;
    controller.doAction('sleep');
    expect(controller.state).toBe('sleep');
    step(controller, 8);
    expect(controller.getState().energy).toBeGreaterThan(70);
  });

  it('forces sleep at the next decision point when energy is empty', () => {
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(11),
    });
    controller.vitals.energy = 0;
    stepUntil(controller, () => controller.state === 'sleep', 5000);
    expect(controller.state).toBe('sleep');
  });

  it('raises mood when the pet is clicked', () => {
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(11),
    });
    const before = controller.getState().mood;
    controller.click();
    expect(controller.getState().mood).toBeGreaterThanOrEqual(before + 4);
  });

  it('rewards a gentle play session and punishes a hard throw', () => {
    const gentle = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(11),
    });
    gentle.grab({ x: 400, y: 600 });
    gentle.dragTo({ x: 420, y: 400 });
    step(gentle, 0.6); // held long enough to count as play
    const beforeGentle = gentle.getState().mood;
    gentle.release(50, 0);
    expect(gentle.getState().mood).toBeGreaterThanOrEqual(beforeGentle + 3);

    const rough = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(11),
    });
    rough.grab({ x: 400, y: 600 });
    rough.dragTo({ x: 400, y: 300 });
    step(rough, 0.5);
    const beforeRough = rough.getState().mood;
    rough.release(1500, 0);
    expect(rough.getState().mood).toBeLessThanOrEqual(beforeRough - 6);
  });

  it('drops mood after a long fall', () => {
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(11),
    });
    controller.grab({ x: 400, y: 600 });
    controller.dragTo({ x: 400, y: 100 });
    // Only a few frames: enough to rise most of the way, too quick to
    // count as a play session.
    for (let i = 0; i < 10; i++) controller.update(FRAME_MS);
    expect(controller.body.y).toBeLessThan(200);
    const before = controller.getState().mood;
    controller.release(0, 0);
    stepUntil(controller, () => controller.state === 'react');
    expect(controller.getState().mood).toBeLessThanOrEqual(before - 4);
  });

  it('seeks the user\u2019s cursor when mood is low', () => {
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 200, y: 600 },
      rng: mulberry32(13),
      lastPointer: () => ({ x: 650, y: 600 }),
    });
    controller.vitals.mood = 10;
    stepUntil(
      controller,
      () => controller.state === 'react' && Math.abs(controller.body.x - 650) < 40,
      30000,
    );
    expect(controller.state).toBe('react');
    expect(Math.abs(controller.body.x - 650)).toBeLessThan(40);
  });
});

describe('PetController memory hooks', () => {
  const CARD_A: FakeSurface = {
    id: 1,
    kind: 'card',
    x1: 100,
    x2: 300,
    top: 400,
    bottom: 600,
    climbable: true,
  };
  const CARD_B: FakeSurface = {
    id: 2,
    kind: 'card',
    x1: 500,
    x2: 700,
    top: 400,
    bottom: 600,
    climbable: true,
  };

  it('fires onStand when the pet starts standing on an element', () => {
    const world = new FakeWorld();
    world.surfaces.push({ ...CARD_A });
    const onStand = vi.fn();
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 200, y: 100 },
      rng: mulberry32(11),
      world,
      size: { width: 96, height: 96 },
      onStand,
    });
    stepUntil(controller, () => controller.standingSurfaceId === 1);
    expect(onStand).toHaveBeenCalledTimes(1);
    expect(onStand).toHaveBeenCalledWith(1);

    // Drop it on the floor and back onto the card: a second visit.
    controller.grab({ x: 200, y: 400 });
    controller.dragTo({ x: 600, y: 300 });
    step(controller, 0.3);
    controller.release(0, 0);
    stepUntil(controller, () => controller.state === 'react' && controller.body.y === 600);
    controller.grab({ x: 600, y: 600 });
    controller.dragTo({ x: 200, y: 200 });
    step(controller, 0.3);
    controller.release(0, 0);
    stepUntil(controller, () => controller.standingSurfaceId === 1);
    expect(onStand).toHaveBeenCalledTimes(2);
  });

  it('makes the cross-platform trip for a favorite element', () => {
    const world = new FakeWorld();
    world.surfaces.push({ ...CARD_A }, { ...CARD_B });
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 200, y: 100 },
      rng: mulberry32(11),
      world,
      size: { width: 96, height: 96 },
    });
    stepUntil(controller, () => controller.standingSurfaceId === 1);
    controller.watch({ x: 600, surfaceId: 2, favorite: true });
    stepUntil(controller, () => controller.standingSurfaceId === 2, 60000);
    expect(controller.standingSurfaceId).toBe(2);
    // …and it reacts on arrival, as a watch should.
    stepUntil(controller, () => controller.state === 'react', 5000);
    expect(controller.state).toBe('react');
  });

  it('does not make the cross-platform trip for a non-favorite', () => {
    const world = new FakeWorld();
    world.surfaces.push({ ...CARD_A }, { ...CARD_B });
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 200, y: 100 },
      rng: mulberry32(11),
      world,
      size: { width: 96, height: 96 },
    });
    stepUntil(controller, () => controller.standingSurfaceId === 1);
    controller.watch({ x: 600, surfaceId: 2 });
    // It just reacts where it stands.
    expect(controller.state).toBe('react');
    step(controller, 1);
    expect(controller.standingSurfaceId).toBe(1);
  });

  it('bravery gates watch climbs: a shy pet will not climb a tall element', () => {
    const world = new FakeWorld();
    world.surfaces.push({
      id: 1,
      kind: 'card',
      x1: 300,
      x2: 500,
      top: 150,
      bottom: 600,
      climbable: true,
    });
    const shy = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(11),
      world,
      size: { width: 96, height: 96 },
      personality: { bravery: 0 },
    });
    shy.watch({ x: 400, surfaceId: 1 });
    expect(shy.state).toBe('react'); // reacts in place instead
    step(shy, 3);
    expect(shy.standingSurfaceId).toBeNull();

    const bold = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(11),
      world,
      size: { width: 96, height: 96 },
      personality: { bravery: 1 },
    });
    bold.watch({ x: 400, surfaceId: 1 });
    stepUntil(bold, () => bold.standingSurfaceId === 1, 60000);
    expect(bold.standingSurfaceId).toBe(1);
  });

  it('revisits the favorite spot when the runtime offers it', () => {
    const world = new FakeWorld();
    world.surfaces.push({ ...CARD_B });
    let spotAvailable = false;
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 200, y: 600 },
      rng: mulberry32(17),
      world,
      size: { width: 96, height: 96 },
      favoriteSpot: () => (spotAvailable ? { x: 600, surfaceId: 2 } : null),
    });
    spotAvailable = true;
    stepUntil(controller, () => controller.standingSurfaceId === 2, 60000);
    expect(controller.standingSurfaceId).toBe(2);
  });
});
