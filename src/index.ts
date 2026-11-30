/**
 * page-pet — zero-config web pet engine.
 *
 * `init()` mounts a `<web-pet>` overlay element, loads the configured pet
 * pack, and starts the runtime: a canvas renderer, the behavior state
 * machine and the main loop (docs/DESIGN.md §4–§6). `destroy()` stops
 * everything and removes all traces.
 *
 * P0 scope: the pet idles at the bottom of the viewport and periodically
 * walks back and forth along the bottom edge. Page sensing, skills and
 * pointer interaction land in later stages (docs/ROADMAP.md).
 */

import { loadPetPack, resolveActionName } from './assets/index';
import type { PetPack } from './assets/index';
import { Loop, StateMachine } from './core/index';
import { Animator, Renderer } from './render/index';

/** Options accepted by {@link init}. Field semantics follow docs/SPEC.md §4. */
export interface PagePetConfig {
  /** Pet pack id to load (see docs/SPEC.md §2). */
  pet?: string;
  /**
   * Base URL of the pet pack folder (the folder holding `pet.json`).
   * Defaults to the bundled pack location derived from this script's URL.
   */
  petUrl?: string;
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
const WALK_SPEED_PX_PER_SEC = 55;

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
    // host page's clicks; the canvas inside it is pointer-events:none too.
    container.style.cssText = 'position:fixed;inset:0;overflow:hidden;pointer-events:none;';
    shadow.appendChild(container);
  }
}

let root: WebPetElement | null = null;
const listeners = new Map<PagePetEvent, Set<PagePetEventHandler>>();

function emit(event: PagePetEvent, payload?: unknown): void {
  listeners.get(event)?.forEach((handler) => handler(payload));
}

/** The running pet runtime, if a pack loaded successfully. */
interface Runtime {
  stop: () => void;
}

let runtime: Runtime | null = null;
/** Bumped on every init/destroy so stale async pack loads can bail out. */
let generation = 0;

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
 * The P0 demo behavior: idle at the bottom of the viewport; every few
 * seconds switch between idling and walking horizontally, turning around
 * at the viewport edges.
 */
function createRuntime(pack: PetPack, config: PagePetConfig, container: HTMLElement): Runtime {
  const { manifest } = pack;
  const scale = config.scale ?? manifest.defaultScale ?? 1;
  const renderer = new Renderer(container);
  const machine = new StateMachine();

  const halfWidth = (manifest.frameWidth * scale) / 2;
  let x =
    typeof config.position === 'object'
      ? config.position.x
      : config.position === 'bottom-left'
        ? halfWidth + 24
        : window.innerWidth - halfWidth - 24;
  let facing: 1 | -1 = -1;
  let decideInMs = 2200;
  let currentAction = '';
  let animator: Animator | null = null;

  const loop = new Loop((dtMs) => {
    machine.update(dtMs);

    // Demo decision tick: alternate between idle and walk every 2.5–4.5 s.
    decideInMs -= dtMs;
    if (decideInMs <= 0) {
      decideInMs = 2500 + Math.random() * 2000;
      if (machine.state === 'idle') {
        if (Math.random() < 0.35) facing = facing === 1 ? -1 : 1;
        machine.set('walk');
      } else if (machine.state === 'walk') {
        machine.set('idle');
      }
    }

    if (machine.state === 'walk') {
      x += (facing * WALK_SPEED_PX_PER_SEC * dtMs) / 1000;
      const min = halfWidth + 4;
      const max = window.innerWidth - halfWidth - 4;
      if (x <= min) {
        x = min;
        facing = 1;
      } else if (x >= max) {
        x = max;
        facing = -1;
      }
    }

    const actionName = resolveActionName(manifest, machine.state);
    if (actionName !== currentAction) {
      currentAction = actionName;
      animator = new Animator(manifest.actions[actionName]);
    }
    const image = pack.sprites.get(actionName);
    if (!animator || !image) return;
    const frame = animator.advance(dtMs);
    renderer.clear();
    renderer.drawSprite(image, manifest.frameWidth, manifest.frameHeight, manifest.anchor, frame, {
      x,
      y: window.innerHeight,
      scale,
      flip: facing < 0,
    });
  });
  loop.start();

  return {
    stop: () => {
      loop.stop();
      renderer.destroy();
    },
  };
}

async function startRuntime(config: PagePetConfig, gen: number): Promise<void> {
  const petId = config.pet ?? 'default-cat';
  let pack: PetPack;
  try {
    pack = await loadPetPack(config.petUrl ?? defaultPetUrl(petId));
  } catch (err) {
    // Never break the host page over a pet that failed to load
    // (docs/SPEC.md §4): log, unmount, stay silent otherwise.
    if (gen === generation) {
      console.error('[page-pet] failed to load pet pack, pet not started:', err);
      root?.remove();
      root = null;
    }
    return;
  }
  if (gen !== generation || !root) return; // destroyed while loading
  const container = root.shadowRoot?.querySelector<HTMLElement>('[data-page-pet-root]');
  if (!container) return;
  try {
    runtime = createRuntime(pack, config, container);
  } catch (err) {
    console.error('[page-pet] failed to start pet runtime, pet not started:', err);
    root?.remove();
    root = null;
  }
}

/**
 * Mount the pet overlay on the current page and start the pet.
 * Idempotent: calling it while a pet is already mounted does nothing.
 * Never throws into host code — in a non-DOM environment, or when the pet
 * pack cannot be loaded, it silently does not start (docs/SPEC.md §4).
 */
export function init(config: PagePetConfig = {}): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (root) return;
  if (!customElements.get(TAG_NAME)) {
    customElements.define(TAG_NAME, WebPetElement);
  }
  root = document.createElement(TAG_NAME) as WebPetElement;
  if (config.pet) root.dataset.pet = config.pet;
  document.body.appendChild(root);
  emit('init');
  void startRuntime(config, ++generation);
}

/** Remove the pet overlay, stop the runtime and clear all subscriptions. */
export function destroy(): void {
  generation++;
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
 * function.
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
