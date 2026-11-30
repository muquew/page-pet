import { describe, expect, it } from 'vitest';
import { SensingEngine } from '../../src/sensing/index';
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
    ...overrides,
  };
}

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

function makeEngine(provider: FakeProvider): SensingEngine {
  return new SensingEngine(provider, { petWidthPx: 96, petHeightPx: 96 });
}

describe('SensingEngine.scan', () => {
  it('excludes invisible, zero-size and pet-owned elements', () => {
    const provider = new FakeProvider();
    provider.add({ handle: {}, facts: facts({ display: 'none' }) });
    provider.add({ handle: {}, facts: facts({ visibility: 'hidden' }) });
    provider.add({ handle: {}, facts: facts({ rect: { x: 0, y: 0, width: 0, height: 50 } }) });
    provider.add({ handle: {}, facts: facts({ tagName: 'NAV' }), petOwned: true });
    provider.add({ handle: {}, facts: facts({ tagName: 'NAV' }) });

    const table = makeEngine(provider).scan();
    expect(table.entries).toHaveLength(1);
    expect(table.entries[0].kind).toBe('nav');
  });

  it('keeps tiny elements as watch targets but gives them no platform', () => {
    const provider = new FakeProvider();
    provider.add({
      handle: {},
      facts: facts({ hasBorder: true, rect: { x: 0, y: 0, width: 10, height: 5 } }),
    });
    const table = makeEngine(provider).scan();
    expect(table.entries).toHaveLength(1);
    expect(table.surfaces).toHaveLength(0);
  });

  it('skips near-page-sized wrapper elements', () => {
    const provider = new FakeProvider();
    provider.add({ handle: {}, facts: facts({ rect: { x: 0, y: 0, width: 1000, height: 700 } }) });
    provider.add({
      handle: {},
      facts: facts({ tagName: 'IMG', rect: { x: 10, y: 10, width: 300, height: 200 } }),
    });
    const table = makeEngine(provider).scan();
    expect(table.entries.map((e) => e.kind)).toEqual(['media']);
  });

  it('skips elements outside the scanned window around the viewport', () => {
    const provider = new FakeProvider();
    provider.add({
      handle: {},
      facts: facts({ tagName: 'IMG', rect: { x: 0, y: 5000, width: 300, height: 200 } }),
    });
    provider.add({
      handle: {},
      facts: facts({ tagName: 'IMG', rect: { x: 0, y: 100, width: 300, height: 200 } }),
    });
    const table = makeEngine(provider).scan();
    expect(table.entries).toHaveLength(1);
    expect(table.entries[0].rect.y).toBe(100);
  });

  it('honours data-pet markers: ignore excludes, stand forces a platform', () => {
    const provider = new FakeProvider();
    provider.add({ handle: {}, facts: facts({ tagName: 'NAV', dataPet: 'ignore' }) });
    provider.add({
      handle: {},
      facts: facts({ tagName: 'P', dataPet: 'stand', rect: { x: 0, y: 0, width: 300, height: 40 } }),
    });
    const table = makeEngine(provider).scan();
    expect(table.entries).toHaveLength(1);
    expect(table.entries[0].kind).toBe('text');
    expect(table.surfaces).toHaveLength(1); // forced despite text not being standable
  });

  it('caps the candidate count', () => {
    const provider = new FakeProvider();
    for (let i = 0; i < 350; i++) provider.add({ handle: {}, facts: facts({}) });
    const table = makeEngine(provider).scan();
    expect(table.entries).toHaveLength(300);
  });

  it('assigns stable ids across rescans', () => {
    const provider = new FakeProvider();
    provider.add({ handle: {}, facts: facts({ tagName: 'NAV' }) });
    const engine = makeEngine(provider);
    const first = engine.scan().entries[0].id;
    const second = engine.scan().entries[0].id;
    expect(second).toBe(first);
  });

  it('entryForElement walks up to the closest classified ancestor', () => {
    const provider = new FakeProvider();
    const parent = provider.add({ handle: {}, facts: facts({ hasBorder: true }) });
    const child = provider.add({ handle: {}, facts: null });
    const engine = makeEngine(provider);
    engine.scan();
    // Fabricate the parent link the DOM would provide.
    const childEl = child as unknown as { parentElement: unknown };
    childEl.parentElement = parent;
    expect(engine.entryForElement(child as unknown as Element)?.kind).toBe('card');
    expect(engine.entryForElement(parent as unknown as Element)?.kind).toBe('card');
  });

  it('world() degrades to floor-only when nothing was sensed', () => {
    const provider = new FakeProvider();
    const engine = makeEngine(provider);
    engine.scan();
    const below = engine.world().surfaceBelow(100, 100);
    expect(below.kind).toBe('floor');
    expect(below.top).toBe(700);
    expect(engine.world().platforms()).toEqual([]);
  });
});

describe('SensingEngine external-change wiring (frame-watching providers)', () => {
  it('registers on start, rebuilds on external change, unregisters on stop', async () => {
    class ExternalProvider extends FakeProvider {
      callback: (() => void) | null = null;
      setOnExternalChange(cb: (() => void) | null): void {
        this.callback = cb;
      }
    }
    const provider = new ExternalProvider();
    provider.add({ handle: {}, facts: facts({ tagName: 'NAV' }) });
    let scans = 0;
    const engine = new SensingEngine(provider, {
      petWidthPx: 96,
      petHeightPx: 96,
      rebuildDebounceMs: 10,
      onTableChange: () => {
        scans += 1;
      },
    });
    engine.start();
    expect(provider.callback).not.toBeNull();
    expect(scans).toBe(1);

    provider.callback?.();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(scans).toBe(2);

    engine.stop();
    expect(provider.callback).toBeNull();
  });
});
