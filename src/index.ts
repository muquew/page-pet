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
 * speech bubble over its head. A personality (host-configured) and
 * mood/energy meters shape its decisions, and it remembers the
 * elements it visits and the ones the user clicks often; `getState()`
 * reports the live state and meters. `destroy()` stops everything and
 * removes all traces.
 */

import { loadPetPack, resolveActionName } from './assets/index';
import type { PetPack } from './assets/index';
import {
  Loop,
  MOOD_SAY_BOOST,
  MOOD_SKILL_BOOST,
  PetController,
  PetInteraction,
  PetMemory,
} from './core/index';
import type { PersonalityInput, PetStateSnapshot } from './core/index';
import { Animator, Renderer } from './render/index';
import { DomGeometryProvider, SensingEngine } from './sensing/index';
import type { ClassifiedEntry, Rect } from './sensing/index';
import {
  BUILTIN_SKILLS,
  ComboTracker,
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

/** Live pet state as returned by {@link getState}. */
export type PagePetState = PetStateSnapshot;

/** The running pet runtime, if a pack loaded successfully. */
interface Runtime {
  stop: () => void;
  doAction: (action: string) => void;
  castSkill: (skillId: string) => void;
  say: (text: string, durationMs?: number) => void;
  getState: () => PagePetState;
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

  // Element memory (docs/ROADMAP.md block 2): the pet remembers
  // elements it visits and elements the user clicks often. Identity is
  // a descriptor string — tag + role/kind + direct-text snippet +
  // coarse document-space position bucket — never a DOM reference, so
  // recreated elements are recognized as the same place.
  const memory = new PetMemory();
  const memoryStorageKey = `page-pet:memory:${window.location.origin}:${manifest.id}`;
  const persistMemory = (): void => {
    if (!config.persistMemory) return;
    memory.saveTo({
      read: () => window.localStorage.getItem(memoryStorageKey),
      write: (data) => window.localStorage.setItem(memoryStorageKey, data),
    });
  };
  if (config.persistMemory) {
    try {
      memory.loadFrom({
        read: () => window.localStorage.getItem(memoryStorageKey),
        write: (data) => window.localStorage.setItem(memoryStorageKey, data),
      });
    } catch {
      // Storage blocked (privacy mode etc.): memory stays in-session.
    }
  }
  const keyForEntry = (entry: ClassifiedEntry): string | null => {
    const el = entry.el;
    if (!el) return null;
    let text = '';
    for (const node of el.childNodes) {
      if (node.nodeType === 3) text += node.textContent ?? '';
    }
    text = text.replace(/\s+/g, ' ').trim().slice(0, 24);
    const role = el.getAttribute('role') ?? entry.kind;
    const bucketX = Math.round(entry.rect.x / 240);
    const bucketY = Math.round(entry.rect.y / 240);
    return `${el.tagName.toLowerCase()}|${role}|${text}|${bucketX},${bucketY}`;
  };
  const keyForSurface = (surfaceId: number): string | null => {
    const surface = sensing.world().surfaceForElement(surfaceId);
    if (!surface?.el) return null;
    const entry = sensing.entryForElement(surface.el);
    return entry ? keyForEntry(entry) : null;
  };

  /** Last known pointer position (the glum pet seeks it out). */
  let lastPointer: { x: number; y: number } | null = null;
  const onPointerMove = (event: PointerEvent): void => {
    lastPointer = { x: event.clientX, y: event.clientY };
  };
  document.addEventListener('pointermove', onPointerMove, { passive: true });

  /**
   * Favorite-spot provider: when the remembered favorite element is
   * currently on screen, offer it as a watch target so the pet can
   * revisit it (故地重游).
   */
  const pickFavoriteSpot = (): { x: number; surfaceId: number | null } | null => {
    const favorite = memory.favoriteKey();
    if (!favorite || !memory.isFavorite(favorite)) return null;
    for (const entry of sensing.table.entries) {
      if (keyForEntry(entry) !== favorite) continue;
      const rect = sensing.entryViewportRect(entry);
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      if (cy < -40 || cy > window.innerHeight + 40 || cx < 0 || cx > window.innerWidth) return null;
      return {
        x: cx,
        surfaceId: sensing.world().surfaceForElement(entry.id) ? entry.id : null,
      };
    }
    return null;
  };

  // Skill layer (docs/DESIGN.md §8, docs/SPEC.md §5): definitions are
  // the engine built-ins, overlaid with the pack's own `skills`
  // array, overlaid with the host config's `skills` array — later
  // sources win on an id clash.
  const registry = new SkillRegistry();
  for (const def of BUILTIN_SKILLS) registry.register(def);
  for (const raw of manifest.skills ?? []) registry.registerRaw(raw);
  for (const raw of config.skills ?? []) {
    if (!registry.registerRaw(raw)) {
      console.warn('[page-pet] ignoring invalid skill definition in init config:', raw);
    }
  }
  const skillEngine = new SkillEngine(registry);
  const comboTracker = new ComboTracker();
  const particles = new ParticleSystem();
  const effects = new ElementEffects(document, {
    // Shatter's visual half: triangle shards in the element's own
    // background color, spawned over its rect on the shared canvas.
    onShatter: (info) =>
      particles.shardBurst(
        info.x + info.width / 2,
        info.y + info.height / 2,
        info.width,
        info.height,
        info.color,
      ),
  });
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
    controller.boostMood(MOOD_SKILL_BOOST);
    // A cast that chains into a combo replaces the plain presentation
    // (and the event payload) with the combo's.
    const combo = comboTracker.noteCast(def.id, def.particles);
    const { body } = controller;
    const px = body.x;
    const py = body.y - frameH / 2;

    // Element hits: classified surfaces whose rect comes within the
    // cast radius of the pet's anchor, capped for sanity. A storm
    // combo reaches half again as far and hits more elements.
    const radius = combo === 'storm-sparkle' ? def.radius * 1.5 : def.radius;
    const cap = combo === 'storm-sparkle' ? 9 : 6;
    const near = sensing.world().surfacesInRect({
      x: body.x - radius,
      y: body.y - radius,
      width: radius * 2,
      height: radius * 2,
    });
    const hits: Array<{ el: Element; cx: number; cy: number }> = [];
    const seen = new Set<Element>();
    for (const surface of near) {
      if (!surface.el || hits.length >= cap || seen.has(surface.el)) continue;
      const dx = Math.max(surface.x1 - body.x, 0, body.x - surface.x2);
      const dy = Math.max(surface.top - body.y, 0, body.y - surface.bottom);
      if (Math.hypot(dx, dy) > radius) continue;
      seen.add(surface.el);
      hits.push({
        el: surface.el,
        cx: (surface.x1 + surface.x2) / 2,
        cy: (surface.top + surface.bottom) / 2,
      });
    }

    // Particles: per skill look, with combo overrides.
    if (combo === 'steam') {
      // Fire meets snow: a puff of white-grey steam bubbles instead.
      particles.burst(px, py, 'bubble', 26, '#d7dde3');
    } else if (def.particles === 'arc') {
      // Lightning jumps to the nearest hit element (or cracks into
      // the air beside the pet when nothing is in range).
      const target = hits[0] ?? { cx: px + (body.facing >= 0 ? 90 : -90), cy: py - 30 };
      particles.arcTo(px, py, target.cx, target.cy);
    } else if (def.particles === 'rainbow') {
      particles.startTrail(3000);
      particles.burst(px, py, 'rainbow', 10);
    } else {
      particles.burst(px, py, def.particles);
    }
    if (combo === 'frenzy') particles.startTrail(3000);

    // Element effects (steam has none — it all went up in vapor).
    if (combo === 'storm-sparkle') {
      hits.forEach((hit, i) =>
        effects.apply(hit.el, i % 2 === 0 ? 'shake' : 'glow', def.elementEffect.durationMs),
      );
    } else if (combo !== 'steam') {
      for (const hit of hits) {
        effects.apply(hit.el, def.elementEffect.type, def.elementEffect.durationMs);
      }
    }

    emit('skill', combo ?? def.id);
    return true;
  };

  /** Autonomous-cast chance per decision, by host frequency setting. */
  const AUTONOMY_CHANCE = { low: 0.03, normal: 0.06, high: 0.12 } as const;

  /**
   * Price curiosity provider: pick a visible, unzoned price element
   * (semantic sensing) for the controller to go watch. Null when no
   * price is on screen.
   */
  const pickPriceTarget = (): { x: number; surfaceId: number | null } | null => {
    const prices = sensing.table.entries.filter((e) => e.semantics?.has('price'));
    if (prices.length === 0) return null;
    const zones = resolveZones();
    for (let attempt = 0; attempt < 3; attempt++) {
      const entry = prices[Math.floor(Math.random() * prices.length)];
      const rect = sensing.entryViewportRect(entry);
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      if (cy < -40 || cy > window.innerHeight + 40 || cx < 0 || cx > window.innerWidth) continue;
      if (zones.some((z) => cx >= z.x && cx <= z.x + z.width && cy >= z.y && cy <= z.y + z.height)) {
        continue;
      }
      return {
        x: cx,
        surfaceId: sensing.world().surfaceForElement(entry.id) ? entry.id : null,
      };
    }
    return null;
  };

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
    scrollSource: () => ({ x: window.scrollX, y: window.scrollY }),
    onPriceCuriosity: pickPriceTarget,
    personality: config.personality,
    memory: {
      keyForSurface,
      bonusFor: (key) => memory.bonusFor(key),
      favoriteKey: () => memory.favoriteKey(),
    },
    lastPointer: () => lastPointer,
    favoriteSpot: pickFavoriteSpot,
    onStand: (surfaceId) => {
      const key = keyForSurface(surfaceId);
      if (key) {
        memory.recordVisit(key);
        persistMemory();
      }
    },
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
    // Memory: the pet notes what the user clicks, and clicks on its
    // remembered favorite get the extraordinary-trip treatment.
    const key = keyForEntry(entry);
    if (key) {
      memory.recordClick(key);
      persistMemory();
    }
    const rect = sensing.entryViewportRect(entry);
    controller.watch({
      x: rect.x + rect.width / 2,
      surfaceId: sensing.world().surfaceForElement(entry.id) ? entry.id : null,
      favorite: key ? memory.isFavorite(key) : false,
    });
  };
  document.addEventListener('click', onDocumentClick, true);

  // Semantic reactions (sensing semantics): a playing video draws the
  // pet over to watch it; a submitted form makes it celebrate. Media
  // events do not bubble, so all of these listen in the capture phase.
  let watchedVideo: HTMLVideoElement | null = null;

  const startVideoWatch = (video: HTMLVideoElement): void => {
    const entry = sensing.entryForElement(video);
    if (!entry || !entry.semantics?.has('video')) return;
    const rect = sensing.entryViewportRect(entry);
    // Only react to videos at least partly in view.
    if (rect.y + rect.height < 0 || rect.y > window.innerHeight) return;
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const zones = resolveZones();
    if (zones.some((z) => cx >= z.x && cx <= z.x + z.width && cy >= z.y && cy <= z.y + z.height)) {
      return;
    }
    // Viewing spot: the first surface below the video's bottom edge.
    // The video's own top edge is above that line, so the pet settles
    // under or beside the video — never on top of it.
    const below = sensing.world().surfaceBelow(cx, rect.y + rect.height + 2);
    const spotX = Math.min(Math.max(cx, halfWidth + 4), window.innerWidth - halfWidth - 4);
    watchedVideo = video;
    controller.watchMedia({ spotX, surfaceId: below.elementId, faceX: cx });
  };

  const onVideoPlay = (event: Event): void => {
    const target = event.target;
    if (target instanceof HTMLVideoElement) startVideoWatch(target);
  };
  const onVideoStop = (event: Event): void => {
    if (watchedVideo !== null && event.target === watchedVideo) {
      watchedVideo = null;
      controller.stopMediaWatch();
    }
  };
  document.addEventListener('play', onVideoPlay, true);
  document.addEventListener('pause', onVideoStop, true);
  document.addEventListener('ended', onVideoStop, true);

  // A video already playing when the pet starts (autoplay) counts too.
  for (const entry of sensing.table.entries) {
    if (!entry.semantics?.has('video')) continue;
    const el = entry.el;
    if (el instanceof HTMLVideoElement && !el.paused && el.currentTime > 0) {
      startVideoWatch(el);
      break;
    }
  }

  const onFormSubmit = (event: Event): void => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const entry = sensing.entryForElement(form);
    if (!entry?.semantics?.has('form')) return;
    if (controller.state === 'skill') return; // never interrupt a cast
    controller.celebrate();
    // …and cast the default skill, when the host allows autonomous
    // skills (docs/SPEC.md §4) and the cooldown permits.
    if (config.enabledSkills === false) return;
    const defaultSkill = registry.has('sparkle')
      ? 'sparkle'
      : registry.randomCastable()[0]?.id;
    if (defaultSkill) performCast(defaultSkill);
  };
  document.addEventListener('submit', onFormSubmit, true);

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
      rotation: controller.tilt,
    });

    // Skill particles share the pet's canvas (docs/DESIGN.md §4).
    // The rainbow trail sheds ribbon particles at the pet's position
    // for as long as it is active.
    particles.trailTick(body.x, body.y - frameH / 2);
    particles.update(dtMs);
    if (particles.aliveCount > 0 || particles.arcAlive > 0) particles.draw(renderer.context);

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
      persistMemory();
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('click', onDocumentClick, true);
      document.removeEventListener('play', onVideoPlay, true);
      document.removeEventListener('pause', onVideoStop, true);
      document.removeEventListener('ended', onVideoStop, true);
      document.removeEventListener('submit', onFormSubmit, true);
      sensing.stop();
      bubble.destroy();
      effects.destroy();
      particles.clear();
      skillEngine.reset();
      comboTracker.reset();
      hit.remove();
      renderer.destroy();
    },
    doAction: (action: string) => controller.doAction(action),
    castSkill: (skillId: string) => {
      performCast(skillId);
    },
    say: (text: string, durationMs?: number) => {
      controller.boostMood(MOOD_SAY_BOOST);
      bubble.say(text, durationMs);
    },
    getState: () => controller.getState(),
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

/**
 * Read the pet's live state: current state name, the mood and energy
 * meters (0..100) and the resolved personality parameters in effect.
 * Returns null before the pet has started (or after destroy).
 */
export function getState(): PagePetState | null {
  return runtime?.getState() ?? null;
}
