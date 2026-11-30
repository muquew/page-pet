import { describe, expect, it } from 'vitest';
import { Body } from '../../src/core/index';

const DT = 1 / 60;

describe('Body', () => {
  it('falls under gravity and lands exactly on the ground plane', () => {
    const body = new Body(100, 0, 500);
    expect(body.grounded).toBe(false);

    let landed = false;
    for (let i = 0; i < 600 && !landed; i++) {
      landed = body.stepFall(DT);
      expect(body.y).toBeLessThanOrEqual(500);
    }

    expect(landed).toBe(true);
    expect(body.grounded).toBe(true);
    expect(body.y).toBe(500);
    expect(body.vy).toBe(0);
    expect(body.vx).toBe(0);
  });

  it('a thrown body keeps its horizontal velocity while airborne and loses it on landing', () => {
    const body = new Body(100, 500, 500);
    expect(body.grounded).toBe(true);

    body.launch(300, -400);
    expect(body.grounded).toBe(false);
    expect(body.facing).toBe(1);

    // First airborne step: velocity kept, body has left the ground.
    expect(body.stepFall(DT)).toBe(false);
    expect(body.vx).toBe(300);
    expect(body.y).toBeLessThan(500);
    const xAfterFirstStep = body.x;
    expect(xAfterFirstStep).toBeGreaterThan(100);

    let landed = false;
    for (let i = 0; i < 600 && !landed; i++) {
      landed = body.stepFall(DT);
    }
    expect(landed).toBe(true);
    expect(body.y).toBe(500);
    expect(body.vx).toBe(0);
    expect(body.vy).toBe(0);
    expect(body.x).toBeGreaterThan(xAfterFirstStep);
  });

  it('moveToward walks at the given speed and arrives exactly on target', () => {
    const body = new Body(0, 500, 500);

    expect(body.moveToward(100, 55, 0.5)).toBe(false);
    expect(body.x).toBeCloseTo(27.5);
    expect(body.facing).toBe(1);

    let arrived = false;
    for (let i = 0; i < 100 && !arrived; i++) {
      arrived = body.moveToward(100, 55, 0.1);
    }
    expect(arrived).toBe(true);
    expect(body.x).toBe(100);
    // Already there: stays arrived.
    expect(body.moveToward(100, 55, 0.1)).toBe(true);
  });

  it('moveToward flips facing when the target is to the left', () => {
    const body = new Body(100, 500, 500);
    expect(body.moveToward(0, 55, 0.1)).toBe(false);
    expect(body.facing).toBe(-1);
    expect(body.x).toBeLessThan(100);
  });

  it('clampX keeps the anchor inside the given range', () => {
    const body = new Body(-50, 500, 500);
    body.clampX(10, 200);
    expect(body.x).toBe(10);
    body.x = 999;
    body.clampX(10, 200);
    expect(body.x).toBe(200);
  });
});
