/**
 * Geometry table (docs/DESIGN.md §7.3): the standable top edges derived
 * from classified elements, plus viewport-space queries over them.
 *
 * Surfaces are stored in document space (viewport space for fixed
 * elements); queries take the current {@link ViewportInfo} and convert
 * on the fly, so a scroll is pure arithmetic — never a rescan.
 */

import type {
  ClassifiedEntry,
  ElementKind,
  Rect,
  ResolvedSurface,
  Surface,
  ViewportInfo,
} from './types';

/** Kinds whose top edge the pet may stand on. */
export const STANDABLE_KINDS: ReadonlySet<ElementKind> = new Set([
  'nav',
  'card',
  'media',
  'heading',
  'interactive',
  'generic',
]);

/** Kinds whose side the pet may climb (further gated by element height). */
export const CLIMBABLE_KINDS: ReadonlySet<ElementKind> = new Set(['nav', 'card', 'generic']);

/** Elements smaller than this never become platforms (watch targets only). */
export const MIN_PLATFORM_WIDTH_PX = 24;
export const MIN_PLATFORM_HEIGHT_PX = 12;

/** Vertical slack when deciding whether a surface is "at" a point. */
const SURFACE_EPS_PX = 2;

export interface GeometryTableOptions {
  /** The pet's frame width: platforms must be at least this wide. */
  petWidthPx?: number;
  /** The pet's frame height: climbable elements must be taller. */
  petHeightPx?: number;
}

export class GeometryTable {
  readonly entries: readonly ClassifiedEntry[];
  readonly surfaces: readonly Surface[];
  private readonly byId = new Map<number, ClassifiedEntry>();
  private readonly surfaceById = new Map<number, Surface>();

  constructor(entries: readonly ClassifiedEntry[], options: GeometryTableOptions = {}) {
    this.entries = entries;
    const minWidth = Math.max(MIN_PLATFORM_WIDTH_PX, options.petWidthPx ?? 0);
    const petHeight = options.petHeightPx ?? 0;
    const surfaces: Surface[] = [];
    for (const entry of entries) {
      this.byId.set(entry.id, entry);
      const { rect } = entry;
      const standable = STANDABLE_KINDS.has(entry.kind) || entry.forceStand;
      if (!standable) continue;
      if (rect.width < minWidth || rect.height < MIN_PLATFORM_HEIGHT_PX) continue;
      const surface: Surface = {
        elementId: entry.id,
        kind: entry.kind,
        el: entry.el,
        fixed: entry.fixed,
        x1: rect.x,
        x2: rect.x + rect.width,
        top: rect.y,
        bottom: rect.y + rect.height,
        climbable: CLIMBABLE_KINDS.has(entry.kind) && rect.height > petHeight,
      };
      surfaces.push(surface);
      this.surfaceById.set(entry.id, surface);
    }
    this.surfaces = surfaces;
  }

  entryById(id: number): ClassifiedEntry | null {
    return this.byId.get(id) ?? null;
  }

  /**
   * The highest surface whose top edge is at or below the viewport-space
   * point (x, y) — i.e. the smallest top that is still >= y (within
   * epsilon). Falls back to the implicit viewport floor.
   */
  surfaceBelow(
    x: number,
    y: number,
    vp: ViewportInfo,
    exclude?: (surface: ResolvedSurface) => boolean,
  ): ResolvedSurface {
    const docX = x + vp.scrollX;
    const docY = y + vp.scrollY;
    let best: Surface | null = null;
    let bestDocTop = Infinity;
    for (const surface of this.surfaces) {
      const docTop = surface.fixed ? surface.top + vp.scrollY : surface.top;
      const docX1 = surface.fixed ? surface.x1 + vp.scrollX : surface.x1;
      const docX2 = surface.fixed ? surface.x2 + vp.scrollX : surface.x2;
      if (docX < docX1 || docX > docX2) continue;
      if (docTop < docY - SURFACE_EPS_PX) continue;
      if (docTop >= bestDocTop) continue;
      if (exclude && exclude(this.resolve(surface, vp))) continue;
      best = surface;
      bestDocTop = docTop;
    }
    return best ? this.resolve(best, vp) : floorSurface(vp);
  }

  /** Fresh viewport-space resolution of one element's surface. */
  surfaceForElement(elementId: number, vp: ViewportInfo): ResolvedSurface | null {
    const surface = this.surfaceById.get(elementId);
    return surface ? this.resolve(surface, vp) : null;
  }

  /** Resolved surfaces whose element rect intersects a viewport rect. */
  surfacesInRect(rect: Rect, vp: ViewportInfo): ResolvedSurface[] {
    const out: ResolvedSurface[] = [];
    for (const surface of this.surfaces) {
      const r = this.resolve(surface, vp);
      if (r.x1 < rect.x + rect.width && r.x2 > rect.x && r.top < rect.y + rect.height && r.bottom > rect.y) {
        out.push(r);
      }
    }
    return out;
  }

  /** All climbable platform surfaces, resolved to viewport space. */
  platforms(vp: ViewportInfo): ResolvedSurface[] {
    return this.surfaces.filter((s) => s.climbable).map((s) => this.resolve(s, vp));
  }

  /** An entry's rect converted to viewport space. */
  entryViewportRect(entry: ClassifiedEntry, vp: ViewportInfo): Rect {
    if (entry.fixed) return { ...entry.rect };
    return {
      x: entry.rect.x - vp.scrollX,
      y: entry.rect.y - vp.scrollY,
      width: entry.rect.width,
      height: entry.rect.height,
    };
  }

  private resolve(surface: Surface, vp: ViewportInfo): ResolvedSurface {
    if (surface.fixed) {
      return {
        elementId: surface.elementId,
        kind: surface.kind,
        el: surface.el,
        top: surface.top,
        x1: surface.x1,
        x2: surface.x2,
        bottom: surface.bottom,
        climbable: surface.climbable,
      };
    }
    return {
      elementId: surface.elementId,
      kind: surface.kind,
      el: surface.el,
      top: surface.top - vp.scrollY,
      x1: surface.x1 - vp.scrollX,
      x2: surface.x2 - vp.scrollX,
      bottom: surface.bottom - vp.scrollY,
      climbable: surface.climbable,
    };
  }
}

/** The implicit viewport floor: always available, spans the viewport. */
export function floorSurface(vp: ViewportInfo): ResolvedSurface {
  return {
    elementId: null,
    kind: 'floor',
    el: null,
    top: vp.height,
    x1: 0,
    x2: vp.width,
    bottom: vp.height,
    climbable: false,
  };
}
