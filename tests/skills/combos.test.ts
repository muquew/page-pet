import { describe, expect, it } from 'vitest';
import { COMBO_WINDOW_MS, ComboTracker } from '../../src/skills/index';

function makeTracker(): { tracker: ComboTracker; advance: (ms: number) => void } {
  let now = 5_000_000;
  return {
    tracker: new ComboTracker(() => now),
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('ComboTracker', () => {
  it('sparkle + thunder fires storm-sparkle, in either order', () => {
    const a = makeTracker();
    expect(a.tracker.noteCast('sparkle', 'star')).toBeNull();
    a.advance(800);
    expect(a.tracker.noteCast('thunder', 'arc')).toBe('storm-sparkle');

    const b = makeTracker();
    expect(b.tracker.noteCast('thunder', 'arc')).toBeNull();
    b.advance(800);
    expect(b.tracker.noteCast('sparkle', 'star')).toBe('storm-sparkle');
  });

  it('fire + snow fires steam, matched by particle types', () => {
    const { tracker, advance } = makeTracker();
    expect(tracker.noteCast('ember', 'fire')).toBeNull();
    advance(1200);
    expect(tracker.noteCast('snowfall', 'snow')).toBe('steam');
  });

  it('no combo when the gap exceeds the window', () => {
    const { tracker, advance } = makeTracker();
    tracker.noteCast('sparkle', 'star');
    advance(COMBO_WINDOW_MS + 1);
    expect(tracker.noteCast('thunder', 'arc')).toBeNull();
  });

  it('a combo fires exactly at the window edge', () => {
    const { tracker, advance } = makeTracker();
    tracker.noteCast('sparkle', 'star');
    advance(COMBO_WINDOW_MS);
    expect(tracker.noteCast('thunder', 'arc')).toBe('storm-sparkle');
  });

  it('unrelated pairs cast plainly', () => {
    const { tracker, advance } = makeTracker();
    expect(tracker.noteCast('sparkle', 'star')).toBeNull();
    advance(300);
    expect(tracker.noteCast('snowfall', 'snow')).toBeNull();
    advance(300);
    expect(tracker.noteCast('rainbow', 'rainbow')).toBeNull();
  });

  it('the same skill three times in a row fires frenzy on the third', () => {
    const { tracker, advance } = makeTracker();
    expect(tracker.noteCast('sparkle', 'star')).toBeNull();
    advance(1000);
    expect(tracker.noteCast('sparkle', 'star')).toBeNull();
    advance(1000);
    expect(tracker.noteCast('sparkle', 'star')).toBe('frenzy');
    // The streak resets: a fourth cast starts over.
    advance(1000);
    expect(tracker.noteCast('sparkle', 'star')).toBeNull();
  });

  it('a broken chain (gap too long) restarts the frenzy streak', () => {
    const { tracker, advance } = makeTracker();
    tracker.noteCast('jolt', 'spark');
    advance(1000);
    tracker.noteCast('jolt', 'spark');
    advance(COMBO_WINDOW_MS + 500);
    expect(tracker.noteCast('jolt', 'spark')).toBeNull();
    advance(1000);
    expect(tracker.noteCast('jolt', 'spark')).toBeNull();
    advance(1000);
    expect(tracker.noteCast('jolt', 'spark')).toBe('frenzy');
  });

  it('reset forgets the chain', () => {
    const { tracker, advance } = makeTracker();
    tracker.noteCast('sparkle', 'star');
    tracker.reset();
    advance(100);
    expect(tracker.noteCast('thunder', 'arc')).toBeNull();
  });
});
