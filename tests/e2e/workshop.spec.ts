import { expect, test } from '@playwright/test';
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';

const execFileAsync = promisify(execFile);
const root = process.cwd();
const GENERATED_PACK = join(root, 'tests/e2e/fixtures/workshop-cat');

function runValidator(target: string): Promise<{ code: number; stdout: string }> {
  return execFileAsync('node', ['tools/validate-pet/cli.ts', target], { cwd: root }).then(
    ({ stdout }) => ({ code: 0, stdout }),
    (err: { code?: number; stdout?: string }) => ({
      code: typeof err.code === 'number' ? err.code : -1,
      stdout: err.stdout ?? '',
    }),
  );
}

test.describe('validate-pet CLI', () => {
  test('exits 0 for the built-in default-cat pack', async () => {
    const { code, stdout } = await runValidator('pets/default-cat');
    expect(code).toBe(0);
    expect(stdout).toContain('result: OK');
  });

  test('exits 0 for a pack served over HTTP', async () => {
    const { code, stdout } = await runValidator('http://127.0.0.1:8931/pets/default-cat');
    expect(code).toBe(0);
    expect(stdout).toContain('result: OK');
  });

  test('exits 1 and names the problem for a broken strip width', async () => {
    const { code, stdout } = await runValidator('tests/fixtures/packs/broken-strip-width');
    expect(code).toBe(1);
    expect(stdout).toContain('not divisible by frameWidth');
    expect(stdout).toContain('result: FAILED');
  });

  test('exits 1 for a pack missing a required action', async () => {
    const { code, stdout } = await runValidator('tests/fixtures/packs/broken-missing-action');
    expect(code).toBe(1);
    expect(stdout).toContain('missing required action "fall"');
  });
});

test.describe('workshop full circle', () => {
  test.afterAll(() => {
    rmSync(GENERATED_PACK, { recursive: true, force: true });
  });

  test('one image in → validated pack out → real engine runs it', async ({ page }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    // 1. Workshop: upload the solid-background source image.
    await page.goto('/tools/workshop/index.html');
    await page.setInputFiles('#file', join(root, 'tests/e2e/fixtures/workshop-source.png'));
    await expect(page.locator('body')).toHaveAttribute('data-stage', 'loaded');

    // 2. Remove the magenta background (flood mode, default tolerance).
    await page.click('#remove-bg');
    await expect(page.locator('body')).toHaveAttribute('data-stage', 'cleaned');

    // 3. Name the pet and synthesize the action strips.
    await page.fill('#pet-id', 'workshop-cat');
    await page.fill('#pet-name', 'Workshop Cat');
    await page.click('#generate');
    await expect(page.locator('body')).toHaveAttribute('data-stage', 'generated');
    await expect(page.locator('#action-buttons button')).toHaveCount(8);
    await page.waitForTimeout(600); // let the preview play a few frames
    const workshopShot = testInfo.outputPath('pet-workshop.png');
    await page.screenshot({ path: workshopShot });
    copyFileSync(workshopShot, '/tmp/pet-workshop.png');

    // 4. Export the zip and unpack it into a served folder.
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
    const zipPath = await download.path();
    expect(zipPath).toBeTruthy();
    const entries = unzipSync(new Uint8Array(readFileSync(zipPath!)));
    const names = Object.keys(entries);
    expect(names).toContain('pet.json');
    expect(names).toContain('thumbnail.png');
    for (const action of ['idle', 'walk', 'run', 'fall', 'sleep', 'react', 'dragged', 'climb']) {
      expect(names).toContain(`sprites/${action}.webp`);
    }
    const manifest = JSON.parse(new TextDecoder().decode(entries['pet.json'])) as {
      id: string;
      frameWidth: number;
    };
    expect(manifest.id).toBe('workshop-cat');
    expect(manifest.frameWidth).toBeGreaterThan(0);

    rmSync(GENERATED_PACK, { recursive: true, force: true });
    for (const [name, bytes] of Object.entries(entries)) {
      const dest = join(GENERATED_PACK, name);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, bytes);
    }

    // 5. The standalone validator approves the generated pack.
    const { code, stdout } = await runValidator('tests/e2e/fixtures/workshop-cat');
    expect(code).toBe(0);
    expect(stdout).toContain('result: OK');

    // 6. Previewer: the real engine boots the generated pack and paints it.
    await page.goto('/tools/preview/index.html?pack=/tests/e2e/fixtures/workshop-cat');
    await expect(page.locator('body')).toHaveAttribute('data-pet-started', 'true');
    await expect(page.locator('[data-page-pet-hit]')).toHaveCount(1);
    await page.waitForTimeout(1200);
    const alpha = await page.evaluate(() => {
      const host = document.querySelector('web-pet');
      const canvas = host?.shadowRoot?.querySelector('canvas');
      const el = host?.shadowRoot?.querySelector('[data-page-pet-hit]');
      if (!canvas || !el) return 0;
      const ctx = canvas.getContext('2d');
      if (!ctx) return 0;
      const r = el.getBoundingClientRect();
      const data = ctx.getImageData(
        Math.max(0, Math.floor(r.x)),
        Math.max(0, Math.floor(r.y)),
        Math.min(canvas.width, Math.ceil(r.width)),
        Math.min(canvas.height, Math.ceil(r.height)),
      ).data;
      let count = 0;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 0) count++;
      }
      return count;
    });
    expect(alpha).toBeGreaterThan(200);
    expect(pageErrors).toEqual([]);

    const previewShot = testInfo.outputPath('pet-workshop-preview.png');
    await page.screenshot({ path: previewShot });
    copyFileSync(previewShot, '/tmp/pet-workshop-preview.png');
  });
});
