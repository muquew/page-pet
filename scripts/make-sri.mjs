#!/usr/bin/env node
/**
 * Compute Subresource Integrity (SRI) hashes for built artifacts.
 *
 * Usage:
 *   node scripts/make-sri.mjs [--json] [file ...]
 *
 * With no file arguments it hashes the two IIFE builds in dist/.
 * The default output is one `sha384-...  <path>` line per file plus a
 * ready-to-paste <script> snippet for the slim build; `--json` prints
 * a JSON array of { file, integrity } for tooling/tests.
 *
 * SRI hashes are only meaningful for the exact bytes they were
 * computed from: regenerate them at release time (`pnpm sri`) and
 * publish them next to the artifact (see docs/DISTRIBUTION.md).
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export function computeSri(data) {
  return `sha384-${createHash('sha384').update(data).digest('base64')}`;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const files = args.filter((a) => a !== '--json');
  const targets = files.length > 0 ? files : ['dist/page-pet.slim.min.js', 'dist/page-pet.min.js'];
  const results = [];
  for (const file of targets) {
    const data = await readFile(file);
    results.push({ file, integrity: computeSri(data) });
  }
  if (json) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    for (const { file, integrity } of results) console.log(`${integrity}  ${file}`);
    const slim = results.find((r) => r.file.endsWith('page-pet.slim.min.js'));
    if (slim) {
      console.log('\nScript-tag snippet (slim build, the documented default):');
      console.log(
        `<script src="https://cdn.jsdelivr.net/npm/page-pet@<version>/dist/page-pet.slim.min.js"\n` +
          `        integrity="${slim.integrity}"\n` +
          `        crossorigin="anonymous"></script>`,
      );
    }
  }
}
