import { describe, expect, it } from 'vitest';
import { SpeechBubble } from '../../src/skills/bubble';

function makeBubble(): { bubble: SpeechBubble; container: HTMLDivElement } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return { bubble: new SpeechBubble(container), container };
}

describe('SpeechBubble', () => {
  it('shows a message immediately and hides it after its duration', () => {
    const { bubble } = makeBubble();
    expect(bubble.say('hello', 1000)).toBe(true);
    expect(bubble.visible).toBe(true);
    expect(bubble.currentText).toBe('hello');

    bubble.update(999, 100, 200);
    expect(bubble.visible).toBe(true);
    bubble.update(1, 100, 200);
    expect(bubble.visible).toBe(false);
    expect(bubble.currentText).toBeNull();
    bubble.destroy();
  });

  it('positions the bubble over the given point', () => {
    const { bubble, container } = makeBubble();
    bubble.say('hi', 1000);
    bubble.update(0, 320, 240);
    const el = container.querySelector('[data-page-pet-bubble]') as HTMLElement;
    expect(el.style.left).toBe('320px');
    expect(el.style.top).toBe('232px');
    expect(el.textContent).toBe('hi');
    bubble.destroy();
  });

  it('plays queued messages in order, each for its own duration', () => {
    const { bubble } = makeBubble();
    bubble.say('one', 500);
    bubble.say('two', 300);
    bubble.say('three', 200);
    expect(bubble.queuedCount).toBe(2);

    bubble.update(500, 0, 0);
    expect(bubble.currentText).toBe('two');
    bubble.update(300, 0, 0);
    expect(bubble.currentText).toBe('three');
    bubble.update(200, 0, 0);
    expect(bubble.visible).toBe(false);
    bubble.destroy();
  });

  it('drops messages beyond the queue cap', () => {
    const { bubble } = makeBubble();
    expect(bubble.say('a', 1000)).toBe(true);
    expect(bubble.say('b', 1000)).toBe(true);
    expect(bubble.say('c', 1000)).toBe(true);
    expect(bubble.say('d', 1000)).toBe(false);
    expect(bubble.queuedCount).toBe(2);
    bubble.destroy();
  });

  it('destroy clears the queue and removes the element', () => {
    const { bubble, container } = makeBubble();
    bubble.say('x', 1000);
    bubble.say('y', 1000);
    bubble.destroy();
    expect(bubble.visible).toBe(false);
    expect(bubble.queuedCount).toBe(0);
    expect(container.querySelector('[data-page-pet-bubble]')).toBeNull();
  });
});
