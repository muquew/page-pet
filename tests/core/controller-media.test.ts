import { describe, expect, it } from 'vitest';
import { PetController } from '../../src/core/index';
import type {
  ElementKind,
  Rect,
  ResolvedSurface,
  SurfaceWorld,
} from '../../src/sensing/index';

const BOUNDS = () => ({ minX: 10, maxX: 790, groundY: 600, minY: 96 });
const FRAME_MS = 16;
/** rng that makes the decision maker idle and skips chance rolls. */
const IDLE_RNG = () => 0.62;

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

function step(controller: PetController, frames: number): void {
  for (let i = 0; i < frames; i++) controller.update(FRAME_MS);
}

function stepUntil(controller: PetController, done: () => boolean, maxSteps = 30000): void {
  for (let i = 0; i < maxSteps && !done(); i++) {
    controller.update(FRAME_MS);
  }
}

function makeController(
  world: FakeWorld,
  start: { x: number; y: number },
  extra: Partial<ConstructorParameters<typeof PetController>[0]> = {},
): PetController {
  return new PetController({
    bounds: BOUNDS,
    start,
    rng: IDLE_RNG,
    world,
    size: { width: 96, height: 96 },
    ...extra,
  });
}

describe('PetController media watch (semantic sensing)', () => {
  it('climbs to the viewing spot on a platform and watches, decisions suspended', () => {
    const world = new FakeWorld();
    world.surfaces.push({ id: 1, kind: 'card', x1: 300, x2: 500, top: 300, bottom: 600, climbable: true });
    const controller = makeController(world, { x: 150, y: 600 });

    controller.watchMedia({ spotX: 400, surfaceId: 1, faceX: 420, durationMs: 5000 });
    stepUntil(controller, () => controller.isMediaWatching);
    expect(controller.standingSurfaceId).toBe(1);
    expect(controller.body.y).toBe(300);
    expect(controller.body.x).toBe(400);
    expect(controller.body.facing).toBe(1);

    // Decisions are suspended: the pet stays at the spot, watching.
    step(controller, 200);
    expect(controller.isMediaWatching).toBe(true);
    expect(controller.body.x).toBe(400);
    expect(controller.body.y).toBe(300);

    controller.stopMediaWatch();
    expect(controller.isMediaWatching).toBe(false);
  });

  it('walks to a floor spot below the video and faces it', () => {
    const world = new FakeWorld();
    const controller = makeController(world, { x: 600, y: 600 });

    controller.watchMedia({ spotX: 300, surfaceId: null, faceX: 280, durationMs: 4000 });
    stepUntil(controller, () => controller.isMediaWatching);
    expect(controller.body.x).toBe(300);
    expect(controller.body.y).toBe(600);
    expect(controller.body.facing).toBe(-1);
  });

  it('ends the watch on its own when the duration cap runs out', () => {
    const world = new FakeWorld();
    const controller = makeController(world, { x: 400, y: 600 });

    // Already at the spot: the watch begins immediately.
    controller.watchMedia({ spotX: 400, surfaceId: null, faceX: 500, durationMs: 1500 });
    expect(controller.isMediaWatching).toBe(true);
    step(controller, 120); // ~1.9 s > 1.5 s cap
    expect(controller.isMediaWatching).toBe(false);
  });

  it('refuses to start a watch while dragged or mid-cast', () => {
    const world = new FakeWorld();
    const controller = makeController(world, { x: 400, y: 600 });

    controller.grab({ x: 400, y: 600 });
    controller.watchMedia({ spotX: 400, surfaceId: null, faceX: 500 });
    expect(controller.isMediaWatching).toBe(false);
    expect(controller.state).toBe('dragged');
    controller.release(0, 0);
    stepUntil(controller, () => controller.body.grounded);

    expect(controller.castSkill('skill-sparkle', 5000)).toBe(true);
    controller.watchMedia({ spotX: 400, surfaceId: null, faceX: 500 });
    expect(controller.isMediaWatching).toBe(false);
    expect(controller.state).toBe('skill');
  });
});

describe('PetController celebrate (semantic sensing)', () => {
  it('reacts in place when grounded', () => {
    const controller = makeController(new FakeWorld(), { x: 400, y: 600 });
    controller.celebrate();
    expect(controller.state).toBe('react');
  });

  it('never interrupts a skill cast', () => {
    const controller = makeController(new FakeWorld(), { x: 400, y: 600 });
    expect(controller.castSkill('skill-sparkle', 5000)).toBe(true);
    controller.celebrate();
    expect(controller.state).toBe('skill');
  });
});

describe('PetController price curiosity (semantic sensing)', () => {
  it('goes to watch a price target when the curiosity roll hits', () => {
    let calls = 0;
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: () => 0.05, // below the curiosity chance
      world: new FakeWorld(),
      size: { width: 96, height: 96 },
      onPriceCuriosity: () => {
        calls++;
        return { x: 100, surfaceId: null };
      },
    });
    // The constructor's first decision already took the curiosity path:
    // an unreachable (surfaceless) target means a react in place, facing it.
    expect(calls).toBe(1);
    expect(controller.state).toBe('react');
    expect(controller.body.facing).toBe(-1);
  });

  it('decides normally when the curiosity roll misses', () => {
    let calls = 0;
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: () => 0.99,
      world: new FakeWorld(),
      size: { width: 96, height: 96 },
      onPriceCuriosity: () => {
        calls++;
        return { x: 100, surfaceId: null };
      },
    });
    expect(calls).toBe(0);
    expect(controller.state).toBe('run'); // 0.99 weighted pick from idle
  });
});
