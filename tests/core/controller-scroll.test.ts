import { describe, expect, it } from 'vitest';
import { PetController } from '../../src/core/index';
import type { ScrollSample } from '../../src/core/index';
import type {
  ElementKind,
  Rect,
  ResolvedSurface,
  SurfaceWorld,
} from '../../src/sensing/index';

const BOUNDS = () => ({ minX: 10, maxX: 790, groundY: 600, minY: 96 });
const FRAME_MS = 16;
/** rng that makes the decision maker idle (0.62 lands on idle) and
 *  skips the platform-leave and curiosity rolls. */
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

function stepUntil(controller: PetController, done: () => boolean, maxSteps = 20000): void {
  for (let i = 0; i < maxSteps && !done(); i++) {
    controller.update(FRAME_MS);
  }
}

function makeController(
  world: FakeWorld,
  scroll: ScrollSample,
  start: { x: number; y: number },
): PetController {
  return new PetController({
    bounds: BOUNDS,
    start,
    rng: IDLE_RNG,
    world,
    size: { width: 96, height: 96 },
    scrollSource: () => ({ ...scroll }),
  });
}

const CARD: FakeSurface = {
  id: 1,
  kind: 'card',
  x1: 300,
  x2: 500,
  top: 400,
  bottom: 600,
  climbable: true,
};

/** Land the pet on the card and let it settle into idle. */
function petOnCard(world: FakeWorld, scroll: ScrollSample): PetController {
  const controller = makeController(world, scroll, { x: 400, y: 100 });
  stepUntil(controller, () => controller.standingSurfaceId === 1 && controller.state === 'react');
  step(controller, 45); // react expires → idle
  expect(controller.state).toBe('idle');
  expect(controller.body.y).toBe(400);
  return controller;
}

describe('PetController scroll physics', () => {
  it('slides and tilts on the floor during a fast scroll, then settles upright', () => {
    const world = new FakeWorld();
    const scroll: ScrollSample = { x: 0, y: 0 };
    const controller = makeController(world, scroll, { x: 400, y: 600 });
    expect(controller.state).toBe('idle');

    let maxTilt = 0;
    let maxSlide = 0;
    // Scroll down at ~1600 px/s for ~0.5 s.
    for (let i = 0; i < 30; i++) {
      scroll.y += 26;
      controller.update(FRAME_MS);
      maxTilt = Math.max(maxTilt, Math.abs(controller.tilt));
      maxSlide = Math.max(maxSlide, Math.abs(controller.body.x - 400));
    }
    expect(maxTilt).toBeGreaterThan(0.05);
    expect(maxSlide).toBeGreaterThan(5);
    expect(controller.body.y).toBe(600); // the floor itself never slips

    // Scroll stops: tilt springs back to upright, slide dies out.
    step(controller, 110);
    expect(Math.abs(controller.tilt)).toBeLessThan(0.02);
    const settledX = controller.body.x;
    step(controller, 30);
    expect(Math.abs(controller.body.x - settledX)).toBeLessThan(1);
  });

  it('slips down a platform face while scrolling, then regains the top edge', () => {
    const world = new FakeWorld();
    world.surfaces.push({ ...CARD });
    const scroll: ScrollSample = { x: 0, y: 0 };
    const controller = petOnCard(world, scroll);

    let maxSlip = 0;
    // Scroll down at ~800 px/s for ~0.4 s.
    for (let i = 0; i < 25; i++) {
      scroll.y += 13;
      controller.update(FRAME_MS);
      maxSlip = Math.max(maxSlip, controller.body.y - 400);
    }
    expect(maxSlip).toBeGreaterThan(15);
    expect(controller.standingSurfaceId).toBe(1); // grip held

    step(controller, 130);
    expect(controller.body.y).toBeCloseTo(400, 0);
    expect(controller.standingSurfaceId).toBe(1);
  });

  it('clings to the edge when its surface rushes out of the viewport top', () => {
    const world = new FakeWorld();
    const card = { ...CARD };
    world.surfaces.push(card);
    const scroll: ScrollSample = { x: 0, y: 0 };
    const controller = petOnCard(world, scroll);

    // The surface rushes up at ~3400 px/s; the pet grabs its edge.
    for (let i = 0; i < 30 && !controller.isClinging; i++) {
      scroll.y += 55;
      card.top -= 55;
      card.bottom -= 55;
      controller.update(FRAME_MS);
    }
    expect(controller.isClinging).toBe(true);
    expect(controller.state).toBe('climb');
    expect(controller.body.y).toBe(96); // hanging at the viewport top

    // The surface comes back into view: the pet re-stands on it.
    for (let i = 0; i < 30 && controller.isClinging; i++) {
      scroll.y -= 55;
      card.top += 55;
      card.bottom += 55;
      controller.update(FRAME_MS);
    }
    expect(controller.isClinging).toBe(false);
    expect(controller.standingSurfaceId).toBe(1);
    expect(controller.body.y).toBe(card.top);
    expect(controller.body.grounded).toBe(true);
  });

  it('lets go and drops when the clung surface never comes back', () => {
    const world = new FakeWorld();
    const card = { ...CARD };
    world.surfaces.push(card);
    const scroll: ScrollSample = { x: 0, y: 0 };
    const controller = petOnCard(world, scroll);

    for (let i = 0; i < 30 && !controller.isClinging; i++) {
      scroll.y += 55;
      card.top -= 55;
      card.bottom -= 55;
      controller.update(FRAME_MS);
    }
    expect(controller.isClinging).toBe(true);

    // The surface stays far above the viewport: the cling times out.
    card.top = -500;
    card.bottom = -300;
    stepUntil(
      controller,
      () => controller.body.grounded && controller.body.y === 600,
      5000,
    );
    expect(controller.isClinging).toBe(false);
    expect(controller.standingSurfaceId).toBeNull();
    expect(controller.body.y).toBe(600);
  });

  it('falls (no cling) when its surface vanishes mid-flick', () => {
    const world = new FakeWorld();
    world.surfaces.push({ ...CARD });
    const scroll: ScrollSample = { x: 0, y: 0 };
    const controller = petOnCard(world, scroll);

    // A few fast-scroll frames (surface still present and in view)…
    for (let i = 0; i < 3; i++) {
      scroll.y += 40;
      controller.update(FRAME_MS);
    }
    // …then the element is removed entirely: plain fall, no cling.
    world.surfaces = [];
    controller.update(FRAME_MS);
    expect(controller.state).toBe('fall');
    expect(controller.isClinging).toBe(false);

    stepUntil(controller, () => controller.body.grounded && controller.body.y === 600);
    expect(controller.standingSurfaceId).toBeNull();
  });
});
