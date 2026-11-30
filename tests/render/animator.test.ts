import { describe, expect, it } from 'vitest';
import type { ActionDef } from '../../src/assets/index';
import { Animator } from '../../src/render/index';

const loopDef: ActionDef = {
  sprite: 'sprites/idle.webp',
  frames: 4,
  fps: 10, // 100 ms per frame
  loop: true,
  interruptible: true,
};

const onceDef: ActionDef = {
  sprite: 'sprites/react.webp',
  frames: 3,
  fps: 10,
  loop: false,
  interruptible: false,
};

describe('Animator frame computation', () => {
  it('advances one frame per 1/fps interval', () => {
    const animator = new Animator(loopDef);
    expect(animator.frameAt(0)).toBe(0);
    expect(animator.frameAt(99)).toBe(0);
    expect(animator.frameAt(100)).toBe(1);
    expect(animator.frameAt(399)).toBe(3);
  });

  it('wraps around for looping actions and never finishes', () => {
    const animator = new Animator(loopDef);
    expect(animator.frameAt(400)).toBe(0);
    expect(animator.frameAt(550)).toBe(1);
    expect(animator.isFinishedAt(60_000)).toBe(false);
  });

  it('clamps at the last frame for non-looping actions', () => {
    const animator = new Animator(onceDef);
    expect(animator.frameAt(0)).toBe(0);
    expect(animator.frameAt(250)).toBe(2);
    expect(animator.frameAt(5_000)).toBe(2);
  });

  it('signals completion once a non-looping action runs past its end', () => {
    const animator = new Animator(onceDef);
    expect(animator.isFinishedAt(299)).toBe(false);
    expect(animator.isFinishedAt(300)).toBe(true);
  });

  it('advance() accumulates time and reset() restarts', () => {
    const animator = new Animator(onceDef);
    expect(animator.advance(150)).toBe(1);
    expect(animator.advance(100)).toBe(2);
    expect(animator.finished).toBe(false);
    animator.advance(50);
    expect(animator.finished).toBe(true);
    animator.reset();
    expect(animator.finished).toBe(false);
    expect(animator.advance(0)).toBe(0);
  });
});
