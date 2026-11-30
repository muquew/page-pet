import { describe, expect, it } from 'vitest';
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

function stepUntil(controller: PetController, done: () => boolean, maxSteps = 5000): void {
  for (let i = 0; i < maxSteps && !done(); i++) {
    controller.update(FRAME_MS);
  }
}

function makeController(extra: { onDecision?: () => boolean } = {}): PetController {
  const controller = new PetController({
    bounds: BOUNDS,
    start: { x: 400, y: 600 },
    rng: mulberry32(11),
    onDecision: extra.onDecision,
  });
  // The constructor's first decision is rng-driven; park the pet in a
  // known state so the social assertions start from neutral ground.
  controller.doAction('idle');
  return controller;
}

describe('PetController social verbs', () => {
  it('chasePoint walks to the target and reacts on arrival', () => {
    const controller = makeController();
    expect(controller.chasePoint(650, false)).toBe(true);
    expect(controller.state).toBe('walk');
    stepUntil(controller, () => controller.state === 'react');
    expect(controller.body.x).toBeCloseTo(650, 0);
  });

  it('chasePoint runs when asked to', () => {
    const controller = makeController();
    expect(controller.chasePoint(200, true)).toBe(true);
    expect(controller.state).toBe('run');
  });

  it('chasePoint is refused while airborne or asleep', () => {
    const airborne = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 200 }, // starts mid-air → falling
      rng: mulberry32(3),
    });
    expect(airborne.state).toBe('fall');
    expect(airborne.chasePoint(600, false)).toBe(false);
    expect(airborne.fleePoint(100)).toBe(false);
    expect(airborne.sleepBesidePoint(500)).toBe(false);

    const sleeper = makeController();
    sleeper.doAction('sleep');
    expect(sleeper.state).toBe('sleep');
    expect(sleeper.chasePoint(600, false)).toBe(false);
    expect(sleeper.sleepBesidePoint(500)).toBe(false);
  });

  it('fleePoint runs away and does not react on arrival', () => {
    // onDecision claims every beat, so after the flee goal completes
    // no decision (and in particular no react) replaces the run state.
    const controller = makeController({ onDecision: () => true });
    expect(controller.fleePoint(150)).toBe(true);
    expect(controller.state).toBe('run');
    stepUntil(controller, () => controller.body.x === 150);
    expect(controller.body.x).toBe(150);
    expect(controller.state).toBe('run');
  });

  it('sleepBesidePoint lies down immediately when already beside the spot', () => {
    let sleeps = 0;
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(11),
      onSleep: () => sleeps++,
    });
    controller.doAction('idle');
    const base = sleeps;
    expect(controller.sleepBesidePoint(420)).toBe(true);
    expect(controller.state).toBe('sleep');
    expect(sleeps).toBe(base + 1);
  });

  it('sleepBesidePoint walks over and sleeps on arrival', () => {
    let sleeps = 0;
    const controller = new PetController({
      bounds: BOUNDS,
      start: { x: 400, y: 600 },
      rng: mulberry32(11),
      onSleep: () => sleeps++,
    });
    controller.doAction('idle');
    const base = sleeps;
    expect(controller.sleepBesidePoint(700)).toBe(true);
    expect(controller.state).toBe('walk');
    stepUntil(controller, () => controller.state === 'sleep');
    expect(controller.body.x).toBeCloseTo(700, 0);
    expect(sleeps).toBe(base + 1);
  });

  it('nudgeX moves a grounded pet and clamps to the roaming bounds', () => {
    const controller = makeController();
    controller.nudgeX(15);
    expect(controller.body.x).toBe(415);
    controller.nudgeX(10_000);
    expect(controller.body.x).toBe(790);
    controller.nudgeX(-10_000);
    expect(controller.body.x).toBe(10);
  });

  it('nudgeX never moves a held pet', () => {
    const controller = makeController();
    controller.grab({ x: 400, y: 600 });
    controller.nudgeX(50);
    expect(controller.body.x).toBe(400);
    expect(controller.state).toBe('dragged');
  });

  it('faceToward turns the pet toward the given x', () => {
    const controller = makeController();
    controller.faceToward(100);
    expect(controller.body.facing).toBe(-1);
    controller.faceToward(900);
    expect(controller.body.facing).toBe(1);
    controller.faceToward(400); // its own x: facing unchanged
    expect(controller.body.facing).toBe(1);
  });
});
