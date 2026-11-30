/**
 * Single-image pose synthesis for the pet workshop (tools/workshop).
 *
 * Pure math only — no DOM, no canvas — so unit tests can pin the frame
 * counts and transform bounds without a browser. The workshop page
 * feeds these transforms to a canvas; every transform is expressed
 * relative to the frame cell and applied around the bottom-center
 * anchor (SPEC §2.3: anchor { x: 0.5, y: 1 }).
 *
 * Honest scope: one still image can only be squashed, stretched,
 * tilted, bounced and shifted. The results read as "poses" of the same
 * drawing — there is no real leg cycle, no turning around, no back
 * view. See docs/WORKSHOP.md.
 */

/**
 * One frame's transform. `scaleX`/`scaleY` are unitless factors,
 * `rotate` is radians (positive = clockwise on screen), `dx`/`dy` are
 * offsets as fractions of the frame size (positive dy moves DOWN).
 *
 * @typedef {object} FrameTransform
 * @property {number} scaleX
 * @property {number} scaleY
 * @property {number} rotate
 * @property {number} dx
 * @property {number} dy
 */

/** Action definitions the workshop generates, in pack order. */
export const WORKSHOP_ACTIONS = {
  idle: { frames: 4, fps: 4, loop: true, interruptible: true },
  walk: { frames: 6, fps: 8, loop: true, interruptible: true },
  run: { frames: 6, fps: 12, loop: true, interruptible: true },
  fall: { frames: 4, fps: 6, loop: true, interruptible: false },
  sleep: { frames: 4, fps: 2, loop: true, interruptible: true },
  react: { frames: 5, fps: 10, loop: false, interruptible: false },
  dragged: { frames: 3, fps: 6, loop: true, interruptible: false },
  climb: { frames: 4, fps: 8, loop: true, interruptible: true },
};

/** The action names the workshop synthesizes, in manifest order. */
export const WORKSHOP_ACTION_NAMES = Object.keys(WORKSHOP_ACTIONS);

const TAU = Math.PI * 2;

function identity() {
  return { scaleX: 1, scaleY: 1, rotate: 0, dx: 0, dy: 0 };
}

/**
 * The transform for one frame of one synthesized action.
 *
 * @param {string} action one of {@link WORKSHOP_ACTION_NAMES}
 * @param {number} frameIndex 0-based frame index
 * @returns {FrameTransform}
 */
export function actionFrameTransform(action, frameIndex) {
  const def = WORKSHOP_ACTIONS[action];
  if (!def) return identity();
  const n = def.frames;
  const phase = (frameIndex / n) * TAU; // loop phase
  const t = n > 1 ? frameIndex / (n - 1) : 0; // one-shot progress 0→1

  switch (action) {
    case 'idle': {
      // Breathing: slow vertical swell, slight counter-squash in width.
      const s = Math.sin(phase);
      return { scaleX: 1 - 0.015 * s, scaleY: 1 + 0.03 * s, rotate: 0, dx: 0, dy: 0 };
    }
    case 'walk': {
      return {
        scaleX: 1,
        scaleY: 1 + 0.02 * Math.sin(2 * phase),
        rotate: 0.04 * Math.sin(phase),
        dx: 0,
        dy: -0.03 * Math.abs(Math.sin(phase)),
      };
    }
    case 'run': {
      return {
        scaleX: 1,
        scaleY: 1 + 0.03 * Math.sin(2 * phase),
        rotate: 0.08 + 0.03 * Math.sin(phase),
        dx: 0,
        dy: -0.05 * Math.abs(Math.sin(phase)),
      };
    }
    case 'fall': {
      // Progressive tilt + stretch as the pet drops.
      return {
        scaleX: 1 - 0.05 * t,
        scaleY: 1 + 0.12 * t,
        rotate: 0.4 * t,
        dx: 0,
        dy: 0,
      };
    }
    case 'sleep': {
      // Settled low, slow shallow breath.
      const s = Math.sin(phase);
      return { scaleX: 1 + 0.01 * s, scaleY: 0.92 + 0.02 * s, rotate: 0.05, dx: 0, dy: 0.02 };
    }
    case 'react': {
      // One hop: up and back down, stretched at the top of the arc.
      const hop = Math.sin(Math.PI * t);
      return { scaleX: 1 - 0.04 * hop, scaleY: 1 + 0.08 * hop, rotate: 0, dx: 0, dy: -0.12 * hop };
    }
    case 'dragged': {
      // Held up: stretched tall, wobbling slightly.
      return {
        scaleX: 0.9,
        scaleY: 1.18,
        rotate: 0.05 * Math.sin(phase),
        dx: 0,
        dy: 0,
      };
    }
    case 'climb': {
      // Leaning in, reaching up alternately.
      return {
        scaleX: 1,
        scaleY: 1 + 0.03 * Math.abs(Math.sin(phase)),
        rotate: -0.15,
        dx: 0.02 * Math.sin(phase),
        dy: -0.04 * (0.5 - 0.5 * Math.cos(phase)),
      };
    }
    default:
      return identity();
  }
}

/**
 * All frame transforms of an action, in playback order.
 *
 * @param {string} action one of {@link WORKSHOP_ACTION_NAMES}
 * @returns {FrameTransform[]}
 */
export function synthesizeAction(action) {
  const def = WORKSHOP_ACTIONS[action];
  if (!def) return [];
  return Array.from({ length: def.frames }, (_, i) => actionFrameTransform(action, i));
}

/**
 * The square frame cell for a cleaned image's alpha bounding box: the
 * longer side padded by `padding`, rounded up to a multiple of 4, at
 * least 32 px. Square cells keep the anchor math (and the packs)
 * uniform, as in the built-in packs (96×96).
 *
 * @param {number} bboxWidth cleaned image bounding-box width, px (> 0)
 * @param {number} bboxHeight cleaned image bounding-box height, px (> 0)
 * @param {number} [padding] size multiplier, default 1.18
 * @returns {{ frameWidth: number, frameHeight: number }}
 */
export function computeCellSize(bboxWidth, bboxHeight, padding = 1.18) {
  const side = Math.max(32, Math.ceil((Math.max(bboxWidth, bboxHeight) * padding) / 4) * 4);
  return { frameWidth: side, frameHeight: side };
}

/**
 * Build the pet.json manifest object for a synthesized pack.
 *
 * @param {{ id: string, name: string, author?: string,
 *           cell: { frameWidth: number, frameHeight: number } }} input
 * @returns {object} manifest ready to JSON.stringify into pet.json
 */
export function buildPackManifest({ id, name, author = 'page-pet workshop', cell }) {
  const actions = {};
  for (const actionName of WORKSHOP_ACTION_NAMES) {
    const def = WORKSHOP_ACTIONS[actionName];
    actions[actionName] = {
      sprite: `sprites/${actionName}.webp`,
      frames: def.frames,
      fps: def.fps,
      loop: def.loop,
      interruptible: def.interruptible,
    };
  }
  return {
    id,
    name,
    version: '1.0.0',
    author,
    description: 'Synthesized from a single image by the page-pet workshop.',
    renderer: 'sprite',
    frameWidth: cell.frameWidth,
    frameHeight: cell.frameHeight,
    anchor: { x: 0.5, y: 1 },
    defaultScale: 1,
    actions,
  };
}
