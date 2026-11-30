/**
 * page-pet — zero-config web pet engine.
 *
 * Stage 1 skeleton: `init()` mounts an empty `<web-pet>` overlay element and
 * `destroy()` removes it cleanly. Pet behavior, page sensing and rendering
 * land in later stages (see docs/ROADMAP.md); this file only fixes the
 * public API surface and the mount lifecycle.
 */

/** Options accepted by {@link init}. Field semantics follow docs/SPEC.md §4. */
export interface PagePetConfig {
  /** Pet pack id to load (see docs/SPEC.md §2). */
  pet?: string;
  /** Initial position: a preset name or viewport coordinates. */
  position?: string | { x: number; y: number };
  /** Pet scale factor. */
  scale?: number;
  /** Whether the pet may cast skills on its own. */
  enabledSkills?: boolean;
  /** How often the pet performs and casts skills. */
  skillFrequency?: 'low' | 'normal' | 'high';
  /** Areas the pet must not enter: viewport rects or element selectors. */
  forbiddenZones?: Array<{ x: number; y: number; width: number; height: number } | string>;
  /** Mobile strategy. */
  mobile?: 'simplified' | 'off' | 'full';
  /** Honour the OS "reduce motion" preference. */
  respectReducedMotion?: boolean;
  /** Enable sounds (only effective when the pet pack ships audio). */
  sounds?: boolean;
}

/** Events a host page can subscribe to via {@link on}. */
export type PagePetEvent = 'init' | 'destroy' | 'skill' | 'click' | 'sleep';

export type PagePetEventHandler = (payload?: unknown) => void;

const TAG_NAME = 'web-pet';

/**
 * The overlay element. Everything pet-related lives inside its Shadow DOM so
 * host styles can neither leak in nor be polluted (docs/DESIGN.md §3).
 */
class WebPetElement extends HTMLElement {
  connectedCallback(): void {
    if (this.shadowRoot) return;
    const shadow = this.attachShadow({ mode: 'open' });
    const container = document.createElement('div');
    container.setAttribute('data-page-pet-root', '');
    // The overlay covers the whole viewport but must never intercept the
    // host page's clicks; only the pet itself (added in Stage 2) opts back
    // into pointer events.
    container.style.cssText = 'position:fixed;inset:0;overflow:hidden;pointer-events:none;';
    shadow.appendChild(container);
  }
}

let root: WebPetElement | null = null;
const listeners = new Map<PagePetEvent, Set<PagePetEventHandler>>();

function emit(event: PagePetEvent, payload?: unknown): void {
  listeners.get(event)?.forEach((handler) => handler(payload));
}

/**
 * Mount the pet overlay on the current page. Idempotent: calling it while a
 * pet is already mounted does nothing. Never throws into host code — in a
 * non-DOM environment it silently does nothing (docs/SPEC.md §4).
 */
export function init(config: PagePetConfig = {}): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (root) return;
  if (!customElements.get(TAG_NAME)) {
    customElements.define(TAG_NAME, WebPetElement);
  }
  root = document.createElement(TAG_NAME) as WebPetElement;
  if (config.pet) root.dataset.pet = config.pet;
  // The remaining config fields are consumed once the runtime lands (Stage 2+).
  document.body.appendChild(root);
  emit('init');
}

/** Remove the pet overlay and all subscriptions, leaving no trace behind. */
export function destroy(): void {
  if (!root) return;
  root.remove();
  root = null;
  emit('destroy');
  listeners.clear();
}

/**
 * Subscribe to pet lifecycle/behavior events. Returns an unsubscribe
 * function. Events start firing once the behavior engine lands (Stage 2+);
 * 'init' and 'destroy' are emitted by this skeleton already.
 */
export function on(event: PagePetEvent, handler: PagePetEventHandler): () => void {
  let handlers = listeners.get(event);
  if (!handlers) {
    handlers = new Set();
    listeners.set(event, handlers);
  }
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

/**
 * Ask the pet to perform an action (e.g. `do('walkTo', '#checkout')`).
 * Command dispatch lands in Stage 4 (P2); until then this is a no-op stub
 * kept so hosts can code against the final API shape from day one.
 */
function doImpl(_action: string, ..._args: unknown[]): void {
  // Intentionally empty — see Stage 4 in docs/ROADMAP.md.
}

export { doImpl as do };
