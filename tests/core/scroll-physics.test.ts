import { describe, expect, it } from 'vitest';
import { ScrollTracker } from '../../src/core/index';
import type { ScrollSample } from '../../src/core/index';

const FRAME_MS = 16;

/** A tracker fed by a mutable sample the test scripts frame by frame. */
function scripted() {
  const sample: ScrollSample = { x: 0, y: 0 };
  const tracker = new ScrollTracker(() => ({ ...sample }));
  return { sample, tracker };
}

describe('ScrollTracker', () => {
  it('reports no velocity for a stationary page', () => {
    const { tracker } = scripted();
    for (let i = 0; i < 30; i++) tracker.update(FRAME_MS);
    expect(tracker.velocityY).toBe(0);
    expect(tracker.velocityX).toBe(0);
    expect(tracker.deltaY).toBe(0);
  });

  it('converges to the true velocity of a steady scroll', () => {
    const { sample, tracker } = scripted();
    // 32 px per 16 ms frame = 2000 px/s downward.
    for (let i = 0; i < 40; i++) {
      sample.y += 32;
      tracker.update(FRAME_MS);
    }
    expect(tracker.velocityY).toBeGreaterThan(1800);
    expect(tracker.velocityY).toBeLessThan(2200);
    expect(tracker.deltaY).toBe(32);
  });

  it('tracks horizontal velocity independently', () => {
    const { sample, tracker } = scripted();
    // -16 px per frame = -1000 px/s (scrolling left).
    for (let i = 0; i < 40; i++) {
      sample.x -= 16;
      tracker.update(FRAME_MS);
    }
    expect(tracker.velocityX).toBeLessThan(-850);
    expect(tracker.velocityX).toBeGreaterThan(-1150);
    expect(tracker.velocityY).toBe(0);
  });

  it('decays back to zero when the scroll stops', () => {
    const { sample, tracker } = scripted();
    for (let i = 0; i < 20; i++) {
      sample.y += 32;
      tracker.update(FRAME_MS);
    }
    expect(tracker.velocityY).toBeGreaterThan(1000);
    for (let i = 0; i < 60; i++) tracker.update(FRAME_MS);
    expect(Math.abs(tracker.velocityY)).toBeLessThan(5);
  });

  it('a single-frame flick registers immediately but smoothed', () => {
    const { sample, tracker } = scripted();
    tracker.update(FRAME_MS); // baseline
    sample.y += 160; // one huge jump: raw 10000 px/s
    tracker.update(FRAME_MS);
    // Smoothed: well above zero, well below the raw spike.
    expect(tracker.velocityY).toBeGreaterThan(500);
    expect(tracker.velocityY).toBeLessThan(5000);
  });

  it('reset() forgets position and velocity', () => {
    const { sample, tracker } = scripted();
    for (let i = 0; i < 20; i++) {
      sample.y += 32;
      tracker.update(FRAME_MS);
    }
    tracker.reset();
    expect(tracker.velocityY).toBe(0);
    tracker.update(FRAME_MS); // new baseline at the current offset
    expect(tracker.velocityY).toBe(0);
    expect(tracker.deltaY).toBe(0);
  });
});
