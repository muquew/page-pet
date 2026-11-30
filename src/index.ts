/**
 * page-pet — zero-config web pet engine.
 *
 * `init()` mounts a `<web-pet>` overlay element, loads the configured pet
 * pack, and starts the runtime: a canvas renderer, the behavior controller
 * (state machine + motion + decision maker) and the main loop
 * (docs/DESIGN.md §4–§6). The pet roams the viewport floor and — via
 * automatic page sensing (§7) — the tops of page elements: it stands on
 * cards and nav bars, climbs up to them, follows them when they move,
 * and goes to watch elements the user clicks. It idles, walks, runs,
 * sleeps, reacts to clicks, and can be dragged and thrown. It casts
 * skills (docs/SPEC.md §5) — particle bursts on the shared canvas and
 * temporary effects on nearby elements — on its own on rare occasions
 * and whenever the host asks via `do('skill:<id>')`; `say()` shows a
 * speech bubble over its head. `destroy()` stops everything and
 * removes all traces.
 */

import { loadPetPack, resolveActionName } from './assets/index';
import type { PetPack } from './assets/index';
import { Loop, PetController, PetInteraction } from './core/index';
import { Animator, Renderer } from './render/index';
import { DomGeometryProvider, SensingEngine } from './sensing/index';
import type { Rect } from './sensing/index';
import {
  BUILTIN_SKILLS,
  ElementEffects,
  ParticleSystem,
  SkillEngine,
  SkillRegistry,
  SpeechBubble,
} from './skills/index';
import type { SkillDef } from './skills/index';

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
    // host page's clicks; only the pet's own hit box (added by the
    // runtime) takes pointer events.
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
  doAction: (action: string) => void;
  castSkill: (skillId: string) => void;
  say: (text: string, durationMs?: number) => void;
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

function createRuntime(pack: PetPack, config: PagePetConfig, container: HTMLElement): Runtime {
  const { manifest } = pack;
  const scale = config.scale ?? manifest.defaultScale ?? 1;
  const renderer = new Renderer(container);
  const frameW = manifest.frameWidth * scale;
  const frameH = manifest.frameHeight * scale;
  const halfWidth = frameW / 2;

  const startX =
    typeof config.position === 'object'
      ? config.position.x
      : config.position === 'bottom-left'
        ? halfWidth + 24
        : window.innerWidth - halfWidth - 24;
  const startY = typeof config.position === 'object' ? config.position.y : window.innerHeight;

  // Page sensing (docs/DESIGN.md §7): scan the host document into a
  // geometry table; the controller stands the pet on element tops.
  // Forbidden zones (docs/SPEC.md §4) hide surfaces from the pet:
  // selector zones are resolved against the live document per query.
  const resolveZones = (): Rect[] => {
    const zones: Rect[] = [];
    for (const zone of config.forbiddenZones ?? []) {
      if (typeof zone === 'string') {
        const el = document.querySelector(zone);
        if (el) {
          const r = el.getBoundingClientRect();
          zones.push({ x: r.x, y: r.y, width: r.width, height: r.height });
        }
      } else {
        zones.push(zone);
      }
    }
    return zones;
  };
  const sensing = new SensingEngine(new DomGeometryProvider(root), {
    petWidthPx: frameW,
    petHeightPx: frameH,
    forbiddenZones: resolveZones,
  });

  // Skill layer (docs/DESIGN.md §8, docs/SPEC.md §5): definitions are
  // the engine built-ins overlaid with the pack's own `skills` array.
  const registry = new SkillRegistry();
  for (const def of BUILTIN_SKILLS) registry.register(def);
  for (const raw of manifest.skills ?? []) registry.registerRaw(raw);
  const skillEngine = new SkillEngine(registry);
  const particles = new ParticleSystem();
  const effects = new ElementEffects(document);
  const bubble = new SpeechBubble(container);

  /** Casts happen only once the runtime is fully up (set below). */
  let autonomyArmed = false;

  /**
   * Cast skill `skillId` right now. Silent no-op when the skill is
   * unknown, on cooldown, or the pet cannot cast (dragged / airborne)
   * — a refused cast never burns the cooldown.
   */
  const performCast = (skillId: string): boolean => {
    const def: SkillDef | null = skillEngine.canCast(skillId);
    if (!def) return false;
    // SPEC §2.5-style fallback: no sprite for the skill action → react.
    const actionName = def.action in manifest.actions ? def.action : 'react';
    if (!controller.castSkill(actionName, def.durationMs)) return false;
    skillEngine.markCast(skillId);
    const { body } = controller;
    particles.burst(body.x, body.y - frameH / 2, def.particles);
    // Element effects: classified elements whose rect comes within
    // the skill's radius of the pet's anchor, capped for sanity.
    const near = sensing.world().surfacesInRect({
      x: body.x - def.radius,
      y: body.y - def.radius,
      width: def.radius * 2,
      height: def.radius * 2,
    });
    const hit = new Set<Element>();
    for (const surface of near) {
      if (!surface.el || hit.size >= 6) continue;
      const dx = Math.max(surface.x1 - body.x, 0, body.x - surface.x2);
      const dy = Math.max(surface.top - body.y, 0, body.y - surface.bottom);
      if (Math.hypot(dx, dy) > def.radius) continue;
      if (hit.has(surface.el)) continue;
      hit.add(surface.el);
      effects.apply(surface.el, def.elementEffect.type, def.elementEffect.durationMs);
    }
    emit('skill', def.id);
    return true;
  };

  /** Autonomous-cast chance per decision, by host frequency setting. */
  const AUTONOMY_CHANCE = { low: 0.03, normal: 0.06, high: 0.12 } as const;

  const controller = new PetController({
    bounds: () => ({
      minX: halfWidth + 4,
      maxX: window.innerWidth - halfWidth - 4,
      groundY: window.innerHeight,
      minY: frameH,
    }),
    start: { x: startX, y: startY },
    facing: -1,
    onSleep: () => emit('sleep'),
    onClick: () => emit('click'),
    onDecision: () => {
      // Rare autonomous casts (docs/DESIGN.md §6): the decision maker
      // occasionally lets the skill layer claim the beat instead.
      if (!autonomyArmed || config.enabledSkills === false) return false;
      const chance = AUTONOMY_CHANCE[config.skillFrequency ?? 'normal'];
      if (Math.random() >= chance) return false;
      const castable = registry.randomCastable();
      if (castable.length === 0) return false;
      const picked = castable[Math.floor(Math.random() * castable.length)];
      return performCast(picked.id);
    },
    world: sensing.world(),
    size: { width: frameW, height: frameH },
  });
  sensing.start();
  autonomyArmed = true;

  // Watch behavior: clicks anywhere on the page (capture phase) make
  // the pet face and approach the clicked element. Clicks on the pet
  // itself are retargeted to the host element and handled by the
  // pointer interaction instead, so they are ignored here.
  const onDocumentClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element) || target === root || root?.contains(target)) return;
    const entry = sensing.entryForElement(target);
    if (!entry) return;
    const rect = sensing.entryViewportRect(entry);
    controller.watch({
      x: rect.x + rect.width / 2,
      surfaceId: sensing.world().surfaceForElement(entry.id) ? entry.id : null,
    });
  };
  document.addEventListener('click', onDocumentClick, true);

  // The pet's pointer target: an invisible box that follows the drawn
  // sprite frame. It is the only element in the overlay that takes
  // pointer events; touch-action:none keeps drags from scrolling.
  const hit = document.createElement('div');
  hit.setAttribute('data-page-pet-hit', '');
  hit.style.cssText =
    'position:absolute;pointer-events:auto;touch-action:none;cursor:grab;';
  container.appendChild(hit);

  const interaction = new PetInteraction(hit, {
    onGrab: (point) => {
      hit.style.cursor = 'grabbing';
      controller.grab(point);
    },
    onDrag: (point) => controller.dragTo(point),
    onRelease: ({ vx, vy }) => {
      hit.style.cursor = 'grab';
      controller.release(vx, vy);
    },
    onClick: () => {
      hit.style.cursor = 'grab';
      controller.click();
    },
  });

  let currentAction = '';
  let animator: Animator | null = null;

  const loop = new Loop((dtMs) => {
    controller.update(dtMs);
    const { body } = controller;

    const actionName = resolveActionName(manifest, controller.actionName);
    if (actionName !== currentAction) {
      currentAction = actionName;
      animator = new Animator(manifest.actions[actionName]);
    }
    const image = pack.sprites.get(actionName);
    if (!animator || !image) return;
    const frame = animator.advance(dtMs);
    renderer.clear();
    renderer.drawSprite(image, manifest.frameWidth, manifest.frameHeight, manifest.anchor, frame, {
      x: body.x,
      y: body.y,
      scale,
      flip: body.facing < 0,
    });

    // Skill particles share the pet's canvas (docs/DESIGN.md §4).
    particles.update(dtMs);
    if (particles.aliveCount > 0) particles.draw(renderer.context);

    // The speech bubble follows the pet's head.
    bubble.update(dtMs, body.x, body.y - frameH);

    // Keep the hit box exactly over the drawn frame.
    hit.style.left = `${body.x - manifest.anchor.x * frameW}px`;
    hit.style.top = `${body.y - manifest.anchor.y * frameH}px`;
    hit.style.width = `${frameW}px`;
    hit.style.height = `${frameH}px`;
  });
  loop.start();

  return {
    stop: () => {
      loop.stop();
      interaction.destroy();
      document.removeEventListener('click', onDocumentClick, true);
      sensing.stop();
      bubble.destroy();
      effects.destroy();
      particles.clear();
      skillEngine.reset();
      hit.remove();
      renderer.destroy();
    },
    doAction: (action: string) => controller.doAction(action),
    castSkill: (skillId: string) => {
      performCast(skillId);
    },
    say: (text: string, durationMs?: number) => {
      bubble.say(text, durationMs);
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
    emit('init');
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
 * Ask the pet to perform an action, e.g. `do('sleep')` or `do('walk')`.
 * Any state the pet knows (idle/walk/run/sleep/fall/react) can be
 * forced; `do('skill:<id>')` casts a skill (docs/SPEC.md §5), subject
 * to its cooldown. Unknown names — and calls before the pet has
 * started — are a silent no-op.
 */
function doImpl(action: string, ..._args: unknown[]): void {
  if (action.startsWith('skill:')) {
    runtime?.castSkill(action.slice('skill:'.length));
    return;
  }
  runtime?.doAction(action);
}

export { doImpl as do };

/**
 * Show a speech bubble over the pet (docs/DESIGN.md §9). Messages
 * queue (at most two waiting); each stays up for `durationMs`
 * (default 2.5 s). Silent no-op before the pet has started.
 */
export function say(text: string, durationMs?: number): void {
  runtime?.say(text, durationMs);
}
