import { describe, expect, it } from 'vitest';
import { SocialCoordinator } from '../../src/core/index';
import type { PetState, SocialPetHandle } from '../../src/core/index';

/** A scripted RNG: returns the queued values in order, then `tail`. */
function scriptedRng(values: number[], tail = 0.99): () => number {
  const queue = [...values];
  return () => queue.shift() ?? tail;
}

/** A fake pet handle with recorded verb calls and scripted positions. */
class FakePet implements SocialPetHandle {
  x: number;
  y = 600;
  state: PetState = 'idle';
  grounded = true;
  readonly width = 96;
  readonly faceTowardCalls: number[] = [];
  reactCalls = 0;
  readonly chaseCalls: Array<{ x: number; run: boolean }> = [];
  readonly fleeCalls: number[] = [];
  readonly sleepCalls: number[] = [];
  readonly nudgeCalls: number[] = [];
  reactResult = true;
  chaseResult = true;
  fleeResult = true;
  sleepResult = true;

  constructor(
    readonly petId: string,
    readonly index: number,
    x: number,
  ) {
    this.x = x;
  }

  faceToward(x: number): void {
    this.faceTowardCalls.push(x);
  }

  react(): boolean {
    this.reactCalls++;
    return this.reactResult;
  }

  chasePoint(x: number, run: boolean): boolean {
    this.chaseCalls.push({ x, run });
    return this.chaseResult;
  }

  fleePoint(x: number): boolean {
    this.fleeCalls.push(x);
    return this.fleeResult;
  }

  sleepBesidePoint(x: number): boolean {
    this.sleepCalls.push(x);
    return this.sleepResult;
  }

  nudgeX(dx: number): void {
    this.nudgeCalls.push(dx);
    this.x += dx;
  }
}

function pair(rng: () => number): { coord: SocialCoordinator; a: FakePet; b: FakePet } {
  const coord = new SocialCoordinator({ rng });
  const a = new FakePet('cat-a', 0, 200);
  const b = new FakePet('cat-b', 1, 500);
  coord.register(a);
  coord.register(b);
  return { coord, a, b };
}

describe('SocialCoordinator.claimBeat', () => {
  it('never claims a beat with a single pet', () => {
    const coord = new SocialCoordinator({ rng: () => 0 });
    coord.register(new FakePet('solo', 0, 200));
    expect(coord.claimBeat(0)).toBe(false);
  });

  it('starts a chase toward the nearest free companion', () => {
    // rng: chase roll 0.10 (< 0.18), run roll 0.30 (< 0.5 → run).
    const { coord, a, b } = pair(scriptedRng([0.1, 0.3]));
    expect(coord.claimBeat(0)).toBe(true);
    expect(a.chaseCalls).toEqual([{ x: 500, run: true }]);
    expect(b.chaseCalls).toEqual([]);
    expect(coord.isChasing(0)).toBe(true);
  });

  it('respects the chase probability gate', () => {
    const { coord, a } = pair(scriptedRng([0.5]));
    expect(coord.claimBeat(0)).toBe(false);
    expect(a.chaseCalls).toEqual([]);
    expect(coord.isChasing(0)).toBe(false);
  });

  it('does not claim a beat for a pet that is asleep or airborne', () => {
    const { coord, a } = pair(() => 0);
    a.state = 'sleep';
    expect(coord.claimBeat(0)).toBe(false);
    a.state = 'fall';
    a.grounded = false;
    expect(coord.claimBeat(0)).toBe(false);
  });

  it('ignores companions on a different level or too close', () => {
    const { coord, a, b } = pair(() => 0);
    b.y = 400; // on a platform far above
    expect(coord.claimBeat(0)).toBe(false);
    b.y = 600;
    b.x = 240; // already within arrival distance
    expect(coord.claimBeat(0)).toBe(false);
    expect(a.chaseCalls).toEqual([]);
  });

  it('lies down beside a sleeping companion (co-sleep)', () => {
    const { coord, a, b } = pair(scriptedRng([0.2]));
    b.state = 'sleep';
    b.x = 320;
    expect(coord.claimBeat(0)).toBe(true);
    // Spot: on the side the pet approaches from, one body-width away.
    expect(a.sleepCalls).toEqual([320 - 96 * 0.95]);
    expect(a.chaseCalls).toEqual([]);
  });

  it('co-sleep respects its probability gate and falls through to no claim', () => {
    const { coord, a, b } = pair(scriptedRng([0.9]));
    b.state = 'sleep';
    expect(coord.claimBeat(0)).toBe(false);
    expect(a.sleepCalls).toEqual([]);
    // A sleeping companion is not a chase target either.
    expect(a.chaseCalls).toEqual([]);
  });
});

describe('SocialCoordinator.update — chases', () => {
  function startChase(): { coord: SocialCoordinator; a: FakePet; b: FakePet } {
    const ctx = pair(scriptedRng([0.1, 0.3]));
    expect(ctx.coord.claimBeat(0)).toBe(true);
    ctx.a.state = 'run';
    return ctx;
  }

  it('arrival without flee: the target reacts and the chase ends', () => {
    const { coord, a, b } = startChase();
    // Re-script the rng for the arrival roll: use a fresh coordinator
    // behavior by exhausting the script (tail 0.99 ≥ flee chance).
    a.x = 460; // within 76px of b at 500
    coord.update(16);
    expect(b.fleeCalls).toEqual([]);
    expect(b.reactCalls).toBe(1);
    expect(coord.isChasing(0)).toBe(false);
  });

  it('the target flees once, extending the chase, then reacts', () => {
    const coord = new SocialCoordinator({ rng: scriptedRng([0.1, 0.3, 0.2]) });
    const a = new FakePet('cat-a', 0, 200);
    const b = new FakePet('cat-b', 1, 500);
    coord.register(a);
    coord.register(b);
    expect(coord.claimBeat(0)).toBe(true);
    a.state = 'run';

    a.x = 460;
    coord.update(16);
    // Flee roll 0.2 < 0.45: b runs 260px away from a, a re-targets it.
    expect(b.fleeCalls).toEqual([500 + 260]);
    expect(a.chaseCalls).toEqual([
      { x: 500, run: true },
      { x: 760, run: true },
    ]);
    expect(coord.isChasing(0)).toBe(true);
    expect(b.reactCalls).toBe(0);

    // Caught again: no second flee — both are done, target reacts.
    b.x = 760;
    a.x = 720;
    coord.update(16);
    expect(b.fleeCalls).toHaveLength(1);
    expect(b.reactCalls).toBe(1);
    expect(coord.isChasing(0)).toBe(false);
  });

  it('ends the chase when either pet is grabbed or starts falling', () => {
    const { coord, a, b } = startChase();
    b.state = 'dragged';
    coord.update(16);
    expect(coord.isChasing(0)).toBe(false);
    expect(a.chaseCalls).toHaveLength(1);
  });

  it('ends the chase when the chaser gives up walking', () => {
    const { coord, a } = startChase();
    a.state = 'idle'; // blocked / distracted far from the target
    coord.update(16);
    expect(coord.isChasing(0)).toBe(false);
  });
});

describe('SocialCoordinator.update — separation', () => {
  it('pushes overlapping pets apart symmetrically', () => {
    const { coord, a, b } = pair(() => 0.99);
    b.x = 400;
    a.x = 400; // exactly stacked
    coord.update(16);
    // minGap = 96 * 0.8 = 76.8; overlap 76.8; push = 19.2 per pet.
    expect(a.nudgeCalls).toHaveLength(1);
    expect(a.nudgeCalls[0]).toBeCloseTo(-19.2, 10);
    expect(b.nudgeCalls).toHaveLength(1);
    expect(b.nudgeCalls[0]).toBeCloseTo(19.2, 10);
    expect(b.x - a.x).toBeCloseTo(38.4, 5);
  });

  it('does nothing when pets are comfortably apart', () => {
    const { coord, a, b } = pair(() => 0.99);
    coord.update(16);
    expect(a.nudgeCalls).toEqual([]);
    expect(b.nudgeCalls).toEqual([]);
  });

  it('never nudges a dragged or airborne pet pair', () => {
    const { coord, a, b } = pair(() => 0.99);
    b.x = 400;
    a.x = 400;
    a.state = 'dragged';
    coord.update(16);
    expect(a.nudgeCalls).toEqual([]);
    expect(b.nudgeCalls).toEqual([]);

    a.state = 'idle';
    b.grounded = false;
    coord.update(16);
    expect(a.nudgeCalls).toEqual([]);
    expect(b.nudgeCalls).toEqual([]);
  });

  it('ignores pets on different levels', () => {
    const { coord, a, b } = pair(() => 0.99);
    b.x = 200; // same x as a…
    b.y = 300; // …but on a platform far above
    coord.update(16);
    expect(a.nudgeCalls).toEqual([]);
    expect(b.nudgeCalls).toEqual([]);
  });
});

describe('SocialCoordinator.onSkillCast', () => {
  it('nearby companions face the caster and react; distant ones ignore it', () => {
    const coord = new SocialCoordinator({ rng: () => 0.99 });
    const caster = new FakePet('cat-a', 0, 100);
    const near = new FakePet('cat-b', 1, 450); // 350px away
    const far = new FakePet('cat-c', 2, 900); // 800px away
    coord.register(caster);
    coord.register(near);
    coord.register(far);
    coord.onSkillCast(0);
    expect(near.faceTowardCalls).toEqual([100]);
    expect(near.reactCalls).toBe(1);
    expect(far.faceTowardCalls).toEqual([]);
    expect(far.reactCalls).toBe(0);
    expect(caster.reactCalls).toBe(0);
  });

  it('sleeping or held companions are not disturbed', () => {
    const coord = new SocialCoordinator({ rng: () => 0.99 });
    const caster = new FakePet('cat-a', 0, 100);
    const sleeper = new FakePet('cat-b', 1, 300);
    sleeper.state = 'sleep';
    const held = new FakePet('cat-c', 2, 320);
    held.state = 'dragged';
    held.grounded = false;
    coord.register(caster);
    coord.register(sleeper);
    coord.register(held);
    coord.onSkillCast(0);
    expect(sleeper.reactCalls).toBe(0);
    expect(held.reactCalls).toBe(0);
  });

  it('warns nobody when the caster is unknown', () => {
    const coord = new SocialCoordinator({ rng: () => 0.99 });
    const a = new FakePet('cat-a', 0, 100);
    coord.register(a);
    expect(() => coord.onSkillCast(7)).not.toThrow();
    expect(a.reactCalls).toBe(0);
  });
});
