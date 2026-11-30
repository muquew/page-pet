/**
 * Shared types for the sensing engine (docs/DESIGN.md §7).
 *
 * Coordinate strategy: the geometry table stores **document-space**
 * rectangles; every query converts to viewport space using the current
 * scroll offsets, so scrolling never requires a rescan — it is pure
 * arithmetic. The exception is `position: fixed / sticky` elements,
 * whose rects are stored in viewport space (flagged `fixed`) because
 * they are locked to the viewport.
 */

/** Heuristic element classification (docs/DESIGN.md §7.2). */
export type ElementKind =
  | 'nav'
  | 'interactive'
  | 'media'
  | 'heading'
  | 'card'
  | 'text'
  | 'generic';

/**
 * Semantic classification: what an element *means*, layered on top of
 * the geometric {@link ElementKind}. An entry carries a set of these;
 * the behavior layer reacts to them (watch a playing video, celebrate
 * a submitted form, peek at prices).
 */
export type SemanticKind = 'video' | 'price' | 'form' | 'article';

/** An axis-aligned rectangle. Which space it lives in depends on context. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Current viewport geometry, as reported by a {@link GeometryProvider}. */
export interface ViewportInfo {
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
}

/**
 * The facts the classifier and scanner need about one element. Produced
 * by a {@link GeometryProvider}; unit tests fabricate these directly so
 * no layout engine is involved.
 */
export interface ElementFacts {
  /** Uppercase tag name, e.g. `DIV`, `IMG`. */
  tagName: string;
  /** The `role` attribute, if any. */
  role: string | null;
  /**
   * Element rectangle: document space for normal elements, viewport
   * space when `fixed` is true.
   */
  rect: Rect;
  /** True for `position: fixed` or `sticky` (viewport-locked). */
  fixed: boolean;
  /** Computed `display`. */
  display: string;
  /** Computed `visibility`. */
  visibility: string;
  /** Computed `cursor`. */
  cursor: string;
  /** Any visible border (width > 0 and style not none/hidden). */
  hasBorder: boolean;
  /** Background color other than fully transparent. */
  hasBackground: boolean;
  /** `box-shadow` other than `none`. */
  hasShadow: boolean;
  /** Carries an inline `onclick` attribute. */
  hasOnclick: boolean;
  /** Value of the optional `data-pet` marker (docs/DESIGN.md §7.6). */
  dataPet: string | null;
  /**
   * The element's own direct text (text-node children only),
   * whitespace-collapsed and capped. Optional: providers that cannot
   * supply it leave it undefined and price detection stays off.
   */
  text?: string;
  /** Length of the element's full descendant text. Optional. */
  textLength?: number;
  /**
   * The element's `type` attribute as reflected by the DOM (buttons
   * and inputs report their effective type, e.g. `submit`). Optional.
   */
  typeAttr?: string | null;
}

/**
 * Layout access seam. The DOM implementation reads real geometry; tests
 * substitute a fake so classification/geometry logic is verifiable
 * without a layout engine (jsdom reports all-zero rects).
 */
export interface GeometryProvider {
  /** All candidate elements, in document order. */
  candidates(): Iterable<Element>;
  /** Facts for one element, or null when it cannot be measured. */
  facts(el: Element): ElementFacts | null;
  /** Current viewport size and scroll offsets. */
  viewport(): ViewportInfo;
  /** True when the element belongs to the pet itself (its host subtree). */
  isPetOwned(el: Element): boolean;
  /**
   * Optional: providers that also watch auxiliary documents
   * (same-origin iframes) invoke the callback when content in those
   * documents changes, so the engine can schedule a rebuild. The
   * engine registers on start and clears with null on stop.
   */
  setOnExternalChange?(callback: (() => void) | null): void;
}

/** One classified element in the geometry table. */
export interface ClassifiedEntry {
  /** Stable id, unique per element within an engine instance. */
  id: number;
  /** The element itself; null in fabricated test tables. */
  el: Element | null;
  kind: ElementKind;
  /** Semantic flags layered on the geometric kind (may be empty). */
  semantics?: ReadonlySet<SemanticKind>;
  /** Document space (viewport space when `fixed`). */
  rect: Rect;
  fixed: boolean;
  /** `data-pet="stand"` was present: force a platform surface. */
  forceStand: boolean;
}

/**
 * A standable top edge derived from an entry, stored in the same space
 * as the entry's rect. The implicit viewport floor is not stored; it is
 * synthesized at query time.
 */
export interface Surface {
  elementId: number;
  kind: ElementKind;
  el: Element | null;
  fixed: boolean;
  x1: number;
  x2: number;
  top: number;
  bottom: number;
  climbable: boolean;
}

/** Kind of a resolved surface: an element kind, or the viewport floor. */
export type SurfaceKind = ElementKind | 'floor';

/** A surface converted to viewport space, ready for the behavior core. */
export interface ResolvedSurface {
  /** Element id, or null for the implicit viewport floor. */
  elementId: number | null;
  kind: SurfaceKind;
  el: Element | null;
  /** Viewport-space top edge y — the pet's anchor rests here. */
  top: number;
  /** Viewport-space horizontal extent of the top edge. */
  x1: number;
  x2: number;
  /** Viewport-space bottom of the element (equals `top` for the floor). */
  bottom: number;
  /** Whether the pet may climb this element's side (kind + size gated). */
  climbable: boolean;
}

/**
 * The world view the behavior core consumes (implemented by the sensing
 * engine; a floor-only fallback lives in core for when sensing is off).
 * All coordinates are viewport space.
 */
export interface SurfaceWorld {
  /** Highest surface at or below the point (floor when there is none). */
  surfaceBelow(x: number, y: number): ResolvedSurface;
  /** Fresh resolution of one element's surface, or null when gone. */
  surfaceForElement(elementId: number): ResolvedSurface | null;
  /** Surfaces whose element rect intersects the given viewport rect. */
  surfacesInRect(rect: Rect): ResolvedSurface[];
  /** All currently climbable platform surfaces (never the floor). */
  platforms(): ResolvedSurface[];
}
