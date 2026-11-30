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

  it('tilt applies its class and cleans up after the duration', () => {
    effects.apply(el, 'tilt', 900);
    expect(el.classList.contains(effectClassName('tilt'))).toBe(true);
    vi.advanceTimersByTime(900);
    expect(el.classList.contains(effectClassName('tilt'))).toBe(false);
    expect(el.style.animationDuration).toBe('');
  });

  describe('scatter', () => {
    const HTML = 'Hello <b>brave</b> world';

    beforeEach(() => {
      el.innerHTML = HTML;
    });

    it('wraps direct text into letter spans, leaving child elements alone', () => {
      effects.apply(el, 'scatter', 1100);
      const letters = el.querySelectorAll('.page-pet-fx-letter');
      // "Hello " (5 letters) + " world" (5 letters); the <b> is untouched.
      expect(letters.length).toBe(10);
      expect(el.querySelector('b')?.textContent).toBe('brave');
      expect(el.textContent).toBe('Hello brave world');
      for (const span of letters) {
        expect((span as HTMLElement).style.transform).toMatch(/rotate\(.+deg\)/);
      }
    });

    it('restores the original innerHTML byte-exact when the effect ends', () => {
      effects.apply(el, 'scatter', 1100);
      expect(el.innerHTML).not.toBe(HTML);
      vi.advanceTimersByTime(1100);
      expect(el.innerHTML).toBe(HTML);
      expect(el.classList.contains(effectClassName('scatter'))).toBe(false);
    });

    it('restores the original innerHTML on destroy mid-scatter', () => {
      effects.apply(el, 'scatter', 1100);
      effects.destroy();
      expect(el.innerHTML).toBe(HTML);
      expect(document.getElementById(EFFECTS_STYLE_ID)).toBeNull();
    });

    it('a second scatter only refreshes — letters are not wrapped twice', () => {
      effects.apply(el, 'scatter', 1100);
      const count = el.querySelectorAll('.page-pet-fx-letter').length;
      vi.advanceTimersByTime(500);
      effects.apply(el, 'scatter', 1100);
      expect(el.querySelectorAll('.page-pet-fx-letter').length).toBe(count);
      // Refreshed: still scattered 1000 ms after the first hit…
      vi.advanceTimersByTime(1000);
      expect(el.querySelectorAll('.page-pet-fx-letter').length).toBe(count);
      // …and restored once the refreshed duration elapses.
      vi.advanceTimersByTime(100);
      expect(el.innerHTML).toBe(HTML);
    });

    it('another effect on a scattered element restores it first', () => {
      effects.apply(el, 'scatter', 1100);
      effects.apply(el, 'glow', 800);
      expect(el.innerHTML).toBe(HTML);
      expect(el.classList.contains(effectClassName('glow'))).toBe(true);
      expect(el.classList.contains(effectClassName('scatter'))).toBe(false);
    });
  });

  describe('shatter', () => {
    it('reports rect + sampled color to the shard spawner and cleans up', () => {
      const infos: Array<{ x: number; y: number; width: number; height: number; color: string }> =
        [];
      const fx = new ElementEffects(document, { onShatter: (info) => infos.push(info) });
      el.getBoundingClientRect = () =>
        ({
          x: 10,
          y: 20,
          width: 120,
          height: 48,
          top: 20,
          left: 10,
          right: 130,
          bottom: 68,
        }) as DOMRect;
      fx.apply(el, 'shatter', 900);
      expect(infos).toHaveLength(1);
      expect(infos[0]).toMatchObject({ x: 10, y: 20, width: 120, height: 48 });
      // jsdom reports no background → the gray fallback kicks in.
      expect(infos[0].color).toBe('rgb(128, 128, 128)');
      expect(el.classList.contains(effectClassName('shatter'))).toBe(true);
      vi.advanceTimersByTime(900);
      expect(el.classList.contains(effectClassName('shatter'))).toBe(false);
      fx.destroy();
    });
  });
});
