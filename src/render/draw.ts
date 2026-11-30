/**
 * Shared sprite-frame drawing math (docs/DESIGN.md §4).
 *
 * Both the overlay {@link Renderer} and the per-pet renderers draw
 * strip frames through this one function so the anchor/flip/rotation
 * behavior is defined exactly once.
 */

/** Options for {@link drawSpriteFrame}. */
export interface DrawSpriteOptions {
  /** Logical position of the pet's anchor point, in viewport CSS pixels. */
  x: number;
  y: number;
  /** Uniform scale applied on top of the frame size. */
  scale?: number;
  /** Face left (mirror horizontally). Sprites are authored facing right. */
  flip?: boolean;
  /**
   * Rotation in radians, applied around the anchor point (positive =
   * clockwise, as canvas rotates with y down). Defaults to 0. Used by
   * the scroll-physics tilt.
   */
  rotation?: number;
}

/**
 * Draw frame `frame` of a sprite strip so that the frame's anchor point
 * (ratio inside the frame) lands exactly on (x, y). The source image is
 * a horizontal strip of `frameWidth` × `frameHeight` frames; when the
 * source is a pre-scaled raster (vector renderer), `sourceScale`
 * multiplies the source-side frame size.
 */
export function drawSpriteFrame(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  frameWidth: number,
  frameHeight: number,
  anchor: { x: number; y: number },
  frame: number,
  options: DrawSpriteOptions,
  sourceScale = 1,
): void {
  const scale = options.scale ?? 1;
  const dw = frameWidth * scale;
  const dh = frameHeight * scale;
  const dx = options.x - anchor.x * dw;
  const dy = options.y - anchor.y * dh;
  const sx = frame * frameWidth * sourceScale;
  const sw = frameWidth * sourceScale;
  const sh = frameHeight * sourceScale;
  const rotation = options.rotation ?? 0;
  if (options.flip || rotation !== 0) {
    // Transform path: move to the anchor, rotate around it, mirror
    // when flipped, then draw the frame relative to the anchor.
    // Drawing relative to the anchor keeps the anchor fixed under
    // both mirroring and rotation for any anchor ratio.
    ctx.save();
    ctx.translate(options.x, options.y);
    if (rotation !== 0) ctx.rotate(rotation);
    if (options.flip) ctx.scale(-1, 1);
    ctx.drawImage(image, sx, 0, sw, sh, -anchor.x * dw, -anchor.y * dh, dw, dh);
    ctx.restore();
  } else {
    ctx.drawImage(image, sx, 0, sw, sh, dx, dy, dw, dh);
  }
}
