import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EFFECTS_STYLE_ID,
  ElementEffects,
  effectClassName,
} from '../../src/skills/effects';

describe('ElementEffects', () => {
  let effects: ElementEffects;
  let el: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    effects = new ElementEffects(document);
    el = document.createElement('div');
    document.body.appendChild(el);
  });

  afterEach(() => {
    effects.destroy();
    el.remove();
    vi.useRealTimers();
  });

  it('injects the shared style element exactly once', () => {
    const other = document.createElement('div');
    document.body.appendChild(other);
    effects.apply(el, 'glow', 800);
    effects.apply(other, 'shake', 800);
    expect(document.querySelectorAll(`#${EFFECTS_STYLE_ID}`)).toHaveLength(1);
    expect(effects.styleInjected).toBe(true);
    other.remove();
  });

  it('applies the marker class and removes it after the duration', () => {
    effects.apply(el, 'glow', 800);
    expect(el.classList.contains(effectClassName('glow'))).toBe(true);
    expect(el.style.animationDuration).toBe('800ms');
    expect(effects.activeCount).toBe(1);

    vi.advanceTimersByTime(799);
    expect(el.classList.contains(effectClassName('glow'))).toBe(true);
    vi.advanceTimersByTime(1);
    expect(el.classList.contains(effectClassName('glow'))).toBe(false);
    expect(el.style.animationDuration).toBe('');
    expect(effects.activeCount).toBe(0);
  });

  it('re-hitting an element refreshes the duration instead of stacking', () => {
    effects.apply(el, 'bounce', 600);
    vi.advanceTimersByTime(500);
    effects.apply(el, 'bounce', 600);
    expect(effects.activeCount).toBe(1);
    vi.advanceTimersByTime(500);
    // 1000 ms after the first hit, 500 after the refresh: still on.
    expect(el.classList.contains(effectClassName('bounce'))).toBe(true);
    vi.advanceTimersByTime(100);
    expect(el.classList.contains(effectClassName('bounce'))).toBe(false);
  });

  it('destroy mid-effect removes classes, timers and the style element', () => {
    effects.apply(el, 'flip', 900);
    const other = document.createElement('div');
    document.body.appendChild(other);
    effects.apply(other, 'shake', 900);

    effects.destroy();
    expect(el.classList.contains(effectClassName('flip'))).toBe(false);
    expect(other.classList.contains(effectClassName('shake'))).toBe(false);
    expect(effects.activeCount).toBe(0);
    expect(document.getElementById(EFFECTS_STYLE_ID)).toBeNull();
    expect(effects.styleInjected).toBe(false);

    // Timers are gone too: nothing reappears or throws later.
    vi.advanceTimersByTime(5000);
    expect(el.classList.length).toBe(0);
    other.remove();
  });

  it('destroy is idempotent', () => {
    effects.apply(el, 'glow', 800);
    effects.destroy();
    expect(() => effects.destroy()).not.toThrow();
  });
});
