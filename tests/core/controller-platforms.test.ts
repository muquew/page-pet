import { describe, expect, it } from 'vitest';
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

function makeController(world: FakeWorld, start: { x: number; y: number }): PetController {
  return new PetController({
    bounds: BOUNDS,
    start,
    rng: mulberry32(11),
    world,
    size: { width: 96, height: 96 },
  });
}

const CARD: FakeSurface = { id: 1, kind: 'card', x1: 300, x2: 500, top: 400, bottom: 600, climbable: true };

describe('PetController with page sensing', () => {
  it('falls onto a platform and stands on its top edge', () => {
    const world = new FakeWorld();
    world.surfaces.push({ ...CARD });
    const controller = makeController(world, { x: 400, y: 100 });
    expect(controller.state).toBe('fall');

    stepUntil(controller, () => controller.state === 'react');
    expect(controller.body.y).toBe(400);
    expect(controller.body.grounded).toBe(true);
    expect(controller.standingSurfaceId).toBe(1);
  });

  it('walks off the platform edge and falls back to the floor', () => {
    const world = new FakeWorld();
    world.surfaces.push({ ...CARD });
    const controller = makeController(world, { x: 400, y: 100 });
    stepUntil(controller, () => controller.standingSurfaceId === 1 && controller.state === 'react');
    expect(controller.body.y).toBe(400);

    // Decisions confine walks to the platform, but the leave-platform
    // roll eventually sends it off an edge.
    stepUntil(
      controller,
      () => controller.body.grounded && controller.body.y === 600 && controller.standingSurfaceId === null,
    );
    expect(controller.body.y).toBe(600);
    expect(controller.standingSurfaceId).toBeNull();
  });

  it('follows its element when the element top moves', () => {
    const world = new FakeWorld();
    const card = { ...CARD };
    world.surfaces.push(card);
    const controller = makeController(world, { x: 400, y: 100 });
    stepUntil(controller, () => controller.state === 'react');
    expect(controller.body.y).toBe(400);

    card.top = 340;
    for (let i = 0; i < 5; i++) controller.update(FRAME_MS);
    expect(controller.body.y).toBe(340);

    card.top = 470;
    for (let i = 0; i < 5; i++) controller.update(FRAME_MS);
    expect(controller.body.y).toBe(470);
  });

  it('falls when the element it stands on is removed', () => {
    const world = new FakeWorld();
    world.surfaces.push({ ...CARD });
    const controller = makeController(world, { x: 400, y: 100 });
    stepUntil(controller, () => controller.state === 'react');
    expect(controller.standingSurfaceId).toBe(1);

    world.surfaces = [];
    stepUntil(
      controller,
      () => controller.body.grounded && controller.body.y === 600,
    );
    expect(controller.body.y).toBe(600);
    expect(controller.standingSurfaceId).toBeNull();
  });

  it('lands on a platform when dropped onto it', () => {
    const world = new FakeWorld();
    world.surfaces.push({ ...CARD });
    const controller = makeController(world, { x: 200, y: 600 });
    controller.grab({ x: 200, y: 600 });
    controller.dragTo({ x: 400, y: 250 });
    for (let i = 0; i < 90; i++) controller.update(FRAME_MS);
    controller.release(0, 0);
    stepUntil(controller, () => controller.state === 'react');
    expect(controller.body.y).toBe(400);
    expect(controller.standingSurfaceId).toBe(1);
  });

  it('climbs a climbable element when sent to watch it', () => {
    const world = new FakeWorld();
    world.surfaces.push({ id: 1, kind: 'card', x1: 300, x2: 500, top: 300, bottom: 600, climbable: true });
    const controller = makeController(world, { x: 150, y: 600 });

    controller.watch({ x: 400, surfaceId: 1 });
    stepUntil(
      controller,
      () => controller.state === 'react' && controller.body.y === 300,
      20000,
    );
    expect(controller.body.y).toBe(300);
    expect(controller.standingSurfaceId).toBe(1);
    expect(controller.body.x).toBeGreaterThanOrEqual(300);
    expect(controller.body.x).toBeLessThanOrEqual(500);
  });

  it('reacts in place for an unreachable watch target', () => {
    const world = new FakeWorld();
    world.surfaces.push({ id: 2, kind: 'media', x1: 300, x2: 500, top: 300, bottom: 600, climbable: false });
    const controller = makeController(world, { x: 150, y: 600 });

    controller.watch({ x: 400, surfaceId: 2 });
    expect(controller.state).toBe('react');
    expect(controller.body.y).toBe(600);
    expect(controller.body.facing).toBe(1);
    expect(controller.standingSurfaceId).toBeNull();
  });

  it('reacts and faces an element without a surface', () => {
    const world = new FakeWorld();
    const controller = makeController(world, { x: 400, y: 600 });
    controller.watch({ x: 100, surfaceId: null });
    expect(controller.state).toBe('react');
    expect(controller.body.facing).toBe(-1);
  });
});
