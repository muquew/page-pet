import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PetInteraction, THROW_MIN_SPEED_PX_PER_SEC } from '../../src/core/index';

function pointer(type: string, x: number, y: number): MouseEvent {
  return new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
}

describe('PetInteraction', () => {
  let el: HTMLDivElement;
  let clock: { t: number };
  let onGrab: ReturnType<typeof vi.fn>;
  let onDrag: ReturnType<typeof vi.fn>;
  let onRelease: ReturnType<typeof vi.fn>;
  let onClick: ReturnType<typeof vi.fn>;
  let interaction: PetInteraction;

  beforeEach(() => {
    el = document.createElement('div');
    document.body.appendChild(el);
    clock = { t: 0 };
    onGrab = vi.fn();
    onDrag = vi.fn();
    onRelease = vi.fn();
    onClick = vi.fn();
    interaction = new PetInteraction(el, {
      onGrab,
      onDrag,
      onRelease,
      onClick,
      now: () => clock.t,
    });
  });

  it('reports grab on pointerdown and drag points on move', () => {
    el.dispatchEvent(pointer('pointerdown', 100, 100));
    expect(onGrab).toHaveBeenCalledTimes(1);
    expect(onGrab).toHaveBeenCalledWith({ x: 100, y: 100 });
    expect(interaction.active).toBe(true);

    window.dispatchEvent(pointer('pointermove', 140, 120));
    expect(onDrag).toHaveBeenCalledWith({ x: 140, y: 120 });

    clock.t = 500;
    window.dispatchEvent(pointer('pointerup', 140, 120));
    expect(onRelease).toHaveBeenCalledTimes(1);
    expect(interaction.active).toBe(false);
  });

  it('a fast flick releases with a throw-level velocity', () => {
    el.dispatchEvent(pointer('pointerdown', 100, 100));
    clock.t = 50;
    window.dispatchEvent(pointer('pointermove', 200, 100));
    clock.t = 100;
    window.dispatchEvent(pointer('pointermove', 300, 100));
    clock.t = 110;
    window.dispatchEvent(pointer('pointerup', 320, 100));

    expect(onClick).not.toHaveBeenCalled();
    expect(onRelease).toHaveBeenCalledTimes(1);
    const { vx, vy } = onRelease.mock.calls[0][0] as { vx: number; vy: number };
    // (320 - 100) px over 110 ms ≈ 2000 px/s.
    expect(vx).toBeGreaterThan(THROW_MIN_SPEED_PX_PER_SEC);
    expect(vx).toBeCloseTo(2000, -2);
    expect(vy).toBe(0);
  });

  it('a quick, near-stationary press is a click, not a release', () => {
    el.dispatchEvent(pointer('pointerdown', 100, 100));
    clock.t = 120;
    window.dispatchEvent(pointer('pointerup', 102, 101));

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onRelease).not.toHaveBeenCalled();
  });

  it('a long press without movement is a gentle release, not a click', () => {
    el.dispatchEvent(pointer('pointerdown', 100, 100));
    clock.t = 900;
    window.dispatchEvent(pointer('pointerup', 100, 100));

    expect(onClick).not.toHaveBeenCalled();
    expect(onRelease).toHaveBeenCalledTimes(1);
    expect(onRelease).toHaveBeenCalledWith({ vx: 0, vy: 0 });
  });

  it('pointercancel ends the gesture as a gentle release', () => {
    el.dispatchEvent(pointer('pointerdown', 100, 100));
    clock.t = 50;
    window.dispatchEvent(pointer('pointermove', 200, 100));
    window.dispatchEvent(pointer('pointercancel', 200, 100));

    expect(onRelease).toHaveBeenCalledTimes(1);
    expect(onRelease).toHaveBeenCalledWith({ vx: 0, vy: 0 });
    expect(interaction.active).toBe(false);

    // The gesture is over: later moves do nothing.
    window.dispatchEvent(pointer('pointermove', 300, 100));
    expect(onDrag).toHaveBeenCalledTimes(1);
  });

  it('window blur ends the gesture as a gentle release', () => {
    el.dispatchEvent(pointer('pointerdown', 100, 100));
    window.dispatchEvent(new Event('blur'));

    expect(onRelease).toHaveBeenCalledTimes(1);
    expect(onRelease).toHaveBeenCalledWith({ vx: 0, vy: 0 });
    expect(interaction.active).toBe(false);
  });
});
