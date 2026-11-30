/**
 * Puppet renderer (docs/SPEC.md §2.7): the dependency-free "alive
 * model" tier. A puppet pack ships separate full-frame layer images
 * (body, head, ears, tail, eyes, legs) instead of animation strips;
 * this renderer composes them every frame with procedural,
 * skeletal-ish motion driven by the pet's current state:
 *
 * - breathing (body scale oscillation) in every resting state
 * - head bob/tilt per state, ears that twitch on a random timer
 * - blinking (eye-layer swap every 2.5–5 s; eyes shut while asleep)
 * - walk/run leg swings, sleep droop, fall splay, dragged stretch
 *
 * Pose math lives in {@link PuppetAnimator} and is deterministic
 * given elapsed time, apart from the blink/twitch timers, which run
 * off an injectable RNG and clock so tests can drive them.
 */

import { PUPPET_LAYERS } from '../assets/index';
import type { PetPack, PuppetLayerName } from '../assets/index';
import type { PetDrawParams, PetRenderer } from './types';

const TAU = Math.PI * 2;

/** Transform of one layer for one frame, in frame-pixel space. */
export interface LayerTransform {
  dx: number;
  dy: number;
  /** Rotation around the layer's pivot, radians. */
  rotation: number;
  scaleX: number;
  scaleY: number;
  visible: boolean;
}

/** A full puppet pose: per-layer transforms plus whole-pet offsets. */
export interface PuppetPose {
  /** Vertical hop offset applied to every layer (frame px). */
  dy: number;
  /** Extra whole-pet rotation in radians (run lean). */
  rotation: number;
  layers: Record<PuppetLayerName, LayerTransform>;
  /** True while the eyes-closed layer should show. */
  eyesClosed: boolean;
}

function layer(partial: Partial<LayerTransform> = {}): LayerTransform {
  return { dx: 0, dy: 0, rotation: 0, scaleX: 1, scaleY: 1, visible: true, ...partial };
}

const POSE_GROUPS = new Set([
  'idle',
  'walk',
  'run',
  'sleep',
  'fall',
  'climb',
  'react',
  'dragged',
  'skill',
]);

/** Map a controller action name to a puppet pose group. */
export function puppetPoseGroup(action: string): string {
  if (action.startsWith('skill')) return 'skill';
  return POSE_GROUPS.has(action) ? action : 'idle';
}

const BLINK_MS = 130;
const TWITCH_MS = 260;

/**
 * Computes puppet poses. Blink and ear-twitch timing advance through
 * {@link update} (real time, not per-action time, so a blink is never
 * reset by an action change); everything else is a pure function of
 * the action's elapsed time.
 */
export class PuppetAnimator {
  private readonly rng: () => number;
  private timeMs = 0;
  private nextBlinkAt: number;
  private blinkStart = -1;
  private nextTwitchAt: number;
  private twitchStart = -1;
  private twitchEar: 'earL' | 'earR' = 'earL';

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
    this.nextBlinkAt = 1200 + rng() * 2000;
    this.nextTwitchAt = 2500 + rng() * 3500;
  }

  /** Advance the blink/twitch timers by one frame. */
  update(dtMs: number): void {
    this.timeMs += Math.max(0, dtMs);
    if (this.blinkStart < 0 && this.timeMs >= this.nextBlinkAt) {
      this.blinkStart = this.timeMs;
    }
    if (this.blinkStart >= 0 && this.timeMs - this.blinkStart >= BLINK_MS) {
      this.blinkStart = -1;
      this.nextBlinkAt = this.timeMs + 2500 + this.rng() * 2500;
    }
    if (this.twitchStart < 0 && this.timeMs >= this.nextTwitchAt) {
      this.twitchStart = this.timeMs;
      this.twitchEar = this.twitchEar === 'earL' ? 'earR' : 'earL';
    }
    if (this.twitchStart >= 0 && this.timeMs - this.twitchStart >= TWITCH_MS) {
      this.twitchStart = -1;
      this.nextTwitchAt = this.timeMs + 3000 + this.rng() * 4000;
    }
  }

  /** Whether the blink timer is inside its closed window right now. */
  get blinking(): boolean {
    return this.blinkStart >= 0;
  }

  /** The full pose for `action` at `elapsedMs` into it. */
  pose(action: string, elapsedMs: number): PuppetPose {
    const group = puppetPoseGroup(action);
    const t = Math.max(0, elapsedMs);
    const layers = {} as Record<PuppetLayerName, LayerTransform>;
    for (const name of PUPPET_LAYERS) layers[name] = layer();
    let dy = 0;
    let rotation = 0;

    const breath = (period: number, amp: number): void => {
      const s = Math.sin((t * TAU) / period);
      layers.body.scaleY = 1 + s * amp;
      layers.body.scaleX = 1 + s * amp * 0.6;
    };
    const tailSway = (period: number, amp: number, base = 0): void => {
      layers.tail.rotation = base + Math.sin((t * TAU) / period) * amp;
    };

    switch (group) {
      case 'sleep': {
        breath(3200, 0.035);
        layers.head.dy = 7;
        layers.head.rotation = 0.16;
        layers.earL.rotation = -0.32;
        layers.earR.rotation = 0.32;
        layers.legL.rotation = 0.5;
        layers.legR.rotation = -0.5;
        layers.legL.scaleY = 0.8;
        layers.legR.scaleY = 0.8;
        tailSway(3000, 0.05);
        break;
      }
      case 'walk': {
        breath(1200, 0.015);
        const phase = (t * TAU) / 360;
        layers.legL.rotation = Math.sin(phase) * 0.5;
        layers.legR.rotation = -Math.sin(phase) * 0.5;
        layers.body.dy = -Math.abs(Math.sin(phase)) * 2;
        layers.head.dy = Math.sin(phase * 2) * 0.6;
        tailSway(650, 0.28);
        break;
      }
      case 'run': {
        breath(900, 0.015);
        const phase = (t * TAU) / 240;
        layers.legL.rotation = Math.sin(phase) * 0.75;
        layers.legR.rotation = -Math.sin(phase) * 0.75;
        layers.body.dy = -Math.abs(Math.sin(phase)) * 3;
        layers.head.dy = Math.sin(phase * 2) * 0.8;
        rotation = 0.06;
        tailSway(420, 0.34);
        break;
      }
      case 'fall': {
        layers.legL.rotation = -0.85;
        layers.legR.rotation = 0.85;
        layers.earL.rotation = -0.45;
        layers.earR.rotation = 0.45;
        layers.head.rotation = -0.15;
        layers.body.scaleY = 1.04;
        tailSway(900, 0.1, 0.5);
        break;
      }
      case 'climb': {
        breath(1400, 0.015);
        const phase = (t * TAU) / 520;
        layers.legL.rotation = Math.sin(phase) * 0.55;
        layers.legR.rotation = -Math.sin(phase) * 0.55;
        layers.body.scaleY = 1.05;
        layers.head.dy = -1.5;
        tailSway(800, 0.2, -0.3);
        break;
      }
      case 'dragged': {
        layers.body.scaleY = 1.08;
        const swing = Math.sin((t * TAU) / 480) * 0.3;
        layers.legL.rotation = swing;
        layers.legR.rotation = swing;
        layers.head.rotation = 0.1;
        tailSway(480, 0.22, 0.15);
        break;
      }
      case 'react': {
        dy = -Math.sin(Math.min(t / 350, 1) * Math.PI) * 7;
        layers.earL.rotation = 0.1;
        layers.earR.rotation = -0.1;
        tailSway(280, 0.4);
        breath(2000, 0.02);
        break;
      }
      case 'skill': {
        dy = -Math.sin(Math.min(t / 450, 1) * Math.PI) * 9;
        layers.earL.rotation = 0.12;
        layers.earR.rotation = -0.12;
        layers.head.rotation = Math.sin((t * TAU) / 220) * 0.05;
        tailSway(240, 0.45);
        breath(2000, 0.02);
        break;
      }
      default: {
        // idle: slow breath, gentle head bob, lazy tail.
        breath(2000, 0.02);
        layers.head.dy = Math.sin((t * TAU) / 2000) * 1;
        layers.head.rotation = Math.sin((t * TAU) / 2900) * 0.03;
        tailSway(1500, 0.16);
        break;
      }
    }

    // Ear twitch overlays any pose.
    if (this.twitchStart >= 0) {
      const ear = layers[this.twitchEar];
      ear.rotation += Math.sin(((this.timeMs - this.twitchStart) / TWITCH_MS) * Math.PI * 3) * 0.14;
    }

    const eyesClosed = group === 'sleep' || this.blinking;
    layers.eyeOpen.visible = !eyesClosed;
    layers.eyeClosed.visible = eyesClosed;
    return { dy, rotation, layers, eyesClosed };
  }
}

/** Layers that ride on the head (they inherit the head's transform). */
const HEAD_FOLLOWERS: ReadonlySet<PuppetLayerName> = new Set(['earL', 'earR', 'eyeOpen', 'eyeClosed']);

/** Injectable seams for tests. */
export interface PuppetRendererDeps {
  rng?: () => number;
  /** Millisecond clock; defaults to performance.now. */
  now?: () => number;
}

export class PuppetPetRenderer implements PetRenderer {
  private readonly pack: PetPack;
  private readonly animator: PuppetAnimator;
  private readonly now: () => number;
  private lastNow: number | null = null;

  constructor(pack: PetPack, deps: PuppetRendererDeps = {}) {
    this.pack = pack;
    this.animator = new PuppetAnimator(deps.rng);
    this.now = deps.now ?? ((): number => performance.now());
  }

  resolveAction(action: string): string {
    return puppetPoseGroup(action);
  }

  draw(ctx: CanvasRenderingContext2D, params: PetDrawParams): void {
    const now = this.now();
    const dtMs = this.lastNow === null ? 0 : now - this.lastNow;
    this.lastNow = now;
    this.animator.update(dtMs);

    const { manifest } = this.pack;
    const images = this.pack.layers;
    if (!images) return;
    const pose = this.animator.pose(params.action, params.elapsedMs);
    const { frameWidth: fw, frameHeight: fh, anchor } = manifest;
    const ax = anchor.x * fw;
    const ay = anchor.y * fh;
    const pivotOf = (name: PuppetLayerName): { x: number; y: number } =>
      manifest.pivots?.[name] ?? { x: fw / 2, y: fh / 2 };
    const headPivot = pivotOf('head');
    const headT = pose.layers.head;

    ctx.save();
    ctx.translate(params.x, params.y + pose.dy * params.scale);
    ctx.rotate(params.tilt + pose.rotation);
    if (params.facing < 0) ctx.scale(-1, 1);
    ctx.scale(params.scale, params.scale);

    for (const name of PUPPET_LAYERS) {
      const img = images.get(name);
      const lt = pose.layers[name];
      if (!img || !lt.visible) continue;
      const pivot = pivotOf(name);
      ctx.save();
      if (HEAD_FOLLOWERS.has(name)) {
        // Ride on the head: rotate about the head pivot (with the
        // head's own offset) before applying this layer's transform.
        ctx.translate(headPivot.x - ax + headT.dx, headPivot.y - ay + headT.dy);
        ctx.rotate(headT.rotation);
        ctx.translate(-(headPivot.x - ax), -(headPivot.y - ay));
      }
      ctx.translate(pivot.x - ax + lt.dx, pivot.y - ay + lt.dy);
      ctx.rotate(lt.rotation);
      ctx.scale(lt.scaleX, lt.scaleY);
      ctx.drawImage(img, -pivot.x, -pivot.y, fw, fh);
      ctx.restore();
    }
    ctx.restore();
  }

  dispose(): void {
    this.lastNow = null;
  }
}
