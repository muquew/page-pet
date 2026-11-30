import { afterEach, describe, expect, it } from 'vitest';
import { destroy, init } from '../src/index';

describe('page-pet skeleton lifecycle', () => {
  afterEach(() => {
    destroy();
    document.body.innerHTML = '';
  });

  it('mounts a <web-pet> element with a shadow overlay on init', () => {
    init({});

    const el = document.querySelector('web-pet');
    expect(el).not.toBeNull();

    const container = el?.shadowRoot?.querySelector<HTMLElement>('[data-page-pet-root]');
    expect(container).not.toBeNull();
    // The overlay must cover the viewport without ever intercepting clicks.
    expect(container?.style.position).toBe('fixed');
    expect(container?.style.pointerEvents).toBe('none');
  });

  it('removes the element on destroy', () => {
    init({});
    expect(document.querySelector('web-pet')).not.toBeNull();

    destroy();
    expect(document.querySelector('web-pet')).toBeNull();
  });

  it('is idempotent: a second init does not mount a second element', () => {
    init({});
    init({});
    expect(document.querySelectorAll('web-pet')).toHaveLength(1);
  });
});
