/**
 * page-pet — zero-config web pet engine.
 *
 * `init()` mounts a `<web-pet>` overlay element, loads the configured
 * pet pack(s), and starts the session runtime (see session.ts): one
 * shared canvas renderer and page-sensing world, and one pet unit per
 * configured pet — each with its own behavior controller, mood/energy
 * meters, element memory and skill cooldowns. A pet roams the viewport
 * floor and — via automatic page sensing (docs/DESIGN.md §7) — the
 * tops of page elements: it stands on cards and nav bars, climbs up to
 * them, follows them when they move, and goes to watch elements the
 * user clicks. It idles, walks, runs, sleeps, reacts to clicks, and
 * can be dragged and thrown. It casts skills (docs/SPEC.md §5) —
 * particle bursts on the shared canvas and temporary effects on nearby
 * elements — on its own on rare occasions and whenever the host asks
 * via `do('skill:<id>')`; `say()` shows a speech bubble over its head.
 *
 * Several pets can share the page (`pets` config, docs/SPEC.md §4.3):
 * they live independently and interact — chasing each other, sleeping
 * side by side, watching each other's skills. `do` / `say` /
 * `getState` accept an optional target (pet index or pet id) to
 * address one pet; without a target they address the first pet.
 * `destroy()` stops everything and removes all traces.
 */

import { loadPetPack } from './assets/index';
import type { PetPack } from './assets/index';
import { prepareLive2dPet } from './render/index';
import type { PersonalityInput, PetStateSnapshot } from './core/index';
import { PetSession, resolvePetSpecs } from './session';
import type {
  LoadedPet,
  MultiPetState,
  MultiPetStats,
  PetSpec,
  PetStateEntry,
  PetStatsEntry,
  PetStatsSnapshot,
  PetTarget,
} from './session';

export type { PetTarget } from './session';

/** One entry of the multi-pet `pets` config (docs/SPEC.md §4.3). */
export interface PetEntryConfig {
  /** Pet pack id to load (see docs/SPEC.md §2). */
  pet: string;
  /** Base URL of this pet's pack folder; defaults like the top-level `petUrl`. */
  petUrl?: string;
  /** This pet's personality; defaults to the top-level `personality`. */
  personality?: PersonalityInput;
  /** This pet's scale factor; defaults to the top-level `scale`. */
  scale?: number;
}

/** Options accepted by {@link init}. Field semantics follow docs/SPEC.md §4. */
export interface PagePetConfig {
  /** Pet pack id to load (see docs/SPEC.md §2). */
  pet?: string;
  /**
   * Base URL of the pet pack folder (the folder holding `pet.json`).
   * Defaults to the bundled pack location derived from this script's URL.
   */
  petUrl?: string;
  /**
   * Multi-pet mode: one entry per pet to spawn (docs/SPEC.md §4.3).
   * When present, this wins over the single-pet `pet` / `petUrl`
   * fields; entries fall back to the top-level `personality` / `scale`
   * for fields they do not set. At most 5 pets are started.
   */
  pets?: PetEntryConfig[];
  /** Initial position: a preset name or viewport coordinates. */
  position?: string | { x: number; y: number };
  /** Pet scale factor. */
  scale?: number;
  /**
   * Host-supplied custom skill definitions (docs/SPEC.md §5 format).
   * Registered after the built-ins and the pet pack's own definitions,
   * so a host definition overrides both on an id clash. Invalid
   * entries are skipped with a console warning — never thrown.
   */
  skills?: unknown[];
  /** Whether the pet may cast skills on its own. */
  enabledSkills?: boolean;
  /** How often the pet performs and casts skills. */
  skillFrequency?: 'low' | 'normal' | 'high';
  /**
   * Personality: a preset name ('lively' | 'calm' | 'curious' | 'lazy')
   * or per-parameter overrides { activity, curiosity, sleepiness,
   * bravery } in [0, 1] over the calm baseline (docs/SPEC.md §4).
   */
  personality?: PersonalityInput;
  /**
   * Persist the pet's element memory in localStorage (per origin and
   * pet id). Default false: memory lives for the session only.
   */
  persistMemory?: boolean;
  /**
   * Persist the pet's interaction statistics in localStorage (per
   * origin and pet id), readable via `getStats()`. Default false:
   * stats live for the session only. Statistics never leave the
   * device either way (docs/SPEC.md §4.4).
   */
  persistStats?: boolean;
  /**
   * Open the visual config panel as soon as the pet starts: draw
   * forbidden zones on the page, tune personality/scale/skill
   * settings live, view interaction stats and copy a ready-to-paste
   * init config. Default false — no panel DOM exists until
   * `openConfigPanel()` is called. A dev tool; not meant for
   * production pages.
   */
  configPanel?: boolean;
  /** Areas the pet must not enter: viewport rects or element selectors. */
  forbiddenZones?: Array<{ x: number; y: number; width: number; height: number } | string>;
  /**
   * URL of the Cubism Core script for live2d packs (docs/SPEC.md §2.8).
   * Defaults to Live2D's official CDN; self-host the file and point
   * this there when the host page cannot load third-party scripts.
   * Live2D additionally needs a runtime factory registered by the
   * host (`window.PagePetLive2dRuntime`) — see docs/API.md.
   */
  live2dCoreUrl?: string;
  /** Mobile strategy. */
  mobile?: 'simplified' | 'off' | 'full';
  /**
   * Honour the OS "reduce motion" preference (default true). While
   * the visitor's system asks for reduced motion, the pet runs in
   * calm mode: it appears at its anchor (the configured position,
   * bottom-right by default) and stays there — no autonomous roaming,
   * no autonomous skill casts, no travelling to watch clicks or
   * videos. Direct commands still work (`do('sleep')`,
   * `do('skill:…')`, `say()`), as do clicking and dragging the pet.
   * Set false to keep full motion regardless of the OS setting.
   */
  respectReducedMotion?: boolean;
  /** Enable sounds (only effective when the pet pack ships audio). */
  sounds?: boolean;
}

/** Events a host page can subscribe to via {@link on}. */
export type PagePetEvent = 'init' | 'destroy' | 'skill' | 'click' | 'sleep';

/** Which pet an event came from (second handler argument). */
export interface PagePetEventMeta {
  petId: string;
  petIndex: number;
}

export type PagePetEventHandler = (
  payload?: unknown,
  meta?: PagePetEventMeta,
) => void;

const TAG_NAME = 'web-pet';

/**
 * Register the overlay element. Everything pet-related lives inside
 * its Shadow DOM so host styles can neither leak in nor be polluted
 * (docs/DESIGN.md §3).
 *
 * The class is defined lazily inside this function — never at module
 * top level — so the package can be *imported* in non-DOM
 * environments (Node SSR, unit tests) where `HTMLElement` does not
 * exist; only calling `init()` in a browser touches it.
 */
function defineWebPetElement(): void {
  if (customElements.get(TAG_NAME)) return;
  class WebPetElement extends HTMLElement {
    connectedCallback(): void {
      if (this.shadowRoot) return;
      const shadow = this.attachShadow({ mode: 'open' });
      const container = document.createElement('div');
      container.setAttribute('data-page-pet-root', '');
      // The overlay covers the whole viewport but must never intercept the
      // host page's clicks; only the pets' own hit boxes (added by the
      // runtime) take pointer events.
      container.style.cssText = 'position:fixed;inset:0;overflow:hidden;pointer-events:none;';
      shadow.appendChild(container);
    }
  }
  customElements.define(TAG_NAME, WebPetElement);
}

let root: HTMLElement | null = null;
const listeners = new Map<PagePetEvent, Set<PagePetEventHandler>>();

function emit(event: PagePetEvent, payload?: unknown, meta?: PagePetEventMeta): void {
  listeners.get(event)?.forEach((handler) => handler(payload, meta));
}

/** Live pet state as returned by {@link getState} (single-pet mode). */
export type PagePetState = PetStateSnapshot;

/** One pet's state entry (multi-pet `getState()` and targeted reads). */
export type PagePetPetState = PetStateEntry;

/** Multi-pet state as returned by {@link getState}. */
export type PagePetMultiState = MultiPetState;

/** Live interaction stats as returned by {@link getStats} (single-pet mode). */
export type PagePetStats = PetStatsSnapshot;

/** One pet's stats entry (multi-pet `getStats()` and targeted reads). */
export type PagePetPetStats = PetStatsEntry;

/** Multi-pet stats as returned by {@link getStats}. */
export type PagePetMultiStats = MultiPetStats;

/** The running session, once at least one pack loaded successfully. */
let runtime: PetSession | null = null;
/** Bumped on every init/destroy so stale async pack loads can bail out. */
let generation = 0;

/** The open config panel's handle, once its module has loaded. */
interface PanelHandle {
  close: () => void;
}
let panelHandle: PanelHandle | null = null;
/** In-flight panel module load (the panel is imported lazily). */
let panelOpening: Promise<void> | null = null;
/** Set when closeConfigPanel() races an in-flight panel load. */
let panelCloseRequested = false;

/**
 * Default pack location: `pets/<id>` next to this script's folder (the
 * dist/ + pets/ sibling layout of the repo / CDN bundle), falling back to
 * a page-relative `pets/<id>`.
 */
function defaultPetUrl(petId: string): string {
  for (const script of document.querySelectorAll('script[src]')) {
    const src = script.getAttribute('src') ?? '';
    if (src.includes('page-pet')) {
      const dir = src.slice(0, src.lastIndexOf('/') + 1);
      return `${dir}../pets/${petId}`;
    }
  }
  return `pets/${petId}`;
}

/**
 * Load every spec's pack, sharing one fetch per distinct URL (several
 * pets may use the same pack). A pack that fails to load is logged and
 * skipped — it never prevents the other pets from starting. Live2D
 * packs additionally go through runtime preparation; a pack whose
 * Cubism runtime cannot be prepared is skipped with a warning, again
 * without affecting the other pets.
 */
async function loadPacks(specs: PetSpec[], live2dCoreUrl?: string): Promise<LoadedPet[]> {
  const cache = new Map<string, Promise<PetPack>>();
  const load = (url: string): Promise<PetPack> => {
    let pending = cache.get(url);
    if (!pending) {
      pending = loadPetPack(url);
      cache.set(url, pending);
    }
    return pending;
  };
  const results = await Promise.all(
    specs.map(async (spec): Promise<LoadedPet | null> => {
      let pack: PetPack;
      try {
        pack = await load(spec.petUrl);
      } catch (err) {
        console.error(`[page-pet] failed to load pet pack "${spec.petId}", pet not started:`, err);
        return null;
      }
      if (pack.manifest.renderer === 'live2d') {
        // A model handle is stateful (motions, parameters), so unlike
        // shareable sprite images each live2d pet prepares its own on
        // a shallow copy of the cached pack.
        pack = { ...pack, sprites: new Map(pack.sprites) };
        try {
          await prepareLive2dPet(pack, { coreUrl: live2dCoreUrl });
        } catch (err) {
          console.warn(`[page-pet] live2d pet "${spec.petId}" not started:`, err);
          return null;
        }
      }
      return { spec, pack };
    }),
  );
  return results.filter((r): r is LoadedPet => r !== null);
}

async function startRuntime(config: PagePetConfig, gen: number): Promise<void> {
  const { specs, multi } = resolvePetSpecs(config, defaultPetUrl);
  const loaded = await loadPacks(specs, config.live2dCoreUrl);
  if (gen !== generation || !root) return; // destroyed while loading
  if (loaded.length === 0) {
    // Never break the host page over pets that failed to load
    // (docs/SPEC.md §4): stay silent beyond the per-pack logs above.
    if (specs.length === 0) {
      console.error('[page-pet] init config "pets" contains no valid entries, pet not started');
    }
    root?.remove();
    root = null;
    return;
  }
  const container = root.shadowRoot?.querySelector<HTMLElement>('[data-page-pet-root]');
  if (!container) return;
  try {
    const session = new PetSession({
      container,
      hostElement: root,
      config,
      loaded,
      multi,
      emit: (event, payload, meta) => emit(event, payload, meta),
    });
    runtime = session;
    session.start();
    for (const info of session.petInfos) {
      emit('init', undefined, { petId: info.petId, petIndex: info.index });
    }
    if (config.configPanel) void openConfigPanel();
  } catch (err) {
    console.error('[page-pet] failed to start pet runtime, pet not started:', err);
    root?.remove();
    root = null;
  }
}

/**
 * Mount the pet overlay on the current page and start the pet(s).
 * Idempotent: calling it while a pet is already mounted does nothing.
 * Never throws into host code — in a non-DOM environment, or when no
 * pet pack can be loaded, it silently does not start (docs/SPEC.md §4).
 */
export function init(config: PagePetConfig = {}): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (root) return;
  if (!document.body) {
    // The embed script sits in <head> (or otherwise ran before the
    // body exists): wait for it instead of throwing into host code —
    // the pet must never break the host page (docs/SPEC.md §4).
    document.addEventListener('DOMContentLoaded', () => init(config), { once: true });
    return;
  }
  defineWebPetElement();
  root = document.createElement(TAG_NAME);
  // Accessibility floor: the pet is pure decoration. The whole overlay
  // (canvas, hit boxes, speech bubbles — all inside the shadow root)
  // is hidden from the accessibility tree, and none of it is focusable
  // or interactive for assistive tech; the host page's own semantics
  // are untouched. The config panel is the one deliberate exception:
  // it mounts outside this element (in document.body) precisely so
  // its controls stay reachable when a human opens it on purpose.
  root.setAttribute('aria-hidden', 'true');
  const firstPet = Array.isArray(config.pets) ? config.pets[0] : undefined;
  const firstPetId =
    config.pet ??
    (firstPet && typeof firstPet === 'object' && typeof firstPet.pet === 'string'
      ? firstPet.pet
      : undefined);
  if (firstPetId) root.dataset.pet = firstPetId;
  document.body.appendChild(root);
  void startRuntime(config, ++generation);
}

/** Remove the pet overlay, stop the runtime and clear all subscriptions. */
export function destroy(): void {
  generation++;
  closeConfigPanel();
  runtime?.stop();
  runtime = null;
  if (root) {
    root.remove();
    root = null;
    emit('destroy');
  }
  listeners.clear();
}

/**
 * Subscribe to pet lifecycle/behavior events. Returns an unsubscribe
 * function. Handlers receive the event payload (if any) and, as a
 * second argument, which pet the event came from (`{ petId, petIndex }`)
 * — session-level events (`destroy`) carry no meta.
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
 * Ask a pet to perform an action, e.g. `do('sleep')` or `do('walk')`.
 * Any state the pet knows (idle/walk/run/sleep/fall/react) can be
 * forced; `do('skill:<id>')` casts a skill (docs/SPEC.md §5), subject
 * to its cooldown. The optional `target` (pet index or pet id) picks
 * which pet obeys; without one, the first pet does. Unknown names —
 * and calls before the pet has started — are a silent no-op.
 */
function doImpl(action: string, target?: PetTarget): void {
  if (action.startsWith('skill:')) {
    runtime?.castSkill(action.slice('skill:'.length), target);
    return;
  }
  runtime?.doAction(action, target);
}

export { doImpl as do };

/**
 * Show a speech bubble over a pet (docs/DESIGN.md §9). Messages
 * queue (at most two waiting); each stays up for `durationMs`
 * (default 2.5 s). The optional `target` (pet index or pet id) picks
 * the pet; without one, the first pet speaks. Silent no-op before
 * the pet has started.
 */
export function say(text: string, durationMs?: number, target?: PetTarget): void {
  runtime?.say(text, durationMs, target);
}

/**
 * Read live pet state. Without a target: in single-pet mode, the
 * pet's snapshot ({ state, mood, energy, personality }); in
 * multi-pet mode, `{ pets: [...] }` with one entry per pet (snapshot
 * plus `petId` and `index`). With a `target` (pet index or pet id),
 * that pet's entry. Returns null before the pet has started (or
 * after destroy), and for an unknown target.
 */
export function getState(
  target?: PetTarget,
): PagePetState | PagePetMultiState | PagePetPetState | null {
  return runtime?.getState(target) ?? null;
}

/**
 * Read the pets' local interaction statistics (clicks, drags,
 * throws, skill casts, elements visited, platform landings, active
 * time). Same shapes and targeting as {@link getState}: without a
 * target, the plain counters in single-pet mode or `{ pets, totals }`
 * in multi-pet mode; with a target, that pet's entry. Returns null
 * before the pet has started (or after destroy). Statistics are
 * computed and kept entirely on this device — never transmitted
 * anywhere (docs/SPEC.md §4.4).
 */
export function getStats(
  target?: PetTarget,
): PagePetStats | PagePetMultiStats | PagePetPetStats | null {
  return runtime?.getStats(target) ?? null;
}

/**
 * Open the visual config panel over the current page: draw forbidden
 * zones with the pointer, tune each pet's personality and scale with
 * sliders (applied live, no restart), toggle autonomous skills and
 * their frequency, inspect the local interaction stats, and copy a
 * ready-to-paste init config reflecting the panel state. The panel
 * module is loaded lazily on first use, so pages that never open it
 * never download or execute it. Silent no-op before the pet has
 * started; calling it while the panel is open does nothing.
 */
export function openConfigPanel(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve();
  }
  if (panelHandle || panelOpening) return panelOpening ?? Promise.resolve();
  const session = runtime;
  if (!session) return Promise.resolve();
  panelCloseRequested = false;
  panelOpening = (async () => {
    try {
      const { createConfigPanel } = await import('./panel/index');
      // The session may have been destroyed while the module loaded.
      if (panelCloseRequested || runtime !== session) return;
      panelHandle = createConfigPanel(session);
    } catch (err) {
      console.error('[page-pet] failed to open the config panel:', err);
    } finally {
      panelOpening = null;
    }
  })();
  return panelOpening;
}

/**
 * Close the config panel and remove every trace of it (panel DOM,
 * zone overlays, injected styles). Safe to call when it is not open.
 */
export function closeConfigPanel(): void {
  panelCloseRequested = true;
  panelHandle?.close();
  panelHandle = null;
}
