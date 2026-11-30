/**
 * Skill system (docs/DESIGN.md §6/§8, docs/SPEC.md §5).
 *
 * Skills are data, not code: a {@link SkillDef} describes the action to
 * play, the particle burst, the effect applied to nearby page elements
 * and the cooldown. Definitions come from the engine's built-ins plus
 * the active pet pack's `skills` array (docs/SPEC.md §2.3). This module
 * owns the definitions, the registry and the cooldown bookkeeping; the
 * visual pieces live in sibling modules (particles, effects, bubble).
 */

export { ParticleSystem } from './particles';
export type { ParticleType } from './particles';
export { ElementEffects } from './effects';
export type { ElementEffectType } from './effects';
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
  type: 'shake' | 'glow' | 'flip' | 'bounce';
  /** How long the effect stays on an element, ms. */
  durationMs: number;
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
  particles: 'spark' | 'petal' | 'star' | 'bubble';
  elementEffect: SkillElementEffect;
}

const SKILL_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PARTICLE_TYPES: ReadonlySet<string> = new Set(['spark', 'petal', 'star', 'bubble']);
const EFFECT_TYPES: ReadonlySet<string> = new Set(['shake', 'glow', 'flip', 'bounce']);
const TRIGGER_TYPES: ReadonlySet<string> = new Set(['random', 'click', 'api']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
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

  let elementEffect: SkillElementEffect = { type: 'glow', durationMs: 700 };
  if (typeof raw.elementEffect === 'string' && EFFECT_TYPES.has(raw.elementEffect)) {
    elementEffect = { type: raw.elementEffect as SkillElementEffect['type'], durationMs: 700 };
  } else if (isRecord(raw.elementEffect) && EFFECT_TYPES.has(String(raw.elementEffect.type))) {
    elementEffect = {
      type: raw.elementEffect.type as SkillElementEffect['type'],
      durationMs: positiveNumber(raw.elementEffect.durationMs, 700),
    };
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
