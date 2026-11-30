#!/usr/bin/env node
/**
 * Assemble the self-contained WordPress plugin (docs/DISTRIBUTION.md).
 *
 *   node scripts/build-wordpress.mjs
 *
 * Builds the engine, then copies the slim IIFE and the bundled pet
 * packs into wordpress/page-pet/assets/ (the plugin enqueues the
 * script from there, or from a CDN URL when the admin picks that
 * source), and zips the plugin folder to wordpress/dist/page-pet.zip
 * ready for Plugins → Add New → Upload.
 */
import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { zipSync } from 'fflate';

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const pluginDir = join(root, 'wordpress/page-pet');
const assetsDir = join(pluginDir, 'assets');
const BUNDLED_PETS = ['default-cat', 'vector-cat', 'puppet-cat'];

console.log('building engine…');
await execFileAsync('pnpm', ['build'], {
  cwd: root,
  env: { ...process.env, PATH: `${process.env.HOME}/.local/bin:${process.env.PATH}` },
});

await rm(assetsDir, { recursive: true, force: true });
await mkdir(join(assetsDir, 'pets'), { recursive: true });
await cp(join(root, 'dist/page-pet.slim.min.js'), join(assetsDir, 'page-pet.slim.min.js'));
for (const pet of BUNDLED_PETS) {
  await cp(join(root, 'pets', pet), join(assetsDir, 'pets', pet), { recursive: true });
}
console.log(`assets bundled: engine + ${BUNDLED_PETS.join(', ')}`);

async function collect(dir, base) {
  const entries = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(entries, await collect(full, base));
    else if (entry.isFile()) {
      const rel = relative(base, full).split(sep).join('/');
      entries[rel] = new Uint8Array(await readFile(full));
    }
  }
  return entries;
}

const distDir = join(root, 'wordpress/dist');
await mkdir(distDir, { recursive: true });
const files = await collect(pluginDir, join(root, 'wordpress'));
const zip = zipSync(files, { level: 9 });
const zipPath = join(distDir, 'page-pet.zip');
await writeFile(zipPath, zip);
console.log(`plugin zip: ${zipPath} (${zip.length} bytes, ${Object.keys(files).length} files)`);
