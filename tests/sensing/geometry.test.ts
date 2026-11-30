import { describe, expect, it } from 'vitest';
import { GeometryTable } from '../../src/sensing/index';
import type { ClassifiedEntry, ElementKind, Rect, ViewportInfo } from '../../src/sensing/index';

const VP: ViewportInfo = { width: 1000, height: 700, scrollX: 0, scrollY: 0 };

function entry(id: number, kind: ElementKind, rect: Rect, fixed = false): ClassifiedEntry {
  return { id, el: null, kind, rect, fixed, forceStand: false };
}

describe('GeometryTable surfaces', () => {
  it('derives platforms only from standable kinds above the size gates', () => {
    const table = new GeometryTable(
      [
        entry(1, 'card', { x: 0, y: 0, width: 200, height: 100 }),
        entry(2, 'text', { x: 0, y: 200, width: 200, height: 100 }), // not standable
        entry(3, 'card', { x: 0, y: 400, width: 20, height: 100 }), // too narrow (< 24)
        entry(4, 'card', { x: 0, y: 600, width: 200, height: 8 }), // too short (< 12)
      ],
      { petWidthPx: 0, petHeightPx: 0 },
    );
    expect(table.surfaces.map((s) => s.elementId)).toEqual([1]);
    expect(table.entries).toHaveLength(4); // small/text entries remain watch targets
  });

  it('gates platform width by the pet width', () => {
    const table = new GeometryTable([entry(1, 'card', { x: 0, y: 0, width: 60, height: 100 })], {
      petWidthPx: 96,
    });
    expect(table.surfaces).toHaveLength(0);
  });

  it('marks climbable only for climbable kinds taller than the pet', () => {
    const table = new GeometryTable(
      [
        entry(1, 'card', { x: 0, y: 0, width: 200, height: 300 }),
        entry(2, 'card', { x: 300, y: 0, width: 200, height: 50 }),
        entry(3, 'media', { x: 600, y: 0, width: 200, height: 300 }),
      ],
      { petHeightPx: 96 },
    );
    const byId = new Map(table.surfaces.map((s) => [s.elementId, s.climbable]));
    expect(byId.get(1)).toBe(true);
    expect(byId.get(2)).toBe(false); // shorter than the pet
    expect(byId.get(3)).toBe(false); // media is standable, not climbable
  });
});

describe('GeometryTable.surfaceBelow', () => {
  const table = new GeometryTable([
    entry(1, 'card', { x: 100, y: 300, width: 300, height: 200 }),
    entry(2, 'card', { x: 100, y: 550, width: 300, height: 100 }),
  ]);

  it('picks the highest surface at or below the point', () => {
    expect(table.surfaceBelow(200, 100, VP).elementId).toBe(1); // top 300
    expect(table.surfaceBelow(200, 350, VP).elementId).toBe(2); // top 550
    expect(table.surfaceBelow(200, 300, VP).elementId).toBe(1); // standing on it
  });

  it('falls back to the viewport floor', () => {
    const below = table.surfaceBelow(200, 600, VP);
    expect(below.kind).toBe('floor');
    expect(below.top).toBe(700);
    // Outside every platform's x-range: also the floor.
    expect(table.surfaceBelow(50, 100, VP).kind).toBe('floor');
    expect(table.surfaceBelow(450, 100, VP).kind).toBe('floor');
  });

  it('converts document space to viewport space with scroll offsets', () => {
    const scrolled: ViewportInfo = { width: 1000, height: 700, scrollX: 0, scrollY: 200 };
    const hit = table.surfaceBelow(200, 100, scrolled);
    expect(hit.elementId).toBe(1);
    expect(hit.top).toBe(100); // doc top 300 - scrollY 200
  });

  it('keeps fixed surfaces in viewport space regardless of scroll', () => {
    const fixedTable = new GeometryTable([
      entry(9, 'nav', { x: 0, y: 0, width: 1000, height: 50 }, true),
    ]);
    const scrolled: ViewportInfo = { width: 1000, height: 700, scrollX: 0, scrollY: 500 };
    const resolved = fixedTable.surfaceForElement(9, scrolled);
    expect(resolved?.top).toBe(0);
    expect(fixedTable.surfaceBelow(500, 0, scrolled).elementId).toBe(9);
  });
});

describe('GeometryTable lookups', () => {
  const table = new GeometryTable([
    entry(1, 'card', { x: 100, y: 300, width: 300, height: 200 }),
    entry(2, 'heading', { x: 500, y: 100, width: 200, height: 40 }),
  ]);

  it('surfaceForElement resolves and reports missing elements', () => {
    expect(table.surfaceForElement(2, VP)?.top).toBe(100);
    expect(table.surfaceForElement(99, VP)).toBeNull();
  });

  it('surfacesInRect returns intersecting surfaces only', () => {
    const hits = table.surfacesInRect({ x: 0, y: 250, width: 1000, height: 100 }, VP);
    expect(hits.map((s) => s.elementId)).toEqual([1]);
    expect(table.surfacesInRect({ x: 0, y: 600, width: 100, height: 50 }, VP)).toEqual([]);
  });

  it('platforms lists climbable surfaces', () => {
    const tall = new GeometryTable([entry(1, 'card', { x: 0, y: 0, width: 200, height: 300 })], {
      petHeightPx: 96,
    });
    expect(tall.platforms(VP).map((s) => s.elementId)).toEqual([1]);
    // The lookups table was built without a pet height, so its card
    // (200 tall) clears the > 0 gate and counts as climbable too.
    expect(table.platforms(VP).map((s) => s.elementId)).toEqual([1]);
  });
});
