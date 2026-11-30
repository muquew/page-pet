#!/usr/bin/env node
/**
 * npm consumer smoke test (docs/DISTRIBUTION.md).
 *
 *   node scripts/consumer-test.mjs
 *
 * Proves the package is publish-ready without publishing: builds,
 * `npm pack`s the tarball, installs it into a scratch consumer
 * project, then checks
 *   1. the ESM entry loads in Node and exposes the documented API,
 *   2. the CJS entry loads too,
 *   3. a TypeScript consumer file typechecks against the bundled
 *      declarations (the repo's own tsc, bundler module resolution),
 *   4. the tarball's slim IIFE + bundled default-cat pack actually
 *      start a pet in Chromium, using only files from the tarball.
 *
 * Exits non-zero on the first failed step.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from '@playwright/test';

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const LOCAL_CHROME = '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const env = {
  ...process.env,
  PATH: `${process.env.HOME}/.local/bin:${process.env.PATH}`,
  npm_config_update_notifier: 'false',
  npm_config_fund: 'false',
  npm_config_audit: 'false',
};

function step(name) {
  console.log(`\n▶ ${name}`);
}
function ok(msg) {
  console.log(`  ✓ ${msg}`);
}

step('build + npm pack');
await execFileAsync('pnpm', ['build'], { cwd: root, env });
const scratch = await mkdtemp(join(tmpdir(), 'page-pet-consumer-'));
await execFileAsync('npm', ['pack', '--pack-destination', scratch], { cwd: root, env });
const pkgJson = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const tarball = join(scratch, `page-pet-${pkgJson.version}.tgz`);
if (!existsSync(tarball)) throw new Error(`tarball not found: ${tarball}`);
ok(`tarball: ${tarball}`);

const consumer = join(scratch, 'consumer');
await mkdir(consumer);
await writeFile(
  join(consumer, 'package.json'),
  JSON.stringify({ name: 'page-pet-consumer', private: true, version: '0.0.0', type: 'module' }),
);

step('npm install (from tarball)');
await execFileAsync('npm', ['install', tarball, '--ignore-scripts', '--no-audit'], {
  cwd: consumer,
  env,
});
const installed = join(consumer, 'node_modules/page-pet');
for (const rel of [
  'dist/page-pet.slim.min.js',
  'dist/page-pet.min.js',
  'dist/page-pet.es.js',
  'dist/page-pet.cjs',
  'dist/index.d.ts',
  'pets/default-cat/pet.json',
]) {
  if (!existsSync(join(installed, rel))) throw new Error(`tarball is missing ${rel}`);
}
ok('tarball layout complete (dist + bundled default-cat pack)');

step('ESM smoke import');
const esm = await execFileAsync(
  'node',
  [
    '--input-type',
    'module',
    '-e',
    `import * as m from 'page-pet';
     const need = ['init','destroy','on','do','say','getState','getStats','openConfigPanel','closeConfigPanel'];
     for (const k of need) if (typeof m[k] !== 'function') throw new Error('missing export: ' + k);
     m.init(); // non-DOM environment: must be a silent no-op
     console.log('esm ok');`,
  ],
  { cwd: consumer, env },
);
ok(esm.stdout.trim());

step('CJS smoke require');
const cjs = await execFileAsync(
  'node',
  [
    '-e',
    `const m = require('page-pet');
     if (typeof m.init !== 'function') throw new Error('missing init');
     console.log('cjs ok');`,
  ],
  { cwd: consumer, env },
);
ok(cjs.stdout.trim());

step('TypeScript consumer typecheck');
await writeFile(
  join(consumer, 'consumer.ts'),
  `import { init, destroy, do as doAction, say, getState, getStats } from 'page-pet';
   import type { PagePetConfig } from 'page-pet';
   const config: PagePetConfig = { pet: 'default-cat', scale: 1.2, respectReducedMotion: true };
   init(config);
   doAction('skill:sparkle');
   say('hi');
   const state = getState();
   const stats = getStats();
   if (state && 'state' in state) console.log(state.state);
   if (stats && 'petClicks' in stats) console.log(stats.petClicks);
   destroy();
   `,
);
await execFileAsync(
  join(root, 'node_modules/.bin/tsc'),
  [
    '--noEmit',
    '--strict',
    '--skipLibCheck',
    '--module',
    'esnext',
    '--moduleResolution',
    'bundler',
    '--target',
    'es2022',
    'consumer.ts',
  ],
  { cwd: consumer, env },
);
ok('consumer.ts typechecks against the bundled declarations');

step('Chromium: the tarball IIFE starts the bundled pet');
await writeFile(
  join(consumer, 'index.html'),
  `<!doctype html><meta charset="utf-8"><title>consumer</title>
   <script src="./node_modules/page-pet/dist/page-pet.slim.min.js"></script>
   <script>PagePet.init({ pet: 'default-cat' });</script>`,
);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  try {
    const path = normalize(join(consumer, decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)));
    if (!path.startsWith(consumer)) throw new Error('escape');
    const data = await readFile(path);
    res.writeHead(200, { 'Content-Type': MIME[extname(path)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { port } = server.address();
const browser = await chromium.launch({
  executablePath: existsSync(LOCAL_CHROME) ? LOCAL_CHROME : undefined,
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${port}/index.html`);
  await page.waitForFunction(
    () =>
      document.querySelector('web-pet')?.shadowRoot?.querySelector('[data-page-pet-hit]') != null,
    null,
    { timeout: 15_000 },
  );
  const state = await page.evaluate(() => window.PagePet.getState());
  if (!state) throw new Error('pet did not report state');
  if (errors.length > 0) throw new Error(`page errors: ${errors.join('; ')}`);
  ok(`pet running from the tarball alone (state: ${state.state})`);
} finally {
  await browser.close();
  server.close();
}

console.log('\nconsumer test: all steps passed');
