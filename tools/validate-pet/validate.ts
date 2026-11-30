/**
 * Standalone pet-pack validator (docs/SPEC.md §2, docs/WORKSHOP.md).
 *
 * Manifest validation is the engine's own `parseManifest` — imported,
 * never re-implemented — so the CLI can never drift from what the
 * engine accepts. On top of it this module adds the asset-level
 * checks the engine cannot do at runtime: sprite files exist and
 * decode, strip geometry matches the manifest, frame-0 corners are
 * transparent, the thumbnail is present, file sizes are sane.
 *
 * Runs in plain Node (>= 22.6 type stripping / >= 23.6 by default):
 * imports of the engine sources use explicit `.ts` extensions.
 */
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { ManifestError, PUPPET_LAYERS, parseManifest } from '../../src/assets/index.ts';
import type { PetManifest } from '../../src/assets/index.ts';

/** Where a pack's files come from: a local folder or a base URL. */
export interface PackSource {
  /** Human-readable label for reports. */
  readonly label: string;
  /** Read a pack-relative file; resolves to null when absent. */
  read(relPath: string): Promise<Uint8Array | null>;
  /**
   * Base name of the pack folder for directory sources (SPEC §2.2
   * wants it to equal the manifest id); undefined for URL sources.
   */
  readonly folderName?: string;
}

/** A pack on local disk. */
export function dirSource(dir: string): PackSource {
  const root = dir.replace(/\/+$/, '');
  return {
    label: root,
    folderName: basename(root),
    async read(relPath: string): Promise<Uint8Array | null> {
      try {
        return await readFile(join(root, relPath));
      } catch {
        return null;
      }
    },
  };
}

/** A pack served over HTTP(S): files are fetched from `<base>/<rel>`. */
export function urlSource(baseUrl: string): PackSource {
  const base = baseUrl.replace(/\/+$/, '');
  return {
    label: base,
    async read(relPath: string): Promise<Uint8Array | null> {
      try {
        const res = await fetch(`${base}/${relPath}`);
        if (!res.ok) return null;
        return new Uint8Array(await res.arrayBuffer());
      } catch {
        return null;
      }
    },
  };
}

/** The outcome of validating one pack. */
export interface ValidationReport {
  errors: string[];
  warnings: string[];
  infos: string[];
  /** True when there are no errors (warnings are allowed). */
  ok: boolean;
}

/** Warn when a single sprite file exceeds this size. */
const SPRITE_SIZE_WARN_BYTES = 512 * 1024;
/** Warn when the whole pack exceeds this size. */
const PACK_SIZE_WARN_BYTES = 5 * 1024 * 1024;
/** Frame-0 corners with alpha above this count as "not transparent". */
const CORNER_ALPHA_MAX = 16;

class ReportBuilder {
  readonly errors: string[] = [];
  readonly warnings: string[] = [];
  readonly infos: string[] = [];
  private totalBytes = 0;

  addBytes(n: number): void {
    this.totalBytes += n;
  }

  finish(): ValidationReport {
    if (this.totalBytes > PACK_SIZE_WARN_BYTES) {
      this.warnings.push(
        `pack files total ${(this.totalBytes / 1024 / 1024).toFixed(1)} MB — large for a web asset; consider optimizing`,
      );
    }
    return {
      errors: this.errors,
      warnings: this.warnings,
      infos: this.infos,
      ok: this.errors.length === 0,
    };
  }
}

/** Alpha values of the four corners of frame 0 of a strip image. */
async function frame0CornerAlphas(
  bytes: Uint8Array,
  frameWidth: number,
  frameHeight: number,
): Promise<[number, number, number, number] | null> {
  try {
    const { data, info } = await sharp(bytes)
      .extract({ left: 0, top: 0, width: frameWidth, height: frameHeight })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const w = info.width;
    const h = info.height;
    const channels = info.channels;
    const alphaAt = (x: number, y: number): number => data[(y * w + x) * channels + 3] ?? 0;
    return [alphaAt(0, 0), alphaAt(w - 1, 0), alphaAt(0, h - 1), alphaAt(w - 1, h - 1)];
  } catch {
    return null;
  }
}

async function checkStripPack(
  source: PackSource,
  manifest: PetManifest,
  report: ReportBuilder,
): Promise<void> {
  for (const [actionName, def] of Object.entries(manifest.actions)) {
    const bytes = await source.read(def.sprite);
    if (!bytes) {
      report.errors.push(`action "${actionName}": sprite file not found: ${def.sprite}`);
      continue;
    }
    report.addBytes(bytes.byteLength);
    if (bytes.byteLength > SPRITE_SIZE_WARN_BYTES) {
      report.warnings.push(
        `action "${actionName}": sprite file is large (${Math.round(bytes.byteLength / 1024)} KB) — consider optimizing`,
      );
    }
    let meta;
    try {
      meta = await sharp(bytes).metadata();
    } catch {
      report.errors.push(`action "${actionName}": cannot decode image: ${def.sprite}`);
      continue;
    }
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    const expectedWidth = def.frames * manifest.frameWidth;
    if (width % manifest.frameWidth !== 0) {
      report.errors.push(
        `action "${actionName}": strip width ${width} is not divisible by frameWidth ${manifest.frameWidth} (${def.sprite})`,
      );
    } else if (width !== expectedWidth) {
      report.errors.push(
        `action "${actionName}": strip width ${width} holds ${width / manifest.frameWidth} frames but pet.json declares ${def.frames} (${def.sprite})`,
      );
    }
    if (height !== manifest.frameHeight) {
      report.errors.push(
        `action "${actionName}": strip height ${height} does not match frameHeight ${manifest.frameHeight} (${def.sprite})`,
      );
    }
    if (width >= manifest.frameWidth && height >= manifest.frameHeight) {
      const corners = await frame0CornerAlphas(bytes, manifest.frameWidth, manifest.frameHeight);
      if (corners === null) {
        report.infos.push(
          `action "${actionName}": frame pixels could not be inspected; corner check skipped`,
        );
      } else {
        const names = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
        corners.forEach((alpha, i) => {
          if (alpha > CORNER_ALPHA_MAX) {
            report.warnings.push(
              `action "${actionName}": frame 0 ${names[i]} corner is not transparent (alpha ${alpha}) — the sprite may show a visible box (SPEC §2.4)`,
            );
          }
        });
      }
    }
  }
}

async function checkPuppetPack(
  source: PackSource,
  manifest: PetManifest,
  report: ReportBuilder,
): Promise<void> {
  if (!manifest.layers) return;
  for (const layerName of PUPPET_LAYERS) {
    const relPath = manifest.layers[layerName];
    const bytes = await source.read(relPath);
    if (!bytes) {
      report.errors.push(`puppet layer "${layerName}": file not found: ${relPath}`);
      continue;
    }
    report.addBytes(bytes.byteLength);
    try {
      const meta = await sharp(bytes).metadata();
      if (meta.width !== manifest.frameWidth || meta.height !== manifest.frameHeight) {
        report.warnings.push(
          `puppet layer "${layerName}": size ${meta.width}x${meta.height} differs from the frame size ${manifest.frameWidth}x${manifest.frameHeight} — layers are composed as full frames (SPEC §2.7)`,
        );
      }
    } catch {
      report.errors.push(`puppet layer "${layerName}": cannot decode image: ${relPath}`);
    }
  }
}

async function checkLive2dPack(
  source: PackSource,
  manifest: PetManifest,
  report: ReportBuilder,
): Promise<void> {
  if (!manifest.model) return;
  if (/^https?:\/\//i.test(manifest.model)) {
    report.infos.push(`live2d model is remote (${manifest.model}); existence not checked`);
    return;
  }
  const bytes = await source.read(manifest.model);
  if (!bytes) {
    report.warnings.push(
      `live2d model file not found in the pack: ${manifest.model} — it may be hosted separately, but the pack alone will not start this pet`,
    );
  } else {
    report.addBytes(bytes.byteLength);
  }
}

/**
 * Validate one pack from a directory or URL source. Never throws for
 * pack problems — everything is reported; it only throws on
 * programmer error.
 */
export async function validatePack(source: PackSource): Promise<ValidationReport> {
  const report = new ReportBuilder();

  const manifestBytes = await source.read('pet.json');
  if (!manifestBytes) {
    report.errors.push('pet.json not found');
    return report.finish();
  }
  report.addBytes(manifestBytes.byteLength);

  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(manifestBytes));
  } catch (err) {
    report.errors.push(
      `pet.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
    return report.finish();
  }

  let manifest: PetManifest;
  try {
    manifest = parseManifest(data);
  } catch (err) {
    if (err instanceof ManifestError) {
      report.errors.push(err.message);
      return report.finish();
    }
    throw err;
  }

  report.infos.push(
    `manifest ok: id "${manifest.id}", name "${manifest.name}", renderer "${manifest.renderer}", frame ${manifest.frameWidth}x${manifest.frameHeight}`,
  );

  if (source.folderName !== undefined && source.folderName !== manifest.id) {
    report.errors.push(
      `folder name "${source.folderName}" does not match pet.json id "${manifest.id}" (SPEC §2.2: folder, id and pack identity must agree)`,
    );
  }

  // Thumbnail (SPEC §2.1: required; vector packs may use SVG).
  const thumbnailNames =
    manifest.renderer === 'vector' ? ['thumbnail.png', 'thumbnail.svg'] : ['thumbnail.png'];
  let thumbnail: Uint8Array | null = null;
  let thumbnailName = thumbnailNames[0];
  for (const name of thumbnailNames) {
    thumbnail = await source.read(name);
    if (thumbnail) {
      thumbnailName = name;
      break;
    }
  }
  if (!thumbnail) {
    report.errors.push(
      `${thumbnailNames.join(' or ')} is missing — a thumbnail is required (SPEC §2.1)`,
    );
  } else {
    report.addBytes(thumbnail.byteLength);
    report.infos.push(`thumbnail present: ${thumbnailName}`);
  }

  if (manifest.renderer === 'sprite' || manifest.renderer === 'vector') {
    await checkStripPack(source, manifest, report);
  } else if (manifest.renderer === 'puppet') {
    await checkPuppetPack(source, manifest, report);
  } else if (manifest.renderer === 'live2d') {
    await checkLive2dPack(source, manifest, report);
  }

  return report.finish();
}

/** Render a report as plain text for the terminal. */
export function formatReport(report: ValidationReport, label: string): string {
  const lines: string[] = [`page-pet pack validation: ${label}`];
  for (const info of report.infos) lines.push(`INFO: ${info}`);
  for (const warning of report.warnings) lines.push(`WARN: ${warning}`);
  for (const error of report.errors) lines.push(`ERROR: ${error}`);
  lines.push(
    report.ok
      ? `result: OK (${report.warnings.length} warnings)`
      : `result: FAILED (${report.errors.length} errors, ${report.warnings.length} warnings)`,
  );
  return lines.join('\n');
}
