/**
 * Live2D adapter (docs/SPEC.md §2.8): a loader + lifecycle shell
 * around an injected runtime factory — the dependency seam for the
 * Cubism runtime, which is deliberately NOT bundled (bundle budget,
 * and its license is the host's to accept).
 *
 * How it fits together:
 * 1. `prepareLive2dPet` loads the Cubism Core script from
 *    `live2dCoreUrl` (host config; default: Live2D's official CDN),
 *    then asks the runtime factory for a model handle. The factory
 *    comes from `deps.factory` in tests, or from the host page's
 *    `window.PagePetLive2dRuntime` in production — a host that wants
 *    Live2D registers a factory built on its own runtime (e.g.
 *    pixi-live2d-display) there.
 * 2. Any failure — core script unreachable, no factory registered,
 *    factory declines the model — rejects, and the caller skips just
 *    that pet with a console warning. Other pets are unaffected.
 * 3. {@link Live2dPetRenderer} then drives the handle through the
 *    {@link PetRenderer} interface: motion groups on action changes,
 *    procedural blinking via the standard eye parameters when the
 *    handle exposes them, and a per-frame render delegation.
 *
 * Honest scope: without a host-registered runtime factory this tier
 * cannot draw — the shell wires parameters and lifecycle, the actual
 * WebGL model rendering belongs to the injected runtime.
 */

import { PetPackError } from '../assets/index';
import type { PetPack } from '../assets/index';
import type { PetDrawParams, PetRenderer } from './types';

/** Default Cubism Core script (Live2D's official CDN). */
export const DEFAULT_LIVE2D_CORE_URL =
  'https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js';

/** Where the model sits on screen this frame, for the runtime's render. */
export interface Live2dRenderTransform {
  x: number;
  y: number;
  scale: number;
  flip: boolean;
  rotation: number;
}

/**
 * A prepared Live2D model, as the shell needs it. Every member is
 * optional: the shell uses what the runtime exposes and skips the
 * rest, so partial adapters still work.
 */
export interface Live2dModelHandle {
  /** Start a motion group (e.g. 'Idle', 'Tap'). */
  startMotion?(group: string): void;
  /** Set a model parameter (Cubism ids, e.g. 'ParamEyeLOpen'). */
  setParameterValueById?(id: string, value: number): void;
  /** Advance the model's own simulation. */
  update?(dtMs: number): void;
  /** Draw the model for this frame at the given transform. */
  render?(ctx: CanvasRenderingContext2D, transform: Live2dRenderTransform): void;
  /** Release the model and its textures. */
  dispose?(): void;
}

/** Creates a model handle from the loaded Cubism Core + a model URL. */
export type Live2dRuntimeFactory = (
  core: unknown,
  modelUrl: string,
) => Promise<Live2dModelHandle | null> | Live2dModelHandle | null;

/** The window globals the seam reads. */
export interface Live2dWindow {
  Live2DCubismCore?: unknown;
  PagePetLive2dRuntime?: Live2dRuntimeFactory;
}

/** Injectable seams for tests. */
export interface Live2dDeps {
  factory?: Live2dRuntimeFactory;
  loadCore?: (url: string) => Promise<unknown>;
  document?: Document;
  window?: Live2dWindow & Window;
}

const coreLoads = new Map<string, Promise<unknown>>();

/**
 * Load the Cubism Core script once per URL and resolve with the
 * `Live2DCubismCore` global. Rejects when the script fails or the
 * global never appears.
 */
export function loadLive2dCore(url: string, deps: Live2dDeps = {}): Promise<unknown> {
  const win = deps.window ?? (window as Live2dWindow & Window);
  if (win.Live2DCubismCore) return Promise.resolve(win.Live2DCubismCore);
  const pending = coreLoads.get(url);
  if (pending) return pending;
  const doc = deps.document ?? document;
  const promise = new Promise<unknown>((resolve, reject) => {
    const script = doc.createElement('script');
    script.src = url;
    script.async = true;
    script.onload = () => {
      if (win.Live2DCubismCore) resolve(win.Live2DCubismCore);
      else reject(new PetPackError(`live2d core loaded from ${url} but Live2DCubismCore is missing`));
    };
    script.onerror = () => {
      coreLoads.delete(url);
      reject(new PetPackError(`failed to load live2d core script: ${url}`));
    };
    doc.head.appendChild(script);
  });
  coreLoads.set(url, promise);
  return promise;
}

/** Options for {@link prepareLive2dPet}. */
export interface PrepareLive2dOptions {
  /** Cubism Core script URL (host config `live2dCoreUrl`). */
  coreUrl?: string;
  deps?: Live2dDeps;
}

/**
 * Prepare a live2d pack's model handle and attach it to the pack.
 * Throws {@link PetPackError} on any failure — the caller treats the
 * pet as not started (other pets unaffected).
 */
export async function prepareLive2dPet(
  pack: PetPack,
  options: PrepareLive2dOptions = {},
): Promise<Live2dModelHandle> {
  const { manifest } = pack;
  if (manifest.renderer !== 'live2d' || !manifest.model) {
    throw new PetPackError(`pet pack "${manifest.id}" is not a live2d pack with a model`);
  }
  const deps = options.deps ?? {};
  const win = deps.window ?? (typeof window !== 'undefined' ? (window as Live2dWindow & Window) : undefined);
  const factory = deps.factory ?? win?.PagePetLive2dRuntime;
  if (!factory) {
    throw new PetPackError(
      'live2d runtime unavailable: no runtime factory registered (window.PagePetLive2dRuntime)',
    );
  }
  const model = manifest.model;
  const modelUrl = /^(?:https?:|data:|\/)/.test(model) ? model : `${pack.baseUrl}/${model}`;
  const core = await (deps.loadCore ?? loadLive2dCore)(
    options.coreUrl ?? DEFAULT_LIVE2D_CORE_URL,
    deps,
  );
  const handle = await factory(core, modelUrl);
  if (!handle) {
    throw new PetPackError(`live2d runtime declined model: ${modelUrl}`);
  }
  pack.live2d = handle;
  return handle;
}

/** Controller action → Cubism motion group (models vary; these are the conventions). */
const MOTION_GROUPS: Record<string, string> = {
  idle: 'Idle',
  sleep: 'Idle',
  walk: 'Walk',
  run: 'Walk',
  climb: 'Walk',
  fall: 'Fall',
  react: 'Tap',
  dragged: 'Tap',
  skill: 'Tap',
};

/** Map an action name to the motion group the shell asks for. */
export function live2dMotionGroup(action: string): string {
  if (action.startsWith('skill')) return MOTION_GROUPS.skill;
  return MOTION_GROUPS[action] ?? 'Idle';
}

const BLINK_MS = 120;

/** Drives a prepared Live2D model handle through the PetRenderer interface. */
export class Live2dPetRenderer implements PetRenderer {
  private readonly handle: Live2dModelHandle | null;
  private readonly rng: () => number;
  private readonly now: () => number;
  private lastNow: number | null = null;
  private lastGroup: string | null = null;
  private timeMs = 0;
  private nextBlinkAt: number;
  private blinkStart = -1;

  constructor(pack: PetPack, deps: { rng?: () => number; now?: () => number } = {}) {
    this.handle = (pack.live2d as Live2dModelHandle | undefined) ?? null;
    if (!this.handle) {
      console.warn(
        `[page-pet] live2d pack "${pack.manifest.id}" has no prepared model; it will not be drawn.`,
      );
    }
    this.rng = deps.rng ?? Math.random;
    this.now = deps.now ?? ((): number => performance.now());
    this.nextBlinkAt = 1400 + this.rng() * 2000;
  }

  resolveAction(action: string): string {
    return live2dMotionGroup(action);
  }

  draw(ctx: CanvasRenderingContext2D, params: PetDrawParams): void {
    const handle = this.handle;
    if (!handle) return;
    const now = this.now();
    const dtMs = this.lastNow === null ? 0 : now - this.lastNow;
    this.lastNow = now;
    this.timeMs += Math.max(0, dtMs);

    const group = live2dMotionGroup(params.action);
    if (group !== this.lastGroup) {
      this.lastGroup = group;
      handle.startMotion?.(group);
    }

    // Procedural blink through the standard Cubism eye parameters.
    if (handle.setParameterValueById) {
      if (this.blinkStart < 0 && this.timeMs >= this.nextBlinkAt) this.blinkStart = this.timeMs;
      let open = 1;
      if (this.blinkStart >= 0) {
        const phase = (this.timeMs - this.blinkStart) / BLINK_MS;
        if (phase >= 1) {
          this.blinkStart = -1;
          this.nextBlinkAt = this.timeMs + 2400 + this.rng() * 2200;
        } else {
          open = Math.abs(phase * 2 - 1); // 1 → 0 → 1 across the blink
        }
      }
      if (params.action === 'sleep') open = 0;
      handle.setParameterValueById('ParamEyeLOpen', open);
      handle.setParameterValueById('ParamEyeROpen', open);
    }

    handle.update?.(dtMs);
    handle.render?.(ctx, {
      x: params.x,
      y: params.y,
      scale: params.scale,
      flip: params.facing < 0,
      rotation: params.tilt,
    });
  }

  dispose(): void {
    this.handle?.dispose?.();
    this.lastNow = null;
    this.lastGroup = null;
  }
}
