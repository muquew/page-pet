/**
 * The renderer abstraction (docs/ROADMAP.md block 5): behavior and
 * appearance are decoupled — a pet's controller produces action names
 * and a pose (position, facing, tilt), and a {@link PetRenderer}
 * turns that into pixels. Sprite strips, SVG strips, layered puppet
 * composition and Live2D models all sit behind this one interface.
 */

/** One frame's draw request, produced by a pet unit. */
export interface PetDrawParams {
  /** The controller's current action name (unresolved — each renderer maps it). */
  action: string;
  /** Milliseconds since the current resolved action started. */
  elapsedMs: number;
  /** Horizontal facing: negative = left, positive = right. */
  facing: number;
  /** Rotation around the anchor in radians (scroll-physics tilt). */
  tilt: number;
  /** Uniform scale (frame size multiplier, spec scale included). */
  scale: number;
  /** Anchor position in viewport CSS pixels. */
  x: number;
  y: number;
}

/**
 * A prepared visual for one loaded pet pack. Created once per pet by
 * {@link createPetRenderer}; drawn every frame onto the shared canvas.
 */
export interface PetRenderer {
  /**
   * Map a controller action name to this renderer's animation key.
   * The session resets its per-action elapsed clock whenever the key
   * changes, so renderers define what "the same animation continues"
   * means (sprite: the resolved strip name; puppet: the pose group;
   * live2d: the motion group).
   */
  resolveAction(action: string): string;
  /** Draw the current frame onto the shared (DPR-transformed) context. */
  draw(ctx: CanvasRenderingContext2D, params: PetDrawParams): void;
  /** Release any resources (offscreen canvases, model handles). */
  dispose(): void;
}
