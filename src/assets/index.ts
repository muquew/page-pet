/**
 * Asset-pack loading and validation (docs/DESIGN.md §5, docs/SPEC.md §2).
 *
 * A pet pack is a folder with a `pet.json` manifest plus one sprite strip
 * per action. This module parses/validates the manifest and loads the
 * sprite images; it knows nothing about rendering or behavior.
 */

/**
 * Which renderer draws a pack (docs/SPEC.md §2.3): `sprite` (WebP
 * strips, the default), `vector` (SVG strips), `puppet` (layered
 * images composed procedurally), `live2d` (an external Cubism model
 * driven through the runtime seam in render/live2d).
 */
export type PetRendererKind = 'sprite' | 'vector' | 'puppet' | 'live2d';

/** The renderer kinds a manifest may declare. */
export const PET_RENDERER_KINDS: readonly PetRendererKind[] = [
  'sprite',
  'vector',
  'puppet',
  'live2d',
];

/**
 * Layer names of a puppet pack (docs/SPEC.md §2.7). Layers are
 * full-frame transparent images; the puppet renderer composes them
 * with procedural motion around per-layer pivots.
 */
export type PuppetLayerName =
  | 'body'
  | 'head'
  | 'earL'
  | 'earR'
  | 'tail'
  | 'eyeOpen'
  | 'eyeClosed'
  | 'legL'
  | 'legR';

/** Every layer a puppet pack must provide, in draw order (back→front). */
export const PUPPET_LAYERS: readonly PuppetLayerName[] = [
  'tail',
  'legL',
  'legR',
  'body',
  'head',
  'earL',
  'earR',
  'eyeOpen',
  'eyeClosed',
];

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
  /** Which renderer draws this pack; defaults to `'sprite'`. */
  renderer: PetRendererKind;
  frameWidth: number;
  frameHeight: number;
  /** Anchor point as a ratio inside one frame; (0.5, 1) = bottom center. */
  anchor: { x: number; y: number };
  defaultScale?: number;
  /**
   * Action → sprite strip. Required (with the §2.5 required actions)
   * for sprite/vector packs; optional for puppet/live2d packs, whose
   * motion does not come from strips — empty when not declared.
   */
  actions: Record<string, ActionDef>;
  /** Puppet packs only: layer name → image path (docs/SPEC.md §2.7). */
  layers?: Record<PuppetLayerName, string>;
  /**
   * Puppet packs only: per-layer pivot points in frame pixels — the
   * point a layer rotates/scales around (a tail's base, a leg's hip).
   * Layers without a pivot use the frame center.
   */
  pivots?: Partial<Record<PuppetLayerName, { x: number; y: number }>>;
  /** Live2D packs only: path or URL of the model3.json (docs/SPEC.md §2.8). */
  model?: string;
  skills?: unknown[];
}

/** A fully loaded pet pack: manifest plus one image per action. */
export interface PetPack {
  manifest: PetManifest;
  /** Action → strip image (sprite/vector packs; empty otherwise). */
  sprites: Map<string, HTMLImageElement>;
  /** Puppet packs only: layer name → layer image. */
  layers?: Map<string, HTMLImageElement>;
  /**
   * Live2D packs only: the prepared model handle, attached by
   * `prepareLive2dPet` (render/live2d) after the pack loads. Typed as
   * `unknown` here so the assets module stays free of render imports;
   * the live2d renderer casts it back.
   */
  live2d?: unknown;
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

  // Renderer kind (docs/SPEC.md §2.3): absent means sprite strips.
  let renderer: PetRendererKind = 'sprite';
  if (data.renderer !== undefined) {
    if (
      typeof data.renderer !== 'string' ||
      !(PET_RENDERER_KINDS as readonly string[]).includes(data.renderer)
    ) {
      throw new ManifestError(
        `pet.json: "renderer" must be one of ${PET_RENDERER_KINDS.join(', ')} (got ${JSON.stringify(data.renderer)})`,
      );
    }
    renderer = data.renderer as PetRendererKind;
  }

  // Actions: required (with the §2.5 required set) for the strip-based
  // renderers; optional for puppet/live2d packs — when present they are
  // still validated, when absent the manifest carries an empty map.
  const actions: Record<string, ActionDef> = {};
  if (data.actions !== undefined) {
    if (!isRecord(data.actions) || Object.keys(data.actions).length === 0) {
      throw new ManifestError('pet.json: "actions" must be a non-empty object');
    }
    for (const [actionName, rawDef] of Object.entries(data.actions)) {
      actions[actionName] = parseAction(actionName, rawDef);
    }
  }
  if (renderer === 'sprite' || renderer === 'vector') {
    if (data.actions === undefined) {
      throw new ManifestError('pet.json: "actions" must be a non-empty object');
    }
    for (const required of REQUIRED_ACTIONS) {
      if (!(required in actions)) {
        throw new ManifestError(
          `pet.json: missing required action "${required}" (required: ${REQUIRED_ACTIONS.join(', ')})`,
        );
      }
    }
  }

  const manifest: PetManifest = {
    id,
    name,
    version,
    author,
    renderer,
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

  if (renderer === 'puppet') {
    manifest.layers = parseLayers(data.layers);
    manifest.pivots = parsePivots(data.pivots, frameWidth, frameHeight);
  }
  if (renderer === 'live2d') {
    const model = data.model;
    if (typeof model !== 'string' || model.length === 0) {
      throw new ManifestError('pet.json: a live2d pack needs a non-empty "model" (model3.json)');
    }
    manifest.model = model;
  }
  return manifest;
}

/** Validate a puppet pack's `layers` map (docs/SPEC.md §2.7). */
function parseLayers(raw: unknown): Record<PuppetLayerName, string> {
  if (!isRecord(raw)) {
    throw new ManifestError('pet.json: a puppet pack needs a "layers" object');
  }
  const layers = {} as Record<PuppetLayerName, string>;
  for (const name of PUPPET_LAYERS) {
    const path = raw[name];
    if (typeof path !== 'string' || path.length === 0) {
      throw new ManifestError(`pet.json: puppet layer "${name}" needs a non-empty image path`);
    }
    layers[name] = path;
  }
  return layers;
}

/** Validate a puppet pack's optional `pivots` map (frame pixels). */
function parsePivots(
  raw: unknown,
  frameWidth: number,
  frameHeight: number,
): Partial<Record<PuppetLayerName, { x: number; y: number }>> | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    throw new ManifestError('pet.json: "pivots" must be an object of { x, y } points');
  }
  const pivots: Partial<Record<PuppetLayerName, { x: number; y: number }>> = {};
  for (const name of PUPPET_LAYERS) {
    const point = raw[name];
    if (point === undefined) continue;
    if (
      !isRecord(point) ||
      typeof point.x !== 'number' ||
      typeof point.y !== 'number' ||
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      point.x < 0 ||
      point.x > frameWidth ||
      point.y < 0 ||
      point.y > frameHeight
    ) {
      throw new ManifestError(
        `pet.json: pivot "${name}" must be { x, y } inside the frame (${frameWidth}x${frameHeight})`,
      );
    }
    pivots[name] = { x: point.x, y: point.y };
  }
  return pivots;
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

  // Live2D packs ship no images at all: the model is prepared later
  // through the render seam (see render/live2d `prepareLive2dPet`).
  if (manifest.renderer === 'live2d') {
    return { manifest, sprites: new Map(), baseUrl: base };
  }

  // Puppet packs load their layer images instead of action strips.
  if (manifest.renderer === 'puppet' && manifest.layers) {
    const layers = new Map<string, HTMLImageElement>();
    await Promise.all(
      Object.entries(manifest.layers).map(async ([layerName, path]) => {
        const img = await loadImage(`${base}/${path}`, createImage);
        layers.set(layerName, img);
      }),
    );
    return { manifest, sprites: new Map(), layers, baseUrl: base };
  }

  const sprites = new Map<string, HTMLImageElement>();
  await Promise.all(
    Object.entries(manifest.actions).map(async ([actionName, def]) => {
      const img = await loadImage(`${base}/${def.sprite}`, createImage);
      sprites.set(actionName, img);
    }),
  );
  return { manifest, sprites, baseUrl: base };
}
