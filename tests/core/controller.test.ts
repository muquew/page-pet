import { describe, expect, it, vi } from 'vitest';
import { PetController } from '../../src/core/index';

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

/** Step the controller until `done` holds or the step budget runs out. */
function stepUntil(controller: PetController, done: () => boolean, maxSteps = 5000): void {
  for (let i = 0; i < maxSteps && !done(); i++) {
    controller.update(FRAME_MS);
  }
}

function makeController(options: { onSleep?: () => void; onClick?: () => void } = {}): PetController {
  return new PetController({
    bounds: BOUNDS,
    start: { x: 400, y: 600 },
    rng: mulberry32(11),
    onSleep: options.onSleep,
    onClick: options.onClick,
  });
}

describe('PetController', () => {
  it('grab switches to dragged and decisions stay suspended while held', () => {
    const controller = makeController();
    controller.grab({ x: 400, y: 600 });
    expect(controller.state).toBe('dragged');

    // Held for ~10 simulated seconds: still dragged, still following.
    controller.dragTo({ x: 500, y: 300 });
    for (let i = 0; i < 600; i++) controller.update(FRAME_MS);
    expect(controller.state).toBe('dragged');
    expect(controller.body.x).toBeCloseTo(500, 0);
    expect(controller.body.y).toBeCloseTo(300, 0);
  });

  it('release with velocity throws the pet: fall, then landing, then reaction', () => {
    const controller = makeController();
    controller.grab({ x: 400, y: 600 });
    controller.dragTo({ x: 400, y: 300 });
    for (let i = 0; i < 60; i++) controller.update(FRAME_MS);
    expect(controller.body.y).toBeLessThan(320);

    controller.release(500, -200);
    expect(controller.state).toBe('fall');
    expect(controller.body.grounded).toBe(false);
    expect(controller.body.vx).toBe(500);

    stepUntil(controller, () => controller.state === 'react');
    expect(controller.body.grounded).toBe(true);
    expect(controller.body.y).toBe(600);
    expect(controller.body.vx).toBe(0);

    // The reaction settles back into decision-driven behavior.
    stepUntil(controller, () => controller.state !== 'react');
    expect(controller.state).not.toBe('fall');
  });

  it('a gentle release drops the pet straight back to the ground', () => {
    const controller = makeController();
    controller.grab({ x: 400, y: 600 });
    controller.dragTo({ x: 420, y: 200 });
    for (let i = 0; i < 60; i++) controller.update(FRAME_MS);

    controller.release(0, 0);
    expect(controller.state).toBe('fall');
    stepUntil(controller, () => controller.state === 'react');
    expect(controller.body.y).toBe(600);
    expect(controller.body.x).toBeCloseTo(420, 0);
  });

  it('click fires the click callback and plays a reaction', () => {
    const onClick = vi.fn();
    const controller = makeController({ onClick });
    controller.grab({ x: 400, y: 600 });
    controller.click();

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(controller.state).toBe('react');
    expect(controller.body.grounded).toBe(true);

    stepUntil(controller, () => controller.state !== 'react');
    expect(controller.state).not.toBe('react');
  });

  it('do() forces known states and silently ignores unknown ones', () => {
    const onSleep = vi.fn();
    const controller = makeController({ onSleep });

    controller.doAction('sleep');
    expect(controller.state).toBe('sleep');
    expect(onSleep).toHaveBeenCalledTimes(1);

    controller.doAction('definitely-not-a-state');
    expect(controller.state).toBe('sleep');
    expect(onSleep).toHaveBeenCalledTimes(1);

    controller.doAction('react');
    expect(controller.state).toBe('react');

    controller.doAction('fall');
    expect(controller.state).toBe('fall');
    stepUntil(controller, () => controller.state === 'react');
    expect(controller.body.grounded).toBe(true);
  });

  it('do() is ignored while the pet is being held', () => {
    const controller = makeController();
    controller.grab({ x: 400, y: 600 });
    controller.doAction('sleep');
    expect(controller.state).toBe('dragged');
  });

  it('an airborne start falls before any decision is taken', () => {
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 100 },
      rng: mulberry32(3),
    });
    expect(controller.state).toBe('fall');
    stepUntil(controller, () => controller.state === 'react');
    expect(controller.body.y).toBe(600);
    expect(controller.body.grounded).toBe(true);
  });
});
