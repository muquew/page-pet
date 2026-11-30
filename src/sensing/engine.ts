/**
 * Sensing engine: scans the host document into a {@link GeometryTable}
 * and keeps it fresh (docs/DESIGN.md §7.1, §7.4).
 *
 * Freshness strategy: mutations, resizes and body resizes schedule a
 * debounced rebuild. Scrolling needs no rebuild while the viewport
 * stays inside the scanned window (the scan covers the viewport plus
 * one screen above and below, in document space); leaving that window
 * schedules a rebuild. When a scan yields no platforms the table is
 * simply empty and the pet degrades to floor-only mode (docs §7.5).
 */

import { classifyElement, classifySemantics } from './classifier';
import { GeometryTable } from './geometry';
import type {
  ClassifiedEntry,
  GeometryProvider,
  Rect,
  ResolvedSurface,
  SurfaceWorld,
  ViewportInfo,
} from './types';

export interface SensingEngineOptions {
  /** Hard cap on classified candidates per scan (docs §7.1). */
  maxCandidates?: number;
  /** Pet frame width: minimum platform width. */
  petWidthPx?: number;
  /** Pet frame height: climbability size gate. */
  petHeightPx?: number;
  /** Debounce for observer-driven rebuilds, ms. */
  rebuildDebounceMs?: number;
  /**
   * Forbidden zones in viewport space (docs/SPEC.md §4). Surfaces whose
   * element rect intersects a zone are hidden from the world view, so
   * the pet never stands in a zone.
   */
  forbiddenZones?: () => Rect[];
  /** Called after every rebuild with the new table. */
  onTableChange?: (table: GeometryTable) => void;
}

const DEFAULT_MAX_CANDIDATES = 300;
const DEFAULT_DEBOUNCE_MS = 150;

export class SensingEngine {
  private readonly provider: GeometryProvider;
  private readonly maxCandidates: number;
  private petWidthPx: number;
  private petHeightPx: number;
  private readonly debounceMs: number;
  private readonly forbiddenZones?: () => Rect[];
  private readonly onTableChange?: (table: GeometryTable) => void;

  private readonly ids = new WeakMap<Element, number>();
  private nextId = 1;
  private currentTable = new GeometryTable([]);
  /** Document-space vertical window covered by the latest scan. */
  private scannedTop = -Infinity;
  private scannedBottom = Infinity;

  private mutationObserver: MutationObserver | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  private listening = false;

  constructor(provider: GeometryProvider, options: SensingEngineOptions = {}) {
    this.provider = provider;
    this.maxCandidates = options.maxCandidates ?? DEFAULT_MAX_CANDIDATES;
    this.petWidthPx = options.petWidthPx ?? 0;
    this.petHeightPx = options.petHeightPx ?? 0;
    this.debounceMs = options.rebuildDebounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.forbiddenZones = options.forbiddenZones;
    this.onTableChange = options.onTableChange;
  }

  get table(): GeometryTable {
    return this.currentTable;
  }

  /**
   * Update the pet frame size the geometry table is built for (the
   * config panel's scale slider, hot-applied). Rescans immediately
   * when the engine is live so platform width/climb gates follow.
   */
  setPetSize(widthPx: number, heightPx: number): void {
    if (widthPx === this.petWidthPx && heightPx === this.petHeightPx) return;
    this.petWidthPx = widthPx;
    this.petHeightPx = heightPx;
    if (this.listening) this.scan();
  }

  /** Rebuild the geometry table from the document right now. */
  scan(): GeometryTable {
    const vp = this.provider.viewport();
    // Scan window: the viewport plus one screen above and below, in
    // document space. Elements outside it join on a later scroll scan.
    this.scannedTop = vp.scrollY - vp.height;
    this.scannedBottom = vp.scrollY + 2 * vp.height;

    const entries: ClassifiedEntry[] = [];
    for (const el of this.provider.candidates()) {
      if (entries.length >= this.maxCandidates) break;
      if (this.provider.isPetOwned(el)) continue;
      const facts = this.provider.facts(el);
      if (!facts) continue;
      if (facts.display === 'none') continue;
      if (facts.visibility === 'hidden' || facts.visibility === 'collapse') continue;
      if (facts.rect.width <= 0 || facts.rect.height <= 0) continue;
      if (facts.dataPet === 'ignore') continue;

      // Document-space rect for window / size tests.
      const docRect: Rect = facts.fixed
        ? {
            x: facts.rect.x + vp.scrollX,
            y: facts.rect.y + vp.scrollY,
            width: facts.rect.width,
            height: facts.rect.height,
          }
        : facts.rect;
      if (docRect.y + docRect.height < this.scannedTop || docRect.y > this.scannedBottom) continue;
      if (docRect.x + docRect.width < vp.scrollX - vp.width || docRect.x > vp.scrollX + 2 * vp.width) {
        continue;
      }
      // Skip near-page-sized wrappers: they are containers, not platforms.
      if (!facts.fixed && docRect.width >= vp.width * 0.99 && docRect.height >= vp.height * 0.99) {
        continue;
      }

      entries.push({
        id: this.idFor(el),
        el,
        kind: classifyElement(facts),
        semantics: classifySemantics(facts),
        rect: facts.rect,
        fixed: facts.fixed,
        forceStand: facts.dataPet === 'stand',
      });
    }

    this.currentTable = new GeometryTable(entries, {
      petWidthPx: this.petWidthPx,
      petHeightPx: this.petHeightPx,
    });
    this.onTableChange?.(this.currentTable);
    return this.currentTable;
  }

  /** Scan now and keep the table fresh via observers until stop(). */
  start(): void {
    // Providers watching auxiliary documents (same-origin iframes)
    // report their changes through here; the top document's own
    // observers below cannot see inside frames.
    this.provider.setOnExternalChange?.(() => this.scheduleRebuild());
    this.scan();
    if (this.listening || typeof window === 'undefined') return;
    this.listening = true;

    if (typeof MutationObserver !== 'undefined' && document.body) {
      this.mutationObserver = new MutationObserver(() => this.scheduleRebuild());
      this.mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden'],
      });
    }
    if (typeof ResizeObserver !== 'undefined' && document.body) {
      this.resizeObserver = new ResizeObserver(() => this.scheduleRebuild());
      this.resizeObserver.observe(document.body);
    }
    window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('scroll', this.onScroll, { passive: true });
  }

  stop(): void {
    this.provider.setOnExternalChange?.(null);
    this.mutationObserver?.disconnect();
    this.mutationObserver = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.listening && typeof window !== 'undefined') {
      window.removeEventListener('resize', this.onWindowResize);
      window.removeEventListener('scroll', this.onScroll);
    }
    this.listening = false;
    if (this.rebuildTimer !== null) {
      clearTimeout(this.rebuildTimer);
      this.rebuildTimer = null;
    }
  }

  /**
   * Find the classified entry for an element or its closest classified
   * ancestor (used by the watch behavior for click targets).
   */
  entryForElement(el: Element): ClassifiedEntry | null {
    let node: Element | null = el;
    while (node) {
      const entry = this.currentTable.entries.find((e) => e.el === node);
      if (entry) return entry;
      node = node.parentElement;
    }
    return null;
  }

  /** An entry's rect in current viewport space. */
  entryViewportRect(entry: ClassifiedEntry): Rect {
    return this.currentTable.entryViewportRect(entry, this.provider.viewport());
  }

  /** The world view consumed by the behavior core. */
  world(): SurfaceWorld {
    return {
      surfaceBelow: (x, y) => {
        const vp = this.provider.viewport();
        return this.currentTable.surfaceBelow(x, y, vp, (s) => this.inForbiddenZone(s));
      },
      surfaceForElement: (id) => {
        const resolved = this.currentTable.surfaceForElement(id, this.provider.viewport());
        if (!resolved || this.inForbiddenZone(resolved)) return null;
        return resolved;
      },
      surfacesInRect: (rect) =>
        this.currentTable
          .surfacesInRect(rect, this.provider.viewport())
          .filter((s) => !this.inForbiddenZone(s)),
      platforms: () =>
        this.currentTable.platforms(this.provider.viewport()).filter((s) => !this.inForbiddenZone(s)),
    };
  }

  private inForbiddenZone(surface: ResolvedSurface): boolean {
    if (surface.elementId === null) return false; // the floor is never zoned
    const zones = this.forbiddenZones?.() ?? [];
    const rect: Rect = {
      x: surface.x1,
      y: surface.top,
      width: surface.x2 - surface.x1,
      height: Math.max(0, surface.bottom - surface.top),
    };
    return zones.some(
      (z) =>
        rect.x < z.x + z.width && rect.x + rect.width > z.x && rect.y < z.y + z.height && rect.y + rect.height > z.y,
    );
  }

  private idFor(el: Element): number {
    let id = this.ids.get(el);
    if (id === undefined) {
      id = this.nextId++;
      this.ids.set(el, id);
    }
    return id;
  }

  private readonly onWindowResize = (): void => {
    this.scheduleRebuild();
  };

  private readonly onScroll = (): void => {
    // Document-space table: scrolling within the scanned window is
    // free; only leaving it requires new elements to be scanned in.
    const vp: ViewportInfo = this.provider.viewport();
    if (vp.scrollY < this.scannedTop || vp.scrollY + vp.height > this.scannedBottom) {
      this.scheduleRebuild();
    }
  };

  private scheduleRebuild(): void {
    if (this.rebuildTimer !== null) return;
    this.rebuildTimer = setTimeout(() => {
      this.rebuildTimer = null;
      this.scan();
    }, this.debounceMs);
  }
}
