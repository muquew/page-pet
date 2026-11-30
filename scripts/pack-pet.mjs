#!/usr/bin/env node
/**
 * Independent asset-pack channel (see docs/DISTRIBUTION.md).
 *
 * Pet packs contain binary sprites, which some distribution channels
 * (notably git mirrors fed through text-only connectors) cannot
 * carry. This tool turns a `pets/<id>/` folder into a self-describing
 * distributable unit that can be hosted on any static host or CDN:
 *
 *   node scripts/pack-pet.mjs pack pets/default-cat [--out dist-packs]
 *     → dist-packs/default-cat/  (pack files + pack-manifest.json)
 *
 *   node scripts/pack-pet.mjs verify dist-packs/default-cat
 *     → re-checks every file against pack-manifest.json (sha256 +
 *       size), fails on missing, extra or altered files.
 *
 * The manifest lists every file with its size and sha256, so a host
 * (or a future loader) can verify a downloaded pack byte-for-byte.
 */
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MANIFEST_NAME = 'pack-manifest.json';
export const MANIFEST_FORMAT = 'page-pet-pack/1';

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

/** Recursively list files under `dir` as posix-style relative paths. */
async function listFiles(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full, base)));
    else if (entry.isFile()) out.push(relative(base, full).split(sep).join('/'));
  }
  return out.sort();
}

export async function buildManifest(packDir) {
  const petJson = JSON.parse(await readFile(join(packDir, 'pet.json'), 'utf8'));
  const files = [];
  for (const path of await listFiles(packDir)) {
    if (path === MANIFEST_NAME) continue;
    const data = await readFile(join(packDir, path));
    files.push({ path, size: data.length, sha256: sha256Hex(data) });
  }
  return {
    format: MANIFEST_FORMAT,
    packId: petJson.id,
    packVersion: petJson.version ?? null,
    engine: 'page-pet',
    files,
  };
}

export async function pack(packDir, outRoot) {
  const manifest = await buildManifest(packDir);
  const dest = join(outRoot, manifest.packId);
  await mkdir(dest, { recursive: true });
  await cp(packDir, dest, { recursive: true });
  await writeFile(join(dest, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`);
  return { dest, manifest };
}

/** Verify a packed directory against its manifest. Returns problems[]. */
export async function verify(packedDir) {
  const problems = [];
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(packedDir, MANIFEST_NAME), 'utf8'));
  } catch {
    return [`${MANIFEST_NAME} is missing or unreadable`];
  }
  if (manifest.format !== MANIFEST_FORMAT) {
    problems.push(`unexpected manifest format: ${String(manifest.format)}`);
  }
  const listed = new Map(manifest.files.map((f) => [f.path, f]));
  for (const [path, entry] of listed) {
    const full = join(packedDir, path);
    let data;
    try {
      data = await readFile(full);
    } catch {
      problems.push(`missing file: ${path}`);
      continue;
    }
    if (data.length !== entry.size) {
      problems.push(`size mismatch: ${path} (manifest ${entry.size}, actual ${data.length})`);
    } else if (sha256Hex(data) !== entry.sha256) {
      problems.push(`sha256 mismatch: ${path}`);
    }
  }
  for (const path of await listFiles(packedDir)) {
    if (path !== MANIFEST_NAME && !listed.has(path)) {
      problems.push(`unlisted file: ${path}`);
    }
  }
  return problems;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const [command, target, ...rest] = process.argv.slice(2);
  const outFlag = rest.indexOf('--out');
  const outRoot = outFlag >= 0 ? rest[outFlag + 1] : 'dist-packs';
  if (command === 'pack' && target) {
    const { dest, manifest } = await pack(resolve(target), resolve(outRoot));
    const total = manifest.files.reduce((sum, f) => sum + f.size, 0);
    console.log(
      `packed ${manifest.packId}@${manifest.packVersion ?? '?'}: ` +
        `${manifest.files.length} files, ${total} bytes → ${dest}`,
    );
  } else if (command === 'verify' && target) {
    const dir = resolve(target);
    const info = await stat(join(dir, MANIFEST_NAME)).catch(() => null);
    if (!info) {
      console.error(`no ${MANIFEST_NAME} in ${dir}`);
      process.exit(1);
    }
    const problems = await verify(dir);
    if (problems.length > 0) {
      for (const problem of problems) console.error(`✗ ${problem}`);
      process.exit(1);
    }
    const manifest = JSON.parse(await readFile(join(dir, MANIFEST_NAME), 'utf8'));
    console.log(`✓ ${manifest.packId}: ${manifest.files.length} files verified`);
  } else {
    console.error('usage: pack-pet.mjs pack <pack-dir> [--out <dir>] | verify <packed-dir>');
    process.exit(2);
  }
}
