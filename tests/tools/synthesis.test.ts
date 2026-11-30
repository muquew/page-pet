import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../src/assets/index';
import {
  WORKSHOP_ACTION_NAMES,
  WORKSHOP_ACTIONS,
  actionFrameTransform,
  buildPackManifest,
  computeCellSize,
  synthesizeAction,
} from '../../tools/workshop/synthesis.js';

describe('WORKSHOP_ACTIONS', () => {
  it('covers the standard action set with the specified frame counts', () => {
    expect(WORKSHOP_ACTION_NAMES).toEqual([
      'idle',
      'walk',
      'run',
      'fall',
      'sleep',
      'react',
      'dragged',
      'climb',
    ]);
    const counts = Object.fromEntries(
      WORKSHOP_ACTION_NAMES.map((name) => [name, WORKSHOP_ACTIONS[name].frames]),
    );
    expect(counts).toEqual({
      idle: 4,
      walk: 6,
      run: 6,
      fall: 4,
      sleep: 4,
      react: 5,
      dragged: 3,
      climb: 4,
    });
  });

  it('includes the required actions idle/walk/fall', () => {
    for (const required of ['idle', 'walk', 'fall']) {
      expect(WORKSHOP_ACTION_NAMES).toContain(required);
    }
  });
});

describe('synthesizeAction / actionFrameTransform', () => {
  it('returns exactly the declared number of frames per action', () => {
    for (const name of WORKSHOP_ACTION_NAMES) {
      expect(synthesizeAction(name)).toHaveLength(WORKSHOP_ACTIONS[name].frames);
    }
  });

  it('keeps every transform inside sane bounds', () => {
    for (const name of WORKSHOP_ACTION_NAMES) {
      for (const frame of synthesizeAction(name)) {
        expect(frame.scaleX).toBeGreaterThanOrEqual(0.85);
        expect(frame.scaleX).toBeLessThanOrEqual(1.25);
        expect(frame.scaleY).toBeGreaterThanOrEqual(0.85);
        expect(frame.scaleY).toBeLessThanOrEqual(1.25);
        expect(Math.abs(frame.rotate)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(frame.dx)).toBeLessThanOrEqual(0.15);
        expect(Math.abs(frame.dy)).toBeLessThanOrEqual(0.15);
      }
    }
  });

  it('starts idle at (near) rest and breathes from there', () => {
    const first = actionFrameTransform('idle', 0);
    expect(first.scaleY).toBeCloseTo(1);
    expect(first.rotate).toBe(0);
    const mid = actionFrameTransform('idle', 1);
    expect(mid.scaleY).toBeGreaterThan(1);
  });

  it('tilts fall progressively across frames', () => {
    const frames = synthesizeAction('fall');
    expect(frames[0].rotate).toBe(0);
    expect(frames[frames.length - 1].rotate).toBeGreaterThan(0.3);
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i].rotate).toBeGreaterThan(frames[i - 1].rotate);
      expect(frames[i].scaleY).toBeGreaterThan(frames[i - 1].scaleY);
    }
  });

  it('hops react up and back down', () => {
    const frames = synthesizeAction('react');
    expect(frames[0].dy).toBeCloseTo(0);
    expect(frames[frames.length - 1].dy).toBeCloseTo(0);
    const peak = Math.min(...frames.map((f) => f.dy));
    expect(peak).toBeLessThan(-0.1);
  });

  it('stretches dragged tall and narrow in every frame', () => {
    for (const frame of synthesizeAction('dragged')) {
      expect(frame.scaleY).toBeGreaterThan(1.1);
      expect(frame.scaleX).toBeLessThan(1);
    }
  });

  it('settles sleep lower than rest', () => {
    for (const frame of synthesizeAction('sleep')) {
      expect(frame.scaleY).toBeLessThan(1);
      expect(frame.dy).toBeGreaterThan(0);
    }
  });

  it('returns identity for an unknown action', () => {
    expect(actionFrameTransform('nope', 0)).toEqual({
      scaleX: 1,
      scaleY: 1,
      rotate: 0,
      dx: 0,
      dy: 0,
    });
    expect(synthesizeAction('nope')).toEqual([]);
  });
});

describe('computeCellSize', () => {
  it('pads the longer side and rounds up to a multiple of 4', () => {
    expect(computeCellSize(100, 80)).toEqual({ frameWidth: 120, frameHeight: 120 });
    expect(computeCellSize(80, 100)).toEqual({ frameWidth: 120, frameHeight: 120 });
  });

  it('enforces a 32px minimum', () => {
    expect(computeCellSize(10, 10)).toEqual({ frameWidth: 32, frameHeight: 32 });
  });

  it('honours a custom padding factor', () => {
    expect(computeCellSize(100, 100, 1)).toEqual({ frameWidth: 100, frameHeight: 100 });
  });
});

describe('buildPackManifest', () => {
  it('produces a sprite manifest the engine accepts', () => {
    const manifest = buildPackManifest({
      id: 'my-pet',
      name: 'My Pet',
      cell: { frameWidth: 120, frameHeight: 120 },
    });
    expect(manifest.id).toBe('my-pet');
    expect(manifest.renderer).toBe('sprite');
    expect(manifest.frameWidth).toBe(120);
    expect(manifest.anchor).toEqual({ x: 0.5, y: 1 });
    for (const name of WORKSHOP_ACTION_NAMES) {
      const def = manifest.actions[name];
      expect(def.sprite).toBe(`sprites/${name}.webp`);
      expect(def.frames).toBe(WORKSHOP_ACTIONS[name].frames);
      expect(def.fps).toBe(WORKSHOP_ACTIONS[name].fps);
    }
    // The engine's own validator accepts it unchanged.
    const parsed = parseManifest(manifest);
    expect(parsed.id).toBe('my-pet');
    expect(Object.keys(parsed.actions)).toEqual(WORKSHOP_ACTION_NAMES);
  });
});
