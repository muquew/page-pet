/**
 * Session runtime: everything `init()` builds once the pet packs are
 * loaded. A session owns the SHARED services — one canvas renderer,
 * one sensing engine/world, one particle system, one element-effects
 * service, one frame loop — and one {@link PetUnit} per configured
 * pet. Each unit is a full per-pet runtime (controller + vitals +
 * memory + skill engine/cooldowns + bubble + hit element), so pets
 * behave fully independently while drawing onto the same canvas and
 * sensing the same page. A {@link SocialCoordinator} lets the units
 * notice each other (chase, co-sleep, skill audience, separation).
 *
 * With a single pet configured, the session is exactly the pre-multi
 * runtime: one unit, the coordinator never claims a beat, and the
 * public API behaves bit for bit as before.
 */

import type { PetPack } from './assets/index';
import {
  Loop,
  MOOD_SAY_BOOST,
  MOOD_SKILL_BOOST,
  PetController,
  PetInteraction,
  PetMemory,
  PetStats,
  SocialCoordinator,
  THROW_MIN_SPEED_PX_PER_SEC,
  sumStats,
} from './core/index';
import type {
  MultiPetStats,
  PersonalityInput,
  PersonalityParams,
  PetStateSnapshot,
  PetStatsEntry,
  PetStatsSnapshot,
  PointerPoint,
  SocialPetHandle,
} from './core/index';
import { Renderer, createPetRenderer } from './render/index';
import type { PetRenderer } from './render/index';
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
  performCastWithCombo,
} from './skills/index';
import type { SkillDef } from './skills/index';
import type { PagePetConfig, PagePetEvent } from './index';

/** Hard cap on pets per session (docs/SPEC.md §4.3). */
export const MAX_PETS = 5;

/** One pet to spawn, resolved from the init config. */
export interface PetSpec {
  petId: string;
  petUrl: string;
  personality?: PersonalityInput;
  scale?: number;
}

/** A pet spec whose pack loaded successfully. */
export interface LoadedPet {
  spec: PetSpec;
  pack: PetPack;
}

/** One pet's entry in the multi-pet `getState()` result. */
export interface PetStateEntry extends PetStateSnapshot {
  petId: string;
  index: number;
}

/** The multi-pet `getState()` result shape. */
export interface MultiPetState {
  pets: PetStateEntry[];
}

export type { MultiPetStats, PetStatsEntry, PetStatsSnapshot } from './core/index';

/**
 * The config panel's per-pet control surface: live reads plus the
 * hot-appliers behind the panel's sliders and toggles. Personality
 * and scale changes take effect on the running pet — no restart.
 */
export interface PanelPetControl {
  petId: string;
  index: number;
  /** The personality parameters currently in effect (live object). */
  readonly personality: PersonalityParams;
  /** Replace the personality (preset name or parameter overrides). */
  setPersonality: (input: PersonalityInput) => void;
  /** The scale factor currently in effect. */
  readonly scale: number;
  /** Hot-apply a new scale factor (clamped to [0.3, 3]). */
  setScale: (factor: number) => void;
  /** All registered skill ids for this pet, in registration order. */
  skillIds: () => string[];
  /** Whether the pet may cast this skill on its own right now. */
  autoSkillEnabled: (skillId: string) => boolean;
  /** Allow/forbid autonomous casting of one skill for this pet. */
  setAutoSkillEnabled: (skillId: string, enabled: boolean) => void;
}

/** API target selector: pet index (number) or pet id (string). */
export type PetTarget = number | string;

/**
 * Resolve the init config into the list of pets to spawn. When
 * `config.pets` is an array it wins over the single-pet fields; each
 * entry falls back to the top-level `personality` / `scale` for fields
 * it does not set. Invalid entries are skipped with a console warning;
 * more than {@link MAX_PETS} valid entries are capped with a warning.
 * Without `pets`, exactly one spec is derived from the top-level
 * fields — the historical single-pet behavior.
 */
export function resolvePetSpecs(
  config: PagePetConfig,
  makeUrl: (petId: string) => string,
): { specs: PetSpec[]; multi: boolean } {
  if (Array.isArray(config.pets)) {
    const specs: PetSpec[] = [];
    for (const entry of config.pets) {
      if (!entry || typeof entry !== 'object' || typeof entry.pet !== 'string' || !entry.pet) {
        console.warn('[page-pet] ignoring invalid entry in init config "pets":', entry);
        continue;
      }
      specs.push({
        petId: entry.pet,
        petUrl: entry.petUrl ?? makeUrl(entry.pet),
        personality: entry.personality ?? config.personality,
        scale: entry.scale ?? config.scale,
      });
    }
    if (specs.length > MAX_PETS) {
      console.warn(
        `[page-pet] init config "pets" lists ${specs.length} pets; only the first ${MAX_PETS} are started.`,
      );
      specs.length = MAX_PETS;
    }
    return { specs, multi: true };
  }
  const petId = config.pet ?? 'default-cat';
  return {
    specs: [
      {
        petId,
        petUrl: config.petUrl ?? makeUrl(petId),
        personality: config.personality,
        scale: config.scale,
      },
    ],
    multi: false,
  };
}

/** Services shared by every pet unit in a session. */
interface SharedServices {
  sensing: SensingEngine;
  particles: ParticleSystem;
  effects: ElementEffects;
  coordinator: SocialCoordinator;
  resolveZones: () => Rect[];
  lastPointer: () => PointerPoint | null;
}

interface PetUnitDeps {
  container: HTMLElement;
  hostElement: Element | null;
  config: PagePetConfig;
  shared: SharedServices;
  /** Start anchor for this pet (session stacks multi-pet starts). */
  start: PointerPoint;
  /** localStorage key for this pet's element memory. */
  memoryStorageKey: string;
  /** localStorage key for this pet's interaction stats. */
  statsStorageKey: string;
  /** Emit an event with this pet's meta attached. */
  emit: (event: PagePetEvent, payload?: unknown) => void;
  /** Called after this pet cast a skill (coordinator audience). */
  notifyCast: (unit: PetUnit) => void;
  /** Called when this pet's cast (re)started the rainbow trail. */
  claimTrail: (unit: PetUnit) => void;
  /**
   * Live reduced-motion calm-mode read (docs/SPEC.md §4,
   * `respectReducedMotion`): true while the OS "reduce motion"
   * preference applies. Owned by the session (one matchMedia
   * listener); units hand it to their controllers.
   */
  isCalm: () => boolean;
}

/**
 * One pet's runtime: controller, vitals, memory, skill engine and
 * cooldowns, speech bubble, hit element and pointer interaction, plus
 * its document listeners (click-watch, video watch, form celebrate).
 * Everything a single-pet runtime had — times N, over shared services.
 */
class PetUnit {
  readonly index: number;
  readonly petId: string;
  /** Current frame size in px; follows the (hot-adjustable) scale. */
  frameW: number;
  frameH: number;
  readonly controller: PetController;
  /** The coordinator's view of this pet. */
  readonly handle: SocialPetHandle;
  /** This pet's local interaction counters (docs/SPEC.md §4.4). */
  readonly stats = new PetStats();

  private readonly manifest: PetPack['manifest'];
  private scale: number;
  private readonly shared: SharedServices;
  private readonly registry: SkillRegistry;
  private readonly skillEngine: SkillEngine;
  /** Skills the panel has barred this pet from casting on its own. */
  private readonly disabledAutoSkills = new Set<string>();
  private readonly persistStats: () => void;
  /** Ticked ms since the last stats save (throttled persistence). */
  private statsSaveAccumMs = 0;
  private readonly comboTracker: ComboTracker;
  private readonly bubble: SpeechBubble;
  private readonly hit: HTMLDivElement;
  private readonly interaction: PetInteraction;
  private readonly persistMemory: () => void;
  /** Casts happen only once the session is fully up (see arm()). */
  private autonomyArmed = false;
  /** This pet's visual (sprite/vector/puppet/live2d), chosen by pack. */
  private readonly visual: PetRenderer;
  /** The visual's resolved key for the current action (elapsed resets on change). */
  private currentAction = '';
  private actionElapsedMs = 0;
  private watchedVideo: HTMLVideoElement | null = null;
  private stopped = false;

  constructor(loaded: LoadedPet, index: number, deps: PetUnitDeps) {
    const { spec, pack } = loaded;
    const { config, shared } = deps;
    this.index = index;
    this.petId = spec.petId;
    this.manifest = pack.manifest;
    this.visual = createPetRenderer(pack);
    this.shared = shared;
    const { manifest } = pack;
    this.scale = spec.scale ?? manifest.defaultScale ?? 1;
    const scale = this.scale;
    this.frameW = manifest.frameWidth * scale;
    this.frameH = manifest.frameHeight * scale;
    const frameW = this.frameW;
    const frameH = this.frameH;
    const halfWidth = frameW / 2;
    const sensing = shared.sensing;

    // Element memory (docs/ROADMAP.md block 2): the pet remembers
    // elements it visits and elements the user clicks often. Identity
    // is a descriptor string — tag + role/kind + direct-text snippet +
    // coarse document-space position bucket — never a DOM reference,
    // so recreated elements are recognized as the same place.
    const memory = new PetMemory();
    const storageKey = deps.memoryStorageKey;
    const persistMemory = (): void => {
      if (!config.persistMemory) return;
      memory.saveTo({
        read: () => window.localStorage.getItem(storageKey),
        write: (data) => window.localStorage.setItem(storageKey, data),
      });
    };
    this.persistMemory = persistMemory;
    if (config.persistMemory) {
      try {
        memory.loadFrom({
          read: () => window.localStorage.getItem(storageKey),
          write: (data) => window.localStorage.setItem(storageKey, data),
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
        if (cy < -40 || cy > window.innerHeight + 40 || cx < 0 || cx > window.innerWidth) {
          return null;
        }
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
    // sources win on an id clash. Registry and cooldowns are per pet.
    const registry = new SkillRegistry();
    for (const def of BUILTIN_SKILLS) registry.register(def);
    for (const raw of manifest.skills ?? []) registry.registerRaw(raw);
    for (const raw of config.skills ?? []) {
      if (!registry.registerRaw(raw)) {
        console.warn('[page-pet] ignoring invalid skill definition in init config:', raw);
      }
    }
    // Combo steps referencing unknown skills can never fire; warn
    // once here (resolution itself also skips them silently).
    for (const issue of registry.comboIssues()) {
      console.warn(`[page-pet] ${issue}`);
    }
    this.registry = registry;
    const skillEngine = new SkillEngine(registry);
    this.skillEngine = skillEngine;
    this.comboTracker = new ComboTracker(registry);

    // Interaction stats (docs/SPEC.md §4.4): restored from local
    // storage only when the host opted in with `persistStats`; the
    // saves below (throttled tick + stop) follow the same rule.
    const stats = this.stats;
    const statsKey = deps.statsStorageKey;
    const persistStats = (): void => {
      if (!config.persistStats) return;
      stats.saveTo({
        read: () => window.localStorage.getItem(statsKey),
        write: (data) => window.localStorage.setItem(statsKey, data),
      });
    };
    this.persistStats = persistStats;
    if (config.persistStats) {
      try {
        stats.loadFrom({
          read: () => window.localStorage.getItem(statsKey),
          write: (data) => window.localStorage.setItem(statsKey, data),
        });
      } catch {
        // Storage blocked: stats stay in-session.
      }
    }
    /** Skills this pet may cast on its own (panel toggles applied). */
    const autoCastable = (): SkillDef[] =>
      registry.randomCastable().filter((def) => !this.disabledAutoSkills.has(def.id));
    const comboTracker = this.comboTracker;
    const particles = shared.particles;
    const effects = shared.effects;
    const bubble = new SpeechBubble(deps.container);
    this.bubble = bubble;

    /**
     * Cast skill `skillId` right now. Silent no-op when the skill is
     * unknown, on cooldown, or the pet cannot cast (dragged /
     * airborne) — a refused cast never burns the cooldown.
     */
    const performCast = (skillId: string): boolean => {
      const cast = performCastWithCombo(skillEngine, comboTracker, skillId, (def) => {
        // SPEC §2.5-style fallback: no sprite for the skill action → react.
        const actionName = def.action in manifest.actions ? def.action : 'react';
        return controller.castSkill(actionName, def.durationMs);
      });
      if (!cast) return false;
      const { def, combo } = cast;
      stats.recordSkillCast(def.id);
      controller.boostMood(MOOD_SKILL_BOOST);
      // A cast that completes a combo is presented by the combo
      // result's definition (docs/SPEC.md §5.1) — its particles,
      // element effects and radius — and the event payload is the
      // combo id. A plain cast presents its own definition.
      const presentDef = combo ? (registry.get(combo) ?? def) : def;
      const { body } = controller;
      const px = body.x;
      const py = body.y - frameH / 2;

      // Element hits: classified surfaces whose rect comes within the
      // cast radius of the pet's anchor, capped for sanity. A combo
      // presentation reaches as far as its own definition says and
      // hits more elements.
      const radius = presentDef.radius;
      const cap = combo ? 9 : 6;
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

      // Particles: the presenting definition's look. (For steam that
      // look IS a puff of white-grey bubbles — fire and snow cancel
      // into vapor, declared on the steam definition itself.)
      if (presentDef.particles === 'arc') {
        // Lightning jumps to the nearest hit element (or cracks into
        // the air beside the pet when nothing is in range).
        const target = hits[0] ?? { cx: px + (body.facing >= 0 ? 90 : -90), cy: py - 30 };
        particles.arcTo(px, py, target.cx, target.cy);
      } else if (presentDef.particles === 'rainbow') {
        particles.startTrail(3000);
        particles.burst(px, py, 'rainbow', 10);
      } else {
        particles.burst(px, py, presentDef.particles, presentDef.particleCount, presentDef.particleColor);
      }
      if (particles.trailActive) deps.claimTrail(this);

      // Element effects: skipped entirely when the presenting
      // definition declares 'none' (steam). A definition with an
      // alternate effect alternates the two across hit elements.
      if (presentDef.elementEffect.type !== 'none') {
        hits.forEach((hit, i) => {
          const eff =
            presentDef.elementEffectAlt && i % 2 === 1
              ? presentDef.elementEffectAlt
              : presentDef.elementEffect;
          if (eff.type === 'none') return;
          effects.apply(hit.el, eff.type, eff.durationMs);
        });
      }

      deps.emit('skill', combo ?? def.id);
      deps.notifyCast(this);
      return true;
    };
    this.performCastImpl = performCast;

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
      const zones = shared.resolveZones();
      for (let attempt = 0; attempt < 3; attempt++) {
        const entry = prices[Math.floor(Math.random() * prices.length)];
        const rect = sensing.entryViewportRect(entry);
        const cx = rect.x + rect.width / 2;
        const cy = rect.y + rect.height / 2;
        if (cy < -40 || cy > window.innerHeight + 40 || cx < 0 || cx > window.innerWidth) {
          continue;
        }
        if (
          zones.some((z) => cx >= z.x && cx <= z.x + z.width && cy >= z.y && cy <= z.y + z.height)
        ) {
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
      // Bounds read the unit's live frame size, so a panel-driven
      // scale change re-fits the roaming range without a restart.
      bounds: () => ({
        minX: this.frameW / 2 + 4,
        maxX: window.innerWidth - this.frameW / 2 - 4,
        groundY: window.innerHeight,
        minY: this.frameH,
      }),
      start: deps.start,
      facing: -1,
      onSleep: () => deps.emit('sleep'),
      onClick: () => deps.emit('click'),
      onDecision: () => {
        // Social interactions claim the beat first (multi-pet only;
        // with a single registered pet this always declines).
        if (shared.coordinator.claimBeat(index)) return true;
        // Rare autonomous casts (docs/DESIGN.md §6): the decision
        // maker occasionally lets the skill layer claim the beat.
        if (!this.autonomyArmed || config.enabledSkills === false) return false;
        const chance = AUTONOMY_CHANCE[config.skillFrequency ?? 'normal'];
        if (Math.random() >= chance) return false;
        const castable = autoCastable();
        if (castable.length === 0) return false;
        const picked = castable[Math.floor(Math.random() * castable.length)];
        return performCast(picked.id);
      },
      world: sensing.world(),
      calm: deps.isCalm,
      size: { width: frameW, height: frameH },
      scrollSource: () => ({ x: window.scrollX, y: window.scrollY }),
      onPriceCuriosity: pickPriceTarget,
      personality: spec.personality,
      memory: {
        keyForSurface,
        bonusFor: (key) => memory.bonusFor(key),
        favoriteKey: () => memory.favoriteKey(),
      },
      lastPointer: shared.lastPointer,
      favoriteSpot: pickFavoriteSpot,
      onStand: (surfaceId) => {
        const key = keyForSurface(surfaceId);
        stats.recordLanding(key);
        if (key) {
          memory.recordVisit(key);
          persistMemory();
        }
      },
    });
    this.controller = controller;

    // The coordinator's view of this pet.
    const liveFrameW = (): number => this.frameW;
    this.handle = {
      petId: this.petId,
      index,
      get x() {
        return controller.body.x;
      },
      get y() {
        return controller.body.y;
      },
      get state() {
        return controller.state;
      },
      get grounded() {
        return controller.body.grounded;
      },
      get width() {
        return liveFrameW();
      },
      faceToward: (x) => controller.faceToward(x),
      react: () => {
        const s = controller.state;
        if (s === 'dragged' || s === 'fall' || s === 'climb' || s === 'skill' || s === 'sleep') {
          return false;
        }
        if (!controller.body.grounded || controller.isClinging) return false;
        controller.celebrate();
        return true;
      },
      chasePoint: (x, run) => controller.chasePoint(x, run),
      fleePoint: (x) => controller.fleePoint(x),
      sleepBesidePoint: (x) => controller.sleepBesidePoint(x),
      nudgeX: (dx) => controller.nudgeX(dx),
    };

    // Watch behavior: clicks anywhere on the page (capture phase) make
    // the pet face and approach the clicked element. Clicks on the pet
    // itself are retargeted to the host element and handled by the
    // pointer interaction instead, so they are ignored here.
    const hostElement = deps.hostElement;
    const onDocumentClick = (event: MouseEvent): void => {
      const target = event.target;
      if (!(target instanceof Element) || target === hostElement || hostElement?.contains(target)) {
        return;
      }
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
    this.onDocumentClick = onDocumentClick;
    document.addEventListener('click', onDocumentClick, true);

    // Semantic reactions (sensing semantics): a playing video draws
    // the pet over to watch it; a submitted form makes it celebrate.
    // Media events do not bubble, so all of these listen in the
    // capture phase.
    const startVideoWatch = (video: HTMLVideoElement): void => {
      const entry = sensing.entryForElement(video);
      if (!entry || !entry.semantics?.has('video')) return;
      const rect = sensing.entryViewportRect(entry);
      // Only react to videos at least partly in view.
      if (rect.y + rect.height < 0 || rect.y > window.innerHeight) return;
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      const zones = shared.resolveZones();
      if (zones.some((z) => cx >= z.x && cx <= z.x + z.width && cy >= z.y && cy <= z.y + z.height)) {
        return;
      }
      // Viewing spot: the first surface below the video's bottom edge.
      // The video's own top edge is above that line, so the pet settles
      // under or beside the video — never on top of it.
      const below = sensing.world().surfaceBelow(cx, rect.y + rect.height + 2);
      const spotX = Math.min(Math.max(cx, halfWidth + 4), window.innerWidth - halfWidth - 4);
      this.watchedVideo = video;
      controller.watchMedia({ spotX, surfaceId: below.elementId, faceX: cx });
    };
    this.startVideoWatchImpl = startVideoWatch;

    const onVideoPlay = (event: Event): void => {
      const target = event.target;
      if (target instanceof HTMLVideoElement) startVideoWatch(target);
    };
    const onVideoStop = (event: Event): void => {
      if (this.watchedVideo !== null && event.target === this.watchedVideo) {
        this.watchedVideo = null;
        controller.stopMediaWatch();
      }
    };
    this.onVideoPlay = onVideoPlay;
    this.onVideoStop = onVideoStop;
    document.addEventListener('play', onVideoPlay, true);
    document.addEventListener('pause', onVideoStop, true);
    document.addEventListener('ended', onVideoStop, true);

    const onFormSubmit = (event: Event): void => {
      // Calm mode (reduced motion): no celebratory hop, no cast.
      if (deps.isCalm()) return;
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      const entry = sensing.entryForElement(form);
      if (!entry?.semantics?.has('form')) return;
      if (controller.state === 'skill') return; // never interrupt a cast
      controller.celebrate();
      // …and cast the default skill, when the host allows autonomous
      // skills (docs/SPEC.md §4) and the cooldown permits.
      if (config.enabledSkills === false) return;
      const defaultSkill = registry.has('sparkle') ? 'sparkle' : autoCastable()[0]?.id;
      if (defaultSkill) performCast(defaultSkill);
    };
    this.onFormSubmit = onFormSubmit;
    document.addEventListener('submit', onFormSubmit, true);

    // The pet's pointer target: an invisible box that follows the
    // drawn sprite frame. It is the only element in the overlay that
    // takes pointer events; touch-action:none keeps drags from
    // scrolling.
    const hit = document.createElement('div');
    hit.setAttribute('data-page-pet-hit', '');
    hit.style.cssText = 'position:absolute;pointer-events:auto;touch-action:none;cursor:grab;';
    deps.container.appendChild(hit);
    this.hit = hit;

    this.interaction = new PetInteraction(hit, {
      onGrab: (point) => {
        hit.style.cursor = 'grabbing';
        controller.grab(point);
      },
      onDrag: (point) => controller.dragTo(point),
      onRelease: ({ vx, vy }) => {
        hit.style.cursor = 'grab';
        stats.recordDrag();
        if (Math.hypot(vx, vy) >= THROW_MIN_SPEED_PX_PER_SEC) stats.recordThrow();
        controller.release(vx, vy);
      },
      onClick: () => {
        hit.style.cursor = 'grab';
        stats.recordClick();
        controller.click();
      },
    });
  }

  private readonly performCastImpl: (skillId: string) => boolean;
  private readonly startVideoWatchImpl: (video: HTMLVideoElement) => void;
  private readonly onDocumentClick: (event: MouseEvent) => void;
  private readonly onVideoPlay: (event: Event) => void;
  private readonly onVideoStop: (event: Event) => void;
  private readonly onFormSubmit: (event: Event) => void;

  /** Anchor position reads for the session loop (trail following). */
  get bodyX(): number {
    return this.controller.body.x;
  }

  get bodyY(): number {
    return this.controller.body.y;
  }

  /**
   * Finish starting this pet once the shared sensing table exists:
   * arm autonomous casts and notice a video that is already playing
   * (autoplay). Mirrors the pre-multi runtime's start order.
   */
  arm(): void {
    this.autonomyArmed = true;
    const sensing = this.shared.sensing;
    for (const entry of sensing.table.entries) {
      if (!entry.semantics?.has('video')) continue;
      const el = entry.el;
      if (el instanceof HTMLVideoElement && !el.paused && el.currentTime > 0) {
        this.startVideoWatchImpl(el);
        break;
      }
    }
  }

  /** Advance this pet's behavior by one frame. */
  updateController(dtMs: number): void {
    this.controller.update(dtMs);
  }

  /** Draw this pet's visual, bubble and hit box for the frame. */
  draw(renderer: Renderer, dtMs: number): void {
    const { manifest } = this;
    const { body } = this.controller;
    // The visual defines what "the same animation" means via its
    // resolved key; the per-action clock resets only when it changes
    // (for sprite packs this is exactly the pre-abstraction behavior:
    // a fresh Animator per resolved strip).
    const rawAction = this.controller.actionName;
    const key = this.visual.resolveAction(rawAction);
    if (key !== this.currentAction) {
      this.currentAction = key;
      this.actionElapsedMs = 0;
    }
    this.actionElapsedMs += dtMs;
    this.visual.draw(renderer.context, {
      action: rawAction,
      elapsedMs: this.actionElapsedMs,
      facing: body.facing,
      tilt: this.controller.tilt,
      scale: this.scale,
      x: body.x,
      y: body.y,
    });

    // The speech bubble follows the pet's head.
    this.bubble.update(dtMs, body.x, body.y - this.frameH);

    // Keep the hit box exactly over the drawn frame.
    this.hit.style.left = `${body.x - manifest.anchor.x * this.frameW}px`;
    this.hit.style.top = `${body.y - manifest.anchor.y * this.frameH}px`;
    this.hit.style.width = `${this.frameW}px`;
    this.hit.style.height = `${this.frameH}px`;
  }

  /** Force a behavior by action name (the public `do`). */
  doAction(action: string): void {
    this.controller.doAction(action);
  }

  /** Cast a skill by id (the public `do('skill:<id>')`). */
  castSkill(skillId: string): void {
    this.performCastImpl(skillId);
  }

  /** Show a speech bubble over this pet (the public `say`). */
  say(text: string, durationMs?: number): void {
    this.controller.boostMood(MOOD_SAY_BOOST);
    this.bubble.say(text, durationMs);
  }

  /** This pet's plain state snapshot. */
  snapshot(): PetStateSnapshot {
    return this.controller.getState();
  }

  /** The personality parameters currently in effect (live object). */
  get personality(): PersonalityParams {
    return this.controller.personality;
  }

  /** Hot-swap this pet's personality (panel sliders; no restart). */
  setPersonality(input: PersonalityInput): void {
    this.controller.setPersonality(input);
  }

  /** The scale factor currently in effect. */
  get currentScale(): number {
    return this.scale;
  }

  /**
   * Hot-apply a new scale factor: frame size, controller size gates
   * and the roaming bounds (which read the live frame size) follow
   * immediately. Returns the factor actually applied.
   */
  setScale(factor: number): number {
    const clamped = Number.isFinite(factor) ? Math.min(3, Math.max(0.3, factor)) : this.scale;
    this.scale = clamped;
    this.frameW = this.manifest.frameWidth * clamped;
    this.frameH = this.manifest.frameHeight * clamped;
    this.controller.setSize(this.frameW, this.frameH);
    return clamped;
  }

  /** All registered skill ids for this pet, in registration order. */
  skillIds(): string[] {
    return this.registry.all().map((def) => def.id);
  }

  /** Whether this pet may cast `skillId` on its own (panel toggle). */
  autoSkillEnabled(skillId: string): boolean {
    return !this.disabledAutoSkills.has(skillId);
  }

  /** Allow/forbid autonomous casting of one skill (panel toggle). */
  setAutoSkillEnabled(skillId: string, enabled: boolean): void {
    if (enabled) this.disabledAutoSkills.delete(skillId);
    else this.disabledAutoSkills.add(skillId);
  }

  /** Advance the stats' active-time counter; saves are throttled. */
  tickStats(dtMs: number): void {
    this.stats.tick(dtMs);
    this.statsSaveAccumMs += dtMs;
    if (this.statsSaveAccumMs >= 5000) {
      this.statsSaveAccumMs = 0;
      this.persistStats();
    }
  }

  /** This pet's stats entry for the `getStats()` shapes. */
  statsEntry(): PetStatsEntry {
    return { petId: this.petId, index: this.index, ...this.stats.snapshot() };
  }

  /** Zero this pet's stats (and persist the reset, when enabled). */
  resetStats(): void {
    this.stats.reset();
    this.statsSaveAccumMs = 0;
    this.persistStats();
  }

  /** This pet's state entry for the multi-pet `getState()` shape. */
  stateEntry(): PetStateEntry {
    return { petId: this.petId, index: this.index, ...this.controller.getState() };
  }

  /** Tear down everything this unit owns. Idempotent. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.interaction.destroy();
    this.persistMemory();
    this.persistStats();
    document.removeEventListener('click', this.onDocumentClick, true);
    document.removeEventListener('play', this.onVideoPlay, true);
    document.removeEventListener('pause', this.onVideoStop, true);
    document.removeEventListener('ended', this.onVideoStop, true);
    document.removeEventListener('submit', this.onFormSubmit, true);
    this.bubble.destroy();
    this.visual.dispose();
    this.skillEngine.reset();
    this.comboTracker.reset();
    this.hit.remove();
  }
}

/** Session constructor arguments. */
export interface PetSessionArgs {
  container: HTMLElement;
  hostElement: Element | null;
  config: PagePetConfig;
  loaded: LoadedPet[];
  multi: boolean;
  /** Emit an event; `meta` identifies the pet it came from, if any. */
  emit: (event: PagePetEvent, payload: unknown, meta?: { petId: string; petIndex: number }) => void;
}

/**
 * A running session: shared services + pet units + the frame loop,
 * plus the API routing (target resolution) behind `do` / `say` /
 * `getState`.
 */
export class PetSession {
  readonly multi: boolean;
  /** One info record per started pet, in index order. */
  readonly petInfos: Array<{ petId: string; index: number }>;
  /**
   * The live init config. Units read the shared fields (skills
   * switch/frequency, forbidden zones) through this object on every
   * use, so the config panel hot-applies by mutating it.
   */
  readonly config: PagePetConfig;

  private readonly units: PetUnit[] = [];
  private readonly renderer: Renderer;
  private readonly sensing: SensingEngine;
  private readonly particles = new ParticleSystem();
  private readonly effects: ElementEffects;
  private readonly coordinator = new SocialCoordinator();
  private readonly loop: Loop;
  private trailOwner: PetUnit | null = null;
  private stopped = false;

  /** Last known pointer position (a glum pet seeks it out). */
  private lastPointer: PointerPoint | null = null;
  private readonly onPointerMove = (event: PointerEvent): void => {
    this.lastPointer = { x: event.clientX, y: event.clientY };
  };

  /**
   * Reduced-motion calm mode (docs/SPEC.md §4, `respectReducedMotion`,
   * default true): while the OS asks for reduced motion, every pet in
   * the session stays at its anchor — no roaming, no autonomous casts,
   * no click/video watching (see PetController's `calm` option). One
   * matchMedia listener per session; the flag is read live, so an OS
   * preference change applies at the pets' next decision.
   */
  private calmNow: boolean;
  private readonly calmQuery: MediaQueryList | null;
  private readonly onCalmChange = (event: MediaQueryListEvent): void => {
    this.calmNow = this.config.respectReducedMotion !== false && event.matches;
  };
  private readonly isCalm = (): boolean => this.calmNow;

  constructor(args: PetSessionArgs) {
    const { container, config, loaded } = args;
    this.multi = args.multi;
    this.config = config;
    this.petInfos = loaded.map((l, i) => ({ petId: l.spec.petId, index: i }));

    this.calmQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    this.calmNow = config.respectReducedMotion !== false && (this.calmQuery?.matches ?? false);
    this.calmQuery?.addEventListener?.('change', this.onCalmChange);

    this.renderer = new Renderer(container);

    // Forbidden zones (docs/SPEC.md §4) hide surfaces from the pets:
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

    // Per-pet frame sizes (scale resolved per pet); the shared
    // sensing engine is sized for the largest pet so its platforms
    // fit every pet.
    const sizes = loaded.map(({ spec, pack }) => {
      const scale = spec.scale ?? pack.manifest.defaultScale ?? 1;
      return {
        frameW: pack.manifest.frameWidth * scale,
        frameH: pack.manifest.frameHeight * scale,
      };
    });
    const maxW = Math.max(...sizes.map((s) => s.frameW));
    const maxH = Math.max(...sizes.map((s) => s.frameH));

    // Page sensing (docs/DESIGN.md §7): scan the host document into a
    // geometry table; the controllers stand the pets on element tops.
    this.sensing = new SensingEngine(new DomGeometryProvider(args.hostElement), {
      petWidthPx: maxW,
      petHeightPx: maxH,
      forbiddenZones: resolveZones,
    });
    const sensing = this.sensing;

    const particles = this.particles;
    this.effects = new ElementEffects(document, {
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

    document.addEventListener('pointermove', this.onPointerMove, { passive: true });

    const shared: SharedServices = {
      sensing,
      particles,
      effects: this.effects,
      coordinator: this.coordinator,
      resolveZones,
      lastPointer: () => this.lastPointer,
    };

    // Memory storage keys: per origin + pet id; when several pets in
    // one session share a pack id, suffix the index so their memories
    // stay independent (single-pet keys are unchanged).
    const idCounts = new Map<string, number>();
    for (const { pack } of loaded) {
      idCounts.set(pack.manifest.id, (idCounts.get(pack.manifest.id) ?? 0) + 1);
    }

    // Start positions: the first pet takes the configured spot; in
    // multi-pet mode the rest stack inward from it, one frame apart.
    let stackOffset = 0;
    loaded.forEach((loadedPet, index) => {
      const { frameW } = sizes[index];
      const halfWidth = frameW / 2;
      const pos = config.position;
      const startX =
        typeof pos === 'object'
          ? index === 0
            ? pos.x
            : pos.x - stackOffset
          : pos === 'bottom-left'
            ? halfWidth + 24 + stackOffset
            : window.innerWidth - halfWidth - 24 - stackOffset;
      const startY = typeof pos === 'object' ? pos.y : window.innerHeight;
      stackOffset += frameW + 16;

      const unit = new PetUnit(loadedPet, index, {
        container,
        hostElement: args.hostElement,
        config,
        shared,
        start: { x: startX, y: startY },
        memoryStorageKey:
          (idCounts.get(loadedPet.pack.manifest.id) ?? 0) > 1
            ? `page-pet:memory:${window.location.origin}:${loadedPet.pack.manifest.id}#${index}`
            : `page-pet:memory:${window.location.origin}:${loadedPet.pack.manifest.id}`,
        statsStorageKey:
          (idCounts.get(loadedPet.pack.manifest.id) ?? 0) > 1
            ? `page-pet:stats:${window.location.origin}:${loadedPet.pack.manifest.id}#${index}`
            : `page-pet:stats:${window.location.origin}:${loadedPet.pack.manifest.id}`,
        emit: (event, payload) =>
          args.emit(event, payload, { petId: loadedPet.spec.petId, petIndex: index }),
        notifyCast: (caster) => this.coordinator.onSkillCast(caster.index),
        claimTrail: (unit) => {
          this.trailOwner = unit;
        },
        isCalm: this.isCalm,
      });
      this.units.push(unit);
      this.coordinator.register(unit.handle);
    });

    this.loop = new Loop((dtMs) => {
      for (const unit of this.units) {
        unit.updateController(dtMs);
        unit.tickStats(dtMs);
      }
      this.coordinator.update(dtMs);
      this.renderer.clear();
      for (const unit of this.units) unit.draw(this.renderer, dtMs);

      // Skill particles share the pets' canvas (docs/DESIGN.md §4).
      // The rainbow trail sheds ribbon particles at its owner's
      // position for as long as it is active.
      const owner = this.trailOwner;
      if (particles.trailActive && owner) {
        particles.trailTick(owner.bodyX, owner.bodyY - owner.frameH / 2);
      }
      particles.update(dtMs);
      if (particles.aliveCount > 0 || particles.arcAlive > 0) {
        particles.draw(this.renderer.context);
      }
    });
  }

  /** Start sensing, arm the units and start the frame loop. */
  start(): void {
    this.sensing.start();
    for (const unit of this.units) unit.arm();
    this.loop.start();
  }

  /** Stop everything and remove all traces. Idempotent. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.loop.stop();
    for (const unit of this.units) unit.stop();
    this.calmQuery?.removeEventListener?.('change', this.onCalmChange);
    document.removeEventListener('pointermove', this.onPointerMove);
    this.sensing.stop();
    this.effects.destroy();
    this.particles.clear();
    this.renderer.destroy();
  }

  /** Resolve an API target to a unit; undefined target = first pet. */
  private resolveUnit(target?: PetTarget): PetUnit | null {
    if (target === undefined) return this.units[0] ?? null;
    if (typeof target === 'number') return this.units[target] ?? null;
    return this.units.find((u) => u.petId === target) ?? null;
  }

  /** Force a behavior on the targeted pet (default: the first pet). */
  doAction(action: string, target?: PetTarget): void {
    this.resolveUnit(target)?.doAction(action);
  }

  /** Cast a skill on the targeted pet (default: the first pet). */
  castSkill(skillId: string, target?: PetTarget): void {
    this.resolveUnit(target)?.castSkill(skillId);
  }

  /** Show a speech bubble over the targeted pet (default: first). */
  say(text: string, durationMs?: number, target?: PetTarget): void {
    this.resolveUnit(target)?.say(text, durationMs);
  }

  /**
   * State read behind the public `getState()`: with a target, that
   * pet's entry; without one, the plain snapshot in single-pet mode
   * or `{ pets: [...] }` in multi-pet mode.
   */
  getState(target?: PetTarget): PetStateSnapshot | MultiPetState | PetStateEntry | null {
    if (target !== undefined) {
      const unit = this.resolveUnit(target);
      return unit ? unit.stateEntry() : null;
    }
    if (!this.multi) return this.units[0]?.snapshot() ?? null;
    return { pets: this.units.map((u) => u.stateEntry()) };
  }

  /**
   * Stats read behind the public `getStats()`: same shapes and
   * targeting conventions as {@link getState} — with a target, that
   * pet's entry; without one, the plain snapshot in single-pet mode
   * or `{ pets, totals }` in multi-pet mode.
   */
  getStats(target?: PetTarget): PetStatsSnapshot | MultiPetStats | PetStatsEntry | null {
    if (target !== undefined) {
      const unit = this.resolveUnit(target);
      return unit ? unit.statsEntry() : null;
    }
    if (!this.multi) return this.units[0]?.stats.snapshot() ?? null;
    const pets = this.units.map((u) => u.statsEntry());
    return { pets, totals: sumStats(pets) };
  }

  /** Zero the targeted pet's stats (default: every pet). */
  resetStats(target?: PetTarget): void {
    if (target !== undefined) {
      this.resolveUnit(target)?.resetStats();
      return;
    }
    for (const unit of this.units) unit.resetStats();
  }

  // -- Config panel facade -------------------------------------------

  /** Per-pet controls for the config panel (live, hot-applying). */
  panelPets(): PanelPetControl[] {
    return this.units.map((unit) => ({
      petId: unit.petId,
      index: unit.index,
      get personality() {
        return unit.personality;
      },
      setPersonality: (input) => unit.setPersonality(input),
      get scale() {
        return unit.currentScale;
      },
      setScale: (factor) => this.setPetScale(unit.index, factor),
      skillIds: () => unit.skillIds(),
      autoSkillEnabled: (skillId) => unit.autoSkillEnabled(skillId),
      setAutoSkillEnabled: (skillId, enabled) => unit.setAutoSkillEnabled(skillId, enabled),
    }));
  }

  /**
   * Hot-apply a pet's scale, then re-fit the shared sensing engine
   * to the largest pet so platform gates follow the new sizes.
   */
  setPetScale(target: PetTarget, factor: number): void {
    const unit = this.resolveUnit(target);
    if (!unit) return;
    unit.setScale(factor);
    let maxW = 0;
    let maxH = 0;
    for (const u of this.units) {
      maxW = Math.max(maxW, u.frameW);
      maxH = Math.max(maxH, u.frameH);
    }
    this.sensing.setPetSize(maxW, maxH);
  }

  /** The config's rect-shaped forbidden zones (panel-managed). */
  forbiddenRectZones(): Rect[] {
    return (this.config.forbiddenZones ?? []).filter(
      (z): z is Rect => typeof z !== 'string',
    );
  }

  /** The config's selector-shaped forbidden zones (panel read-only). */
  forbiddenSelectorZones(): string[] {
    return (this.config.forbiddenZones ?? []).filter(
      (z): z is string => typeof z === 'string',
    );
  }

  /**
   * Replace the rect-shaped forbidden zones, keeping any selector
   * zones untouched. Zones are consulted live on every sensing
   * query, so this takes effect immediately.
   */
  setForbiddenRectZones(rects: Rect[]): void {
    this.config.forbiddenZones = [...rects, ...this.forbiddenSelectorZones()];
  }
}
