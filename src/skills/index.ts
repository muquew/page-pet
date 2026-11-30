/**
 * Skill system (docs/DESIGN.md §6/§8, docs/SPEC.md §5).
 *
 * Skills are data, not code: a {@link SkillDef} describes the action to
 * play, the particle burst, the effect applied to nearby page elements
 * and the cooldown. Definitions come from three sources, later ones
 * overriding earlier ones by id: the engine's built-ins, the active
 * pet pack's `skills` array (docs/SPEC.md §2.3), and the host's init
 * config `skills` array (docs/SPEC.md §4). This module owns the
 * definitions, the registry, the cooldown bookkeeping and combo
 * detection; the visual pieces live in sibling modules (particles,
 * effects, bubble).
 */

export { ParticleSystem } from './particles';
export type { ParticleType } from './particles';
export { ElementEffects } from './effects';
export type { ElementEffectType, ElementEffectsOptions, ShatterInfo } from './effects';
export { SpeechBubble } from './bubble';
export type { BubbleMessage } from './bubble';

/** How a skill gets triggered (docs/SPEC.md §5). */
export type SkillTriggerType = 'random' | 'click' | 'api';

/** What sets a skill off, with a relative weight among random skills. */
export interface SkillTrigger {
  type: SkillTriggerType;
  weight: number;
}

/** Temporary reaction applied to page elements a skill hits. */
export interface SkillElementEffect {
  /**
   * Effect kind. `'none'` applies no element effect at all (used by
   * combo presentations like steam, whose whole effect is particles).
   */
  type: 'shake' | 'glow' | 'flip' | 'bounce' | 'scatter' | 'tilt' | 'shatter' | 'none';
  /** How long the effect stays on an element, ms. */
  durationMs: number;
}

/**
 * One combo step declared on a skill definition (docs/SPEC.md §5.1).
 * When this skill is cast and the immediately preceding cast satisfies
 * the step's conditions, the cast is presented by the `result` skill's
 * definition instead of this skill's own.
 */
export interface SkillCombo {
  /**
   * The previous cast's effective id (the combo result it resolved
   * to, or its own id when plain) must be this skill id. When it
   * equals this skill's own id the step is a self-chain and `repeat`
   * applies.
   */
  after?: string;
  /**
   * The previous cast's particle type must be this. Pair steps keyed
   * on particles (e.g. any fire skill followed by any snow skill)
   * require the two casts to be different skills.
   */
  afterParticles?: SkillDef['particles'];
  /** Max gap between the two casts, ms. Defaults to 2500. */
  withinMs?: number;
  /**
   * Self-chains only (`after` === this skill): how many consecutive
   * casts of this skill, each within the window and including this
   * one, complete the combo. Defaults to 2.
   */
  repeat?: number;
  /**
   * Id of the skill whose definition presents the combo (its
   * particles, effects, radius and cooldown all apply). Must name a
   * registered skill; unknown results never fire.
   */
  result: string;
}

/** One skill definition (docs/SPEC.md §5). */
export interface SkillDef {
  /** Skill id, kebab-case, e.g. `sparkle`. */
  id: string;
  /** Display name. */
  name: string;
  /** Action played while casting, e.g. `skill-sparkle`. */
  action: string;
  trigger: SkillTrigger;
  /** Minimum seconds between two casts of this skill. */
  cooldownSec: number;
  /** Effect radius around the pet's anchor, px. */
  radius: number;
  /** Total cast duration, ms (how long the skill state lasts). */
  durationMs: number;
  /** Built-in particle look. */
  particles: 'spark' | 'petal' | 'star' | 'bubble' | 'arc' | 'fire' | 'snow' | 'rainbow';
  elementEffect: SkillElementEffect;
  /**
   * Second element effect alternated with `elementEffect` across hit
   * elements (hit 0, 2, 4… get `elementEffect`, hit 1, 3, 5… get
   * this). Used by combo presentations such as storm-sparkle.
   */
  elementEffectAlt?: SkillElementEffect;
  /** Particle burst size override (defaults to the per-type burst). */
  particleCount?: number;
  /** Particle burst color override, `#rrggbb`. */
  particleColor?: string;
  /**
   * Combo steps this skill can complete (docs/SPEC.md §5.1): a single
   * step or an array, tried in declaration order.
   */
  combo?: SkillCombo | SkillCombo[];
}

/** A definition's combo steps as an array (empty when it declares none). */
export function combosOf(def: SkillDef): readonly SkillCombo[] {
  if (!def.combo) return [];
  return Array.isArray(def.combo) ? def.combo : [def.combo];
}

const SKILL_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PARTICLE_TYPES: ReadonlySet<string> = new Set([
  'spark',
  'petal',
  'star',
  'bubble',
  'arc',
  'fire',
  'snow',
  'rainbow',
]);
const EFFECT_TYPES: ReadonlySet<string> = new Set([
  'shake',
  'glow',
  'flip',
  'bounce',
  'scatter',
  'tilt',
  'shatter',
  'none',
]);
const TRIGGER_TYPES: ReadonlySet<string> = new Set(['random', 'click', 'api']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Parse one element-effect value: the object form of docs/SPEC.md §5
 * or a plain string shorthand. Null when unusable. `'none'` always
 * carries a zero duration.
 */
function parseElementEffect(raw: unknown): SkillElementEffect | null {
  if (typeof raw === 'string' && EFFECT_TYPES.has(raw)) {
    const type = raw as SkillElementEffect['type'];
    return { type, durationMs: type === 'none' ? 0 : 700 };
  }
  if (isRecord(raw) && EFFECT_TYPES.has(String(raw.type))) {
    const type = raw.type as SkillElementEffect['type'];
    return { type, durationMs: type === 'none' ? 0 : positiveNumber(raw.durationMs, 700) };
  }
  return null;
}

const PARTICLE_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/**
 * Parse one combo step (docs/SPEC.md §5.1). Null when the step is
 * unusable — a bad step is dropped, never fatal to its skill.
 * Reference checks (does `after` / `result` name a registered skill?)
 * cannot happen here; they live in {@link SkillRegistry.comboIssues}
 * and in the tracker's resolution.
 */
function parseComboStep(raw: unknown): SkillCombo | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.result !== 'string' || !SKILL_ID_PATTERN.test(raw.result)) return null;
  let after: string | undefined;
  if (raw.after !== undefined) {
    if (typeof raw.after !== 'string' || !SKILL_ID_PATTERN.test(raw.after)) return null;
    after = raw.after;
  }
  let afterParticles: SkillDef['particles'] | undefined;
  if (raw.afterParticles !== undefined) {
    if (typeof raw.afterParticles !== 'string' || !PARTICLE_TYPES.has(raw.afterParticles)) {
      return null;
    }
    afterParticles = raw.afterParticles as SkillDef['particles'];
  }
  if (after === undefined && afterParticles === undefined) return null;
  const step: SkillCombo = { result: raw.result };
  if (after !== undefined) step.after = after;
  if (afterParticles !== undefined) step.afterParticles = afterParticles;
  if (raw.withinMs !== undefined) step.withinMs = positiveNumber(raw.withinMs, 2500);
  if (raw.repeat !== undefined) {
    if (typeof raw.repeat !== 'number' || !Number.isInteger(raw.repeat) || raw.repeat < 2) {
      return null;
    }
    step.repeat = raw.repeat;
  }
  return step;
}

/**
 * Validate and normalize a raw skill definition (from a pet pack's
 * `skills` array). Returns null when the entry is unusable — a bad
 * skill definition must never break the pet (docs/SPEC.md §4 spirit).
 * Missing optional fields fall back to sane defaults; `elementEffect`
 * and `trigger` accept both the object form of docs/SPEC.md §5 and a
 * plain string shorthand.
 */
export function parseSkillDef(raw: unknown): SkillDef | null {
  if (!isRecord(raw)) return null;
  const id = raw.id;
  if (typeof id !== 'string' || !SKILL_ID_PATTERN.test(id)) return null;

  let trigger: SkillTrigger = { type: 'random', weight: 1 };
  if (typeof raw.trigger === 'string' && TRIGGER_TYPES.has(raw.trigger)) {
    trigger = { type: raw.trigger as SkillTriggerType, weight: 1 };
  } else if (isRecord(raw.trigger) && TRIGGER_TYPES.has(String(raw.trigger.type))) {
    trigger = {
      type: raw.trigger.type as SkillTriggerType,
      weight: positiveNumber(raw.trigger.weight, 1),
    };
  }

  const elementEffect = parseElementEffect(raw.elementEffect) ?? { type: 'glow', durationMs: 700 };
  const elementEffectAlt = raw.elementEffectAlt !== undefined
    ? (parseElementEffect(raw.elementEffectAlt) ?? undefined)
    : undefined;
  const particleCount =
    typeof raw.particleCount === 'number' &&
    Number.isFinite(raw.particleCount) &&
    raw.particleCount > 0
      ? Math.floor(raw.particleCount)
      : undefined;
  const particleColor =
    typeof raw.particleColor === 'string' && PARTICLE_COLOR_PATTERN.test(raw.particleColor)
      ? raw.particleColor
      : undefined;

  // Combo steps: a single step or an array; invalid steps are dropped,
  // never fatal to the skill itself (docs/SPEC.md §5.1).
  let combo: SkillCombo | SkillCombo[] | undefined;
  if (raw.combo !== undefined) {
    const rawSteps = Array.isArray(raw.combo) ? raw.combo : [raw.combo];
    const steps = rawSteps
      .map(parseComboStep)
      .filter((step): step is SkillCombo => step !== null);
    if (steps.length === 1) combo = steps[0];
    else if (steps.length > 1) combo = steps;
  }

  return {
    id,
    name: typeof raw.name === 'string' && raw.name.length > 0 ? raw.name : id,
    action:
      typeof raw.action === 'string' && raw.action.length > 0 ? raw.action : `skill-${id}`,
    trigger,
    cooldownSec: positiveNumber(raw.cooldownSec, 10),
    radius: positiveNumber(raw.radius, 160),
    durationMs: positiveNumber(raw.durationMs, 900),
    particles:
      typeof raw.particles === 'string' && PARTICLE_TYPES.has(raw.particles)
        ? (raw.particles as SkillDef['particles'])
        : 'star',
    elementEffect,
    ...(elementEffectAlt ? { elementEffectAlt } : {}),
    ...(particleCount !== undefined ? { particleCount } : {}),
    ...(particleColor !== undefined ? { particleColor } : {}),
    ...(combo !== undefined ? { combo } : {}),
  };
}

/**
 * The engine's built-in skills, available to every pet. A pet pack may
 * override any of them by redefining the same id in its `skills` array.
 */
export const BUILTIN_SKILLS: readonly SkillDef[] = [
  {
    id: 'sparkle',
    name: '星光闪烁',
    action: 'skill-sparkle',
    trigger: { type: 'random', weight: 1 },
    cooldownSec: 20,
    radius: 180,
    durationMs: 900,
    particles: 'star',
    elementEffect: { type: 'glow', durationMs: 800 },
    combo: [
      { after: 'thunder', result: 'storm-sparkle' },
      { after: 'sparkle', repeat: 3, result: 'frenzy' },
    ],
  },
  {
    id: 'thunder',
    name: '十万伏特',
    action: 'skill-thunder',
    trigger: { type: 'random', weight: 1 },
    cooldownSec: 25,
    radius: 200,
    durationMs: 800,
    particles: 'arc',
    elementEffect: { type: 'shake', durationMs: 700 },
    combo: [
      { after: 'sparkle', result: 'storm-sparkle' },
      { after: 'thunder', repeat: 3, result: 'frenzy' },
    ],
  },
  {
    id: 'snowfall',
    name: '飘雪',
    action: 'skill-snowfall',
    trigger: { type: 'random', weight: 0.7 },
    cooldownSec: 30,
    radius: 220,
    durationMs: 1600,
    particles: 'snow',
    elementEffect: { type: 'glow', durationMs: 900 },
    combo: [
      { afterParticles: 'fire', result: 'steam' },
      { after: 'snowfall', repeat: 3, result: 'frenzy' },
    ],
  },
  {
    id: 'rainbow',
    name: '彩虹轨迹',
    action: 'skill-rainbow',
    trigger: { type: 'random', weight: 0.7 },
    cooldownSec: 35,
    radius: 160,
    durationMs: 3000,
    particles: 'rainbow',
    elementEffect: { type: 'bounce', durationMs: 800 },
    combo: { after: 'rainbow', repeat: 3, result: 'frenzy' },
  },
  {
    id: 'ember',
    name: '火焰升腾',
    action: 'skill-ember',
    trigger: { type: 'random', weight: 0.6 },
    cooldownSec: 28,
    radius: 170,
    durationMs: 1100,
    particles: 'fire',
    elementEffect: { type: 'tilt', durationMs: 900 },
    combo: [
      { afterParticles: 'snow', result: 'steam' },
      { after: 'ember', repeat: 3, result: 'frenzy' },
    ],
  },
  {
    id: 'blossom',
    name: '花瓣吹字',
    action: 'skill-blossom',
    trigger: { type: 'random', weight: 0.6 },
    cooldownSec: 30,
    radius: 200,
    durationMs: 1200,
    particles: 'petal',
    elementEffect: { type: 'scatter', durationMs: 1100 },
    combo: { after: 'blossom', repeat: 3, result: 'frenzy' },
  },
  {
    id: 'splash',
    name: '泡泡翻翻',
    action: 'skill-splash',
    trigger: { type: 'random', weight: 0.6 },
    cooldownSec: 24,
    radius: 180,
    durationMs: 1000,
    particles: 'bubble',
    elementEffect: { type: 'flip', durationMs: 800 },
    combo: { after: 'splash', repeat: 3, result: 'frenzy' },
  },
  {
    id: 'jolt',
    name: '电击碎裂',
    action: 'skill-jolt',
    trigger: { type: 'random', weight: 0.6 },
    cooldownSec: 32,
    radius: 190,
    durationMs: 900,
    particles: 'spark',
    elementEffect: { type: 'shatter', durationMs: 900 },
    combo: { after: 'jolt', repeat: 3, result: 'frenzy' },
  },
  // Combo results (docs/SPEC.md §5.1): never cast on their own behalf
  // (trigger 'api' keeps them out of autonomous casting); a completed
  // combo is presented by the result's definition — its particles,
  // element effects and radius — and pays the result's cooldown.
  {
    id: 'storm-sparkle',
    name: '星光风暴',
    action: 'skill-thunder',
    trigger: { type: 'api', weight: 1 },
    cooldownSec: 30,
    radius: 300,
    durationMs: 900,
    particles: 'arc',
    elementEffect: { type: 'shake', durationMs: 800 },
    elementEffectAlt: { type: 'glow', durationMs: 800 },
  },
  {
    id: 'steam',
    name: '蒸汽升腾',
    action: 'react',
    trigger: { type: 'api', weight: 1 },
    cooldownSec: 30,
    radius: 200,
    durationMs: 1000,
    particles: 'bubble',
    particleCount: 26,
    particleColor: '#d7dde3',
    elementEffect: { type: 'none', durationMs: 0 },
  },
  {
    id: 'frenzy',
    name: '狂热三连',
    action: 'react',
    trigger: { type: 'api', weight: 1 },
    cooldownSec: 45,
    radius: 200,
    durationMs: 1200,
    particles: 'rainbow',
    elementEffect: { type: 'bounce', durationMs: 800 },
  },
];

/** A set of skill definitions keyed by id; later registrations win. */
export class SkillRegistry {
  private readonly defs = new Map<string, SkillDef>();

  register(def: SkillDef): void {
    this.defs.set(def.id, def);
  }

  /** Register a raw definition; returns false when it was invalid. */
  registerRaw(raw: unknown): boolean {
    const def = parseSkillDef(raw);
    if (!def) return false;
    this.register(def);
    return true;
  }

  get(id: string): SkillDef | null {
    return this.defs.get(id) ?? null;
  }

  has(id: string): boolean {
    return this.defs.has(id);
  }

  all(): SkillDef[] {
    return [...this.defs.values()];
  }

  /** Skills the decision maker may cast on its own (trigger: random). */
  randomCastable(): SkillDef[] {
    return this.all().filter((def) => def.trigger.type === 'random');
  }

  /**
   * Reference problems in declared combo steps (docs/SPEC.md §5.1): a
   * step whose `result` — or whose `after`, when it names another
   * skill — is not registered can never fire. Reported (never thrown)
   * so the session can warn once at startup; resolution itself also
   * skips such steps silently.
   */
  comboIssues(): string[] {
    const issues: string[] = [];
    for (const def of this.defs.values()) {
      for (const step of combosOf(def)) {
        if (!this.defs.has(step.result)) {
          issues.push(
            `skill "${def.id}": combo result "${step.result}" is not a registered skill; the step will never fire`,
          );
        }
        if (step.after !== undefined && step.after !== def.id && !this.defs.has(step.after)) {
          issues.push(
            `skill "${def.id}": combo step follows unknown skill "${step.after}"; the step will never fire`,
          );
        }
      }
    }
    return issues;
  }
}

export interface SkillEngineOptions {
  /** Clock in milliseconds; injectable for tests. Defaults to Date.now. */
  now?: () => number;
}

/**
 * Cooldown bookkeeping over a {@link SkillRegistry}. Casting is a
 * two-step affair for the runtime glue — {@link SkillEngine.canCast}
 * first, {@link SkillEngine.markCast} once the cast is actually
 * happening — so a cast the behavior core refuses (pet dragged or
 * airborne) never burns the cooldown.
 */
export class SkillEngine {
  private readonly registry: SkillRegistry;
  private readonly now: () => number;
  private readonly lastCastAt = new Map<string, number>();

  constructor(registry: SkillRegistry, options: SkillEngineOptions = {}) {
    this.registry = registry;
    this.now = options.now ?? (() => Date.now());
  }

  /** The definition for `id`, when it exists and its cooldown elapsed. */
  canCast(id: string): SkillDef | null {
    const def = this.registry.get(id);
    if (!def) return null;
    return this.cooldownLeftMs(id) <= 0 ? def : null;
  }

  /** Milliseconds until `id` can be cast again (0 when ready/unknown). */
  cooldownLeftMs(id: string): number {
    const def = this.registry.get(id);
    const last = this.lastCastAt.get(id);
    if (!def || last === undefined) return 0;
    return Math.max(0, last + def.cooldownSec * 1000 - this.now());
  }

  /** Record that `id` was cast just now, starting its cooldown. */
  markCast(id: string): void {
    if (this.registry.has(id)) this.lastCastAt.set(id, this.now());
  }

  /** Convenience: check and record in one step. Null when refused. */
  cast(id: string): SkillDef | null {
    const def = this.canCast(id);
    if (!def) return null;
    this.markCast(id);
    return def;
  }

  /** Forget all cooldowns (used on destroy). */
  reset(): void {
    this.lastCastAt.clear();
  }
}

/** Default max gap between two casts for them to chain into a combo, ms. */
export const COMBO_WINDOW_MS = 2500;

/**
 * Combo detection over the stream of successful casts, driven
 * entirely by the `combo` steps declared on skill definitions
 * (docs/SPEC.md §5.1) — there is no hard-coded combo table. Feed every
 * successful cast through {@link ComboTracker.noteCast}; it returns
 * the combo result id that presents the cast INSTEAD of the plain
 * skill, or null for a plain cast.
 *
 * A step matches when the previous cast — identified by its EFFECTIVE
 * id (the combo result it resolved to, or its own id when plain) and
 * its particle type — satisfies the step's `after` / `afterParticles`
 * conditions within the step's window. Result skills may declare
 * their own steps (keyed on their own id as the previous effective
 * id), so chains of three or more casts resolve step by step. The
 * built-in declarations reproduce the classic three:
 *
 * - sparkle + thunder (either order) → 'storm-sparkle'
 * - a fire-particle skill + a snow-particle skill → 'steam'
 * - the same skill three times in a row → 'frenzy'
 *
 * Callers that must be able to veto a combo (the runtime does when
 * the result skill is on cooldown) use {@link ComboTracker.peekCast}
 * + {@link ComboTracker.commitCast} instead.
 */
export class ComboTracker {
  private readonly registry: SkillRegistry;
  private readonly now: () => number;
  /** Id of the last cast skill, before combo resolution. */
  private lastId: string | null = null;
  /** Id the last cast resolved to (its combo result, or its own id). */
  private lastEffectiveId: string | null = null;
  private lastParticles: SkillDef['particles'] | null = null;
  private lastAt = 0;
  /** Consecutive casts of the same skill, each within the window. */
  private sameStreak = 0;

  constructor(registry: SkillRegistry, now: () => number = () => Date.now()) {
    this.registry = registry;
    this.now = now;
  }

  /**
   * The combo result a cast of `id` would complete right now, or null
   * for a plain cast. Pure: records nothing. (Matching looks at the
   * PREVIOUS cast's id and particles; the new cast's own particles
   * only enter the record at commit time.)
   */
  peekCast(id: string): string | null {
    const def = this.registry.get(id);
    if (!def || this.lastEffectiveId === null) return null;
    const gap = this.now() - this.lastAt;
    const streakIfCast =
      this.lastId === id && gap <= COMBO_WINDOW_MS ? this.sameStreak + 1 : 1;
    for (const step of combosOf(def)) {
      if (gap > (step.withinMs ?? COMBO_WINDOW_MS)) continue;
      if (step.after !== undefined) {
        if (step.after === id) {
          // Self-chain: needs `repeat` consecutive casts of this skill.
          if (streakIfCast < (step.repeat ?? 2)) continue;
        } else if (this.lastEffectiveId !== step.after) {
          continue;
        }
      }
      if (step.afterParticles !== undefined) {
        if (this.lastParticles !== step.afterParticles) continue;
        // Particle pairs chain two different skills, never a skill
        // with itself (self-chains go through `after` + `repeat`).
        if (this.lastId === id) continue;
      }
      if (step.result === id) continue;
      if (!this.registry.has(step.result)) continue;
      return step.result;
    }
    return null;
  }

  /**
   * Record a cast that actually happened. `effectiveId` is what the
   * cast resolved to — its combo result, or its own id for a plain
   * cast — and becomes the anchor the next cast's steps match
   * against. A fired self-chain restarts its streak.
   */
  commitCast(id: string, particles: SkillDef['particles'], effectiveId: string): void {
    const at = this.now();
    const chained = this.lastId !== null && at - this.lastAt <= COMBO_WINDOW_MS;
    this.sameStreak = chained && this.lastId === id ? this.sameStreak + 1 : 1;
    if (effectiveId !== id && this.lastId === id) this.sameStreak = 0;
    this.lastId = id;
    this.lastEffectiveId = effectiveId;
    this.lastParticles = particles;
    this.lastAt = at;
  }

  /** Peek + commit in one step: the combo result, or null when plain. */
  noteCast(id: string, particles: SkillDef['particles']): string | null {
    const result = this.peekCast(id);
    this.commitCast(id, particles, result ?? id);
    return result;
  }

  /** Forget all combo history (used on destroy). */
  reset(): void {
    this.lastId = null;
    this.lastEffectiveId = null;
    this.lastParticles = null;
    this.sameStreak = 0;
  }
}

/**
 * Cast `id` end to end: cooldown gate, the cast itself, combo
 * resolution and the combo cooldown rule (docs/SPEC.md §5.1):
 *
 * - a plain cast charges its own skill's cooldown;
 * - when the cast completes a combo, the RESULT skill's cooldown is
 *   charged INSTEAD of the triggering skill's — a single cast never
 *   pays two cooldowns, so a whole sequence costs exactly the first
 *   skill's cooldown (paid when it was cast) plus the result's;
 * - when the result skill is itself on cooldown, the combo does not
 *   fire and the cast stays plain.
 *
 * `perform` runs the actual cast (the pet's skill state). When it
 * refuses, nothing is charged and no combo state advances — a refused
 * cast never burns a cooldown.
 */
export function performCastWithCombo(
  engine: SkillEngine,
  tracker: ComboTracker,
  id: string,
  perform: (def: SkillDef) => boolean,
): { def: SkillDef; combo: string | null } | null {
  const def = engine.canCast(id);
  if (!def) return null;
  if (!perform(def)) return null;
  const combo = tracker.peekCast(def.id);
  const fired = combo !== null && engine.canCast(combo) !== null ? combo : null;
  engine.markCast(fired ?? def.id);
  tracker.commitCast(def.id, def.particles, fired ?? def.id);
  return { def, combo: fired };
}
