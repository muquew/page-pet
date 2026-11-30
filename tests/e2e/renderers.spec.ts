import { expect, test } from '@playwright/test';
import { copyFileSync } from 'node:fs';

/**
 * Renderer tiers in a real browser: the vector cat (SVG strips
 * rasterized at load + procedural life) and the puppet cat (layered
 * images composed per frame) run side by side in one multi-pet
 * session; the live2d cat with an unreachable Cubism Core must fall
 * back to not starting while the page and the other pet stay healthy.
 */

interface PetGlobal {
  PagePet: {
    getState: () => { pets: Array<{ petId: string; state: string }> };
  };
}

test('vector cat and puppet cat both paint in one session', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  await page.goto('/tests/e2e/fixtures/renderers.html');

  const hitBoxes = page.locator('[data-page-pet-hit]');
  await expect(hitBoxes).toHaveCount(2);

  // Both pets report in, in config order.
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as PetGlobal).PagePet.getState().pets.map((p) => p.petId)),
    )
    .toEqual(['vector-cat', 'puppet-cat']);

  // Let both pets settle onto the floor, then scan the canvas pixels
  // inside each hit box: a painted pet leaves plenty of opaque pixels.
  await page.waitForTimeout(1500);
  const painted = await page.evaluate(() => {
    const host = document.querySelector('web-pet');
    const canvas = host?.shadowRoot?.querySelector('canvas');
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const boxes = [...(host?.shadowRoot?.querySelectorAll('[data-page-pet-hit]') ?? [])].map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    return boxes.map((box) => {
      const data = ctx.getImageData(
        Math.max(0, Math.floor(box.x)),
        Math.max(0, Math.floor(box.y)),
        Math.min(canvas.width, Math.ceil(box.width)),
        Math.min(canvas.height, Math.ceil(box.height)),
      ).data;
      let alpha = 0;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 0) alpha++;
      }
      return alpha;
    });
  });
  expect(painted).not.toBeNull();
  expect(painted![0]).toBeGreaterThan(200); // vector cat
  expect(painted![1]).toBeGreaterThan(200); // puppet cat
  expect(pageErrors).toEqual([]);

  const shot = testInfo.outputPath('pet-renderers.png');
  await page.screenshot({ path: shot });
  copyFileSync(shot, '/tmp/pet-renderers.png');
});

test('live2d pet with an unreachable core is skipped; the sprite pet still runs', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  await page.goto('/tests/e2e/fixtures/live2d.html');

  // Only the sprite cat ever appears: the live2d pet is skipped.
  const hitBoxes = page.locator('[data-page-pet-hit]');
  await expect(hitBoxes).toHaveCount(1);
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as PetGlobal).PagePet.getState().pets.map((p) => p.petId)),
    )
    .toEqual(['default-cat']);

  // The page itself is healthy and the surviving pet paints.
  await page.waitForTimeout(800);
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
});
