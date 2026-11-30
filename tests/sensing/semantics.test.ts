import { describe, expect, it } from 'vitest';
import { classifyElement, classifySemantics, SensingEngine } from '../../src/sensing/index';
import type {
  ElementFacts,
  GeometryProvider,
  ViewportInfo,
} from '../../src/sensing/index';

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
    text: '',
    textLength: 0,
    typeAttr: null,
    ...overrides,
  };
}

describe('classifySemantics', () => {
  it('flags video elements (geometric kind stays media)', () => {
    const f = facts({ tagName: 'VIDEO' });
    expect(classifySemantics(f).has('video')).toBe(true);
    expect(classifyElement(f)).toBe('media');
    expect(classifySemantics(facts({ tagName: 'IMG' })).has('video')).toBe(false);
  });

  it('flags short direct texts carrying a currency amount as prices', () => {
    expect(classifySemantics(facts({ tagName: 'SPAN', text: '¥ 1,299' })).has('price')).toBe(true);
    expect(classifySemantics(facts({ text: '$49.99' })).has('price')).toBe(true);
    expect(classifySemantics(facts({ text: '49元' })).has('price')).toBe(true);
    expect(classifySemantics(facts({ text: '1,299 €' })).has('price')).toBe(true);
    // No currency marker, no price.
    expect(classifySemantics(facts({ text: '1,299' })).has('price')).toBe(false);
    expect(classifySemantics(facts({ text: 'Free shipping' })).has('price')).toBe(false);
    expect(classifySemantics(facts({ text: '' })).has('price')).toBe(false);
  });

  it('does not flag long prose that merely mentions money', () => {
    const prose =
      'Our pricing philosophy is simple: the basic plan started at $5 back in 2019 and has barely moved since.';
    expect(prose.length).toBeGreaterThan(80);
    expect(classifySemantics(facts({ tagName: 'P', text: prose })).has('price')).toBe(false);
  });

  it('flags forms and submit controls as form', () => {
    expect(classifySemantics(facts({ tagName: 'FORM' })).has('form')).toBe(true);
    expect(classifySemantics(facts({ tagName: 'BUTTON', typeAttr: 'submit' })).has('form')).toBe(true);
    expect(classifySemantics(facts({ tagName: 'INPUT', typeAttr: 'submit' })).has('form')).toBe(true);
    expect(classifySemantics(facts({ tagName: 'INPUT', typeAttr: 'image' })).has('form')).toBe(true);
    expect(classifySemantics(facts({ tagName: 'BUTTON', typeAttr: 'button' })).has('form')).toBe(false);
    expect(classifySemantics(facts({ tagName: 'INPUT', typeAttr: 'text' })).has('form')).toBe(false);
  });

  it('flags articles: landmarks and large text blocks', () => {
    expect(classifySemantics(facts({ tagName: 'ARTICLE' })).has('article')).toBe(true);
    expect(classifySemantics(facts({ tagName: 'MAIN' })).has('article')).toBe(true);
    expect(classifySemantics(facts({ role: 'main' })).has('article')).toBe(true);
    expect(classifySemantics(facts({ textLength: 800 })).has('article')).toBe(true);
    expect(classifySemantics(facts({ textLength: 100 })).has('article')).toBe(false);
    // A large *inline* blob is not an article block.
    expect(classifySemantics(facts({ textLength: 800, display: 'inline' })).has('article')).toBe(false);
  });

  it('returns an empty set for ordinary elements', () => {
    expect(classifySemantics(facts({})).size).toBe(0);
  });
});

interface FakeEl {
  handle: object;
  facts: ElementFacts | null;
  petOwned?: boolean;
}

/** A GeometryProvider over fabricated elements — no layout involved. */
class FakeProvider implements GeometryProvider {
  readonly els: FakeEl[] = [];
  vp: ViewportInfo = { width: 1000, height: 700, scrollX: 0, scrollY: 0 };
  private readonly byHandle = new Map<object, FakeEl>();

  add(el: FakeEl): object {
    this.els.push(el);
    this.byHandle.set(el.handle, el);
    return el.handle;
  }

  candidates(): Iterable<Element> {
    return this.els.map((e) => e.handle) as unknown as Element[];
  }

  facts(el: Element): ElementFacts | null {
    return this.byHandle.get(el as unknown as object)?.facts ?? null;
  }

  viewport(): ViewportInfo {
    return this.vp;
  }

  isPetOwned(el: Element): boolean {
    return this.byHandle.get(el as unknown as object)?.petOwned ?? false;
  }
}

describe('SensingEngine semantics', () => {
  it('carries semantic flags from facts onto table entries', () => {
    const provider = new FakeProvider();
    provider.add({ handle: {}, facts: facts({ tagName: 'VIDEO' }) });
    provider.add({
      handle: {},
      facts: facts({ tagName: 'SPAN', display: 'inline', text: '¥ 1,299' }),
    });
    provider.add({ handle: {}, facts: facts({ tagName: 'FORM' }) });
    provider.add({ handle: {}, facts: facts({ tagName: 'DIV' }) });

    const table = new SensingEngine(provider, { petWidthPx: 96, petHeightPx: 96 }).scan();
    expect(table.entries).toHaveLength(4);
    expect(table.entries[0].semantics?.has('video')).toBe(true);
    expect(table.entries[1].semantics?.has('price')).toBe(true);
    expect(table.entries[2].semantics?.has('form')).toBe(true);
    expect(table.entries[3].semantics?.size).toBe(0);
  });
});
