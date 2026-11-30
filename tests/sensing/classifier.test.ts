import { describe, expect, it } from 'vitest';
import { classifyElement } from '../../src/sensing/index';
import type { ElementFacts } from '../../src/sensing/index';

function facts(overrides: Partial<ElementFacts> = {}): ElementFacts {
  return {
    tagName: 'DIV',
    role: null,
    rect: { x: 0, y: 0, width: 200, height: 100 },
    fixed: false,
    display: 'block',
    visibility: 'visible',
    cursor: 'auto',
    hasBorder: false,
    hasBackground: false,
    hasShadow: false,
    hasOnclick: false,
    dataPet: null,
    ...overrides,
  };
}

describe('classifyElement', () => {
  it('classifies navigation landmarks as nav', () => {
    expect(classifyElement(facts({ tagName: 'NAV' }))).toBe('nav');
    expect(classifyElement(facts({ tagName: 'HEADER' }))).toBe('nav');
    expect(classifyElement(facts({ role: 'navigation' }))).toBe('nav');
  });

  it('classifies media elements', () => {
    expect(classifyElement(facts({ tagName: 'IMG' }))).toBe('media');
    expect(classifyElement(facts({ tagName: 'VIDEO' }))).toBe('media');
    expect(classifyElement(facts({ tagName: 'PICTURE' }))).toBe('media');
  });

  it('classifies headings', () => {
    expect(classifyElement(facts({ tagName: 'H1' }))).toBe('heading');
    expect(classifyElement(facts({ tagName: 'H6' }))).toBe('heading');
  });

  it('classifies interactive elements', () => {
    expect(classifyElement(facts({ tagName: 'BUTTON' }))).toBe('interactive');
    expect(classifyElement(facts({ tagName: 'A' }))).toBe('interactive');
    expect(classifyElement(facts({ tagName: 'INPUT' }))).toBe('interactive');
    expect(classifyElement(facts({ role: 'button' }))).toBe('interactive');
    expect(classifyElement(facts({ hasOnclick: true }))).toBe('interactive');
    expect(classifyElement(facts({ cursor: 'pointer' }))).toBe('interactive');
  });

  it('classifies styled block containers as cards', () => {
    expect(classifyElement(facts({ hasBorder: true }))).toBe('card');
    expect(classifyElement(facts({ hasBackground: true }))).toBe('card');
    expect(classifyElement(facts({ hasShadow: true, display: 'flex' }))).toBe('card');
    // Inline and unstyled blocks are not cards.
    expect(classifyElement(facts({ hasBorder: true, display: 'inline' }))).toBe('generic');
    expect(classifyElement(facts({}))).toBe('generic');
  });

  it('classifies prose elements as text', () => {
    expect(classifyElement(facts({ tagName: 'P' }))).toBe('text');
    expect(classifyElement(facts({ tagName: 'LI', display: 'list-item' }))).toBe('text');
    expect(classifyElement(facts({ tagName: 'SPAN', display: 'block' }))).toBe('text');
    expect(classifyElement(facts({ tagName: 'SPAN', display: 'inline' }))).toBe('generic');
  });

  it('prefers structural kinds over pointer affordances', () => {
    // A linked image is media; a clickable nav is still nav.
    expect(classifyElement(facts({ tagName: 'IMG', cursor: 'pointer' }))).toBe('media');
    expect(classifyElement(facts({ tagName: 'NAV', cursor: 'pointer' }))).toBe('nav');
  });
});
