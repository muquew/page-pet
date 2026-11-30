import { copyFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// Skills-completion acceptance, end to end in a real browser: the
// thunder skill fires lightning arcs at nearby elements, and casting
// sparkle → thunder inside the combo window reports the combo id
// through the demo's on('skill') status line.
// Requires a fresh build: run via `pnpm test:e2e` (which builds first).

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function waitForPet(page: import('@playwright/test').Page): Promise<void> {
  await page.waitForFunction(() => {
    const host = document.querySelector('web-pet');
    return Boolean(host?.shadowRoot?.querySelector('[data-page-pet-hit]'));
  });
}

function hitBox(page: import('@playwright/test').Page): Promise<Box | null> {
  return page.evaluate(() => {
    const host = document.querySelector('web-pet');
    const hit = host?.shadowRoot?.querySelector('[data-page-pet-hit]');
    if (!hit) return null;
    const r = hit.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
}

/** Drag the pet up beside the button rows and let it settle. */
async function parkPetNearButtons(page: import('@playwright/test').Page): Promise<void> {
  const start = await hitBox(page);
  expect(start).not.toBeNull();
  await page.mouse.move(start!.x + start!.width / 2, start!.y + start!.height / 2);
  await page.mouse.down();
  await page.mouse.move(500, 330, { steps: 24 });
  await page.waitForTimeout(350);
  await page.mouse.up();
  // Landing + react take ~1 s; wait for the hit box to stop moving.
  await page.waitForTimeout(1300);
}

test('thunder arcs lightning at the nearby buttons', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/examples/demo.html');
  await waitForPet(page);
  await parkPetNearButtons(page);

  await page.evaluate(() => {
    (window as unknown as { PagePet: { do: (a: string) => void } }).PagePet.do('skill:thunder');
  });

  // Screenshot inside the ~450 ms arc window.
  const shot = testInfo.outputPath('pet-skill-thunder.png');
  await page.screenshot({ path: shot });
  await copyFile(shot, '/tmp/pet-skill-thunder.png');

  await expect(page.locator('#skill-status')).toHaveText('Last skill: thunder');
  expect(pageErrors).toEqual([]);
});

test('sparkle then thunder inside the window fires the storm-sparkle combo', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/examples/demo.html');
  await waitForPet(page);

  await page.evaluate(() => {
    const pet = (window as unknown as { PagePet: { do: (a: string) => void } }).PagePet;
    pet.do('skill:sparkle');
    setTimeout(() => pet.do('skill:thunder'), 250);
  });

  await expect(page.locator('#skill-status')).toHaveText('Last skill: storm-sparkle');
  expect(pageErrors).toEqual([]);
});

test('the host custom skill from init config is castable', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/examples/demo.html');
  await waitForPet(page);

  await page.click('[data-skill="cheer"]');
  await expect(page.locator('#skill-status')).toHaveText('Last skill: cheer');
  expect(pageErrors).toEqual([]);
});
