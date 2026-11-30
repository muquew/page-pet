/**
 * Asset-pack loading and validation (docs/DESIGN.md §5, docs/SPEC.md §2).
 *
 * A pet pack is a folder with a `pet.json` manifest plus one sprite strip
 * per action. This module parses/validates the manifest and loads the
 * sprite images; it knows nothing about rendering or behavior.
 */

/** One action entry of a pet manifest (docs/SPEC.md §2.4). */
export interface ActionDef {
  /** Sprite strip path, relative to the pack root. */
  sprite: string;
  /** Number of frames in the strip. */
  frames: number;
  /** Playback rate, frames per second. */
  fps: number;
  /** Whether the animation loops. */
  loop: boolean;
  /** Whether a higher-priority state may interrupt this action. */
  interruptible: boolean;
}

/** A validated pet manifest (docs/SPEC.md §2.3). */
export interface PetManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description?: string;
  frameWidth: number;
  frameHeight: number;
  /** Anchor point as a ratio inside one frame; (0.5, 1) = bottom center. */
  anchor: { x: number; y: number };
  defaultScale?: number;
  actions: Record<string, ActionDef>;
  skills?: unknown[];
}

/** A fully loaded pet pack: manifest plus one image per action. */
export interface PetPack {
  manifest: PetManifest;
  sprites: Map<string, HTMLImageElement>;
  /** Base URL the pack was loaded from (no trailing slash). */
  baseUrl: string;
}

/** Thrown when a manifest is missing fields or holds invalid values. */
export class ManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManifestError';
  }
}

/** Thrown when a pack cannot be fetched or a sprite fails to load. */
export class PetPackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PetPackError';
  }
}

/** Actions every pack must provide (docs/SPEC.md §2.5). */
export const REQUIRED_ACTIONS = ['idle', 'walk', 'fall'] as const;

/** Pet id rule (docs/SPEC.md §2.2): kebab-case, lowercase alphanumerics. */
const PET_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(obj: Record<string, unknown>, field: string): string {
  const value = obj[field];
  if (typeof value !== 'string' || value.length === 0) {
    throw new ManifestError(`pet.json: "${field}" must be a non-empty string`);
  }
  return value;
}

function requirePositiveInt(obj: Record<string, unknown>, field: string, where: string): number {
  const value = obj[field];
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new ManifestError(`pet.json: "${field}" (${where}) must be a positive integer`);
  }
  return value;
}

function parseAction(name: string, raw: unknown): ActionDef {
  if (!isRecord(raw)) {
    throw new ManifestError(`pet.json: action "${name}" must be an object`);
  }
  const sprite = raw.sprite;
  if (typeof sprite !== 'string' || sprite.length === 0) {
    throw new ManifestError(`pet.json: action "${name}" needs a non-empty "sprite" path`);
  }
  const frames = requirePositiveInt(raw, 'frames', `action "${name}"`);
  const fps = raw.fps;
  if (typeof fps !== 'number' || !(fps > 0)) {
    throw new ManifestError(`pet.json: action "${name}" needs a positive "fps"`);
  }
  const loop = raw.loop === undefined ? true : raw.loop;
  if (typeof loop !== 'boolean') {
    throw new ManifestError(`pet.json: action "${name}" field "loop" must be a boolean`);
  }
  const interruptible = raw.interruptible === undefined ? true : raw.interruptible;
  if (typeof interruptible !== 'boolean') {
    throw new ManifestError(`pet.json: action "${name}" field "interruptible" must be a boolean`);
  }
  return { sprite, frames, fps, loop, interruptible };
}

/**
 * Validate raw parsed JSON as a pet manifest. Throws {@link ManifestError}
 * with a message naming the offending field on any problem.
 */
export function parseManifest(data: unknown): PetManifest {
  if (!isRecord(data)) {
    throw new ManifestError('pet.json: manifest must be a JSON object');
  }
  const id = requireString(data, 'id');
  if (!PET_ID_PATTERN.test(id)) {
    throw new ManifestError(
      `pet.json: "id" must be kebab-case lowercase (got "${id}", see docs/SPEC.md §2.2)`,
    );
  }
  const name = requireString(data, 'name');
  const version = requireString(data, 'version');
  const author = requireString(data, 'author');
  const frameWidth = requirePositiveInt(data, 'frameWidth', 'manifest');
  const frameHeight = requirePositiveInt(data, 'frameHeight', 'manifest');

  const anchorRaw = data.anchor;
  if (!isRecord(anchorRaw)) {
    throw new ManifestError('pet.json: "anchor" must be an object like { "x": 0.5, "y": 1 }');
  }
  const { x: anchorX, y: anchorY } = anchorRaw;
  if (
    typeof anchorX !== 'number' ||
    typeof anchorY !== 'number' ||
    anchorX < 0 ||
    anchorX > 1 ||
    anchorY < 0 ||
    anchorY > 1
  ) {
    throw new ManifestError('pet.json: "anchor" x/y must be numbers between 0 and 1');
  }

  const actionsRaw = data.actions;
  if (!isRecord(actionsRaw) || Object.keys(actionsRaw).length === 0) {
    throw new ManifestError('pet.json: "actions" must be a non-empty object');
  }
  const actions: Record<string, ActionDef> = {};
  for (const [actionName, rawDef] of Object.entries(actionsRaw)) {
    actions[actionName] = parseAction(actionName, rawDef);
  }
  for (const required of REQUIRED_ACTIONS) {
    if (!(required in actions)) {
      throw new ManifestError(
        `pet.json: missing required action "${required}" (required: ${REQUIRED_ACTIONS.join(', ')})`,
      );
    }
  }

  const manifest: PetManifest = {
    id,
    name,
    version,
    author,
    frameWidth,
    frameHeight,
    anchor: { x: anchorX, y: anchorY },
    actions,
  };
  if (typeof data.description === 'string') manifest.description = data.description;
  if (typeof data.defaultScale === 'number' && data.defaultScale > 0) {
    manifest.defaultScale = data.defaultScale;
  }
  if (Array.isArray(data.skills)) manifest.skills = data.skills;
  return manifest;
}

/**
 * Resolve which action to actually play: the desired one when the pack has
 * it, otherwise `idle` (the fallback rule of docs/SPEC.md §2.5).
 */
export function resolveActionName(manifest: PetManifest, desired: string): string {
  return desired in manifest.actions ? desired : 'idle';
}

/** Dependencies of {@link loadPetPack}; injectable for tests. */
export interface LoadPetPackDeps {
  fetchFn?: typeof fetch;
  createImage?: () => HTMLImageElement;
}

function loadImage(src: string, createImage: () => HTMLImageElement): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = createImage();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new PetPackError(`failed to load sprite image: ${src}`));
    img.src = src;
  });
}

/**
 * Fetch `pet.json` from `baseUrl`, validate it, then load every action's
 * sprite image. Rejects with {@link ManifestError} for an invalid manifest
 * and {@link PetPackError} for network/image failures.
 */
export async function loadPetPack(
  baseUrl: string,
  deps: LoadPetPackDeps = {},
): Promise<PetPack> {
  const base = baseUrl.replace(/\/+$/, '');
  const fetchFn = deps.fetchFn ?? fetch;
  const createImage = deps.createImage ?? (() => new Image());

  let response: Response;
  try {
    response = await fetchFn(`${base}/pet.json`);
  } catch {
    throw new PetPackError(`failed to fetch pet manifest: ${base}/pet.json`);
  }
  if (!response.ok) {
    throw new PetPackError(`failed to fetch pet manifest: ${base}/pet.json (${response.status})`);
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new ManifestError(`pet.json at ${base} is not valid JSON`);
  }
  const manifest = parseManifest(data);

  const sprites = new Map<string, HTMLImageElement>();
  await Promise.all(
    Object.entries(manifest.actions).map(async ([actionName, def]) => {
      const img = await loadImage(`${base}/${def.sprite}`, createImage);
      sprites.set(actionName, img);
    }),
  );
  return { manifest, sprites, baseUrl: base };
}
