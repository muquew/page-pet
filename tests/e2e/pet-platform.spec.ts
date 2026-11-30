import { copyFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// The P1 acceptance behavior, end to end in a real browser: drag the
// pet over the demo card, let go, and it must land on the card's top
// edge (sensed automatically) instead of falling to the viewport floor.
// Requires a fresh build: run via `pnpm test:e2e` (which builds first).

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

test('pet lands and stands on the demo card top edge', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/examples/demo.html');

  // Wait until the runtime is up: the pet's hit box exists in the
  // overlay's shadow DOM.
  await page.waitForFunction(() => {
    const host = document.querySelector('web-pet');
    return Boolean(host?.shadowRoot?.querySelector('[data-page-pet-hit]'));
  });

  const hitBox = (): Promise<Box | null> =>
    page.evaluate(() => {
      const host = document.querySelector('web-pet');
      const hit = host?.shadowRoot?.querySelector('[data-page-pet-hit]');
      if (!hit) return null;
      const r = hit.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });

  const card = await page.locator('.card').boundingBox();
  expect(card).not.toBeNull();
  const cardTop = card!.y;
  const cardCenterX = card!.x + card!.width / 2;

  const start = await hitBox();
  expect(start).not.toBeNull();
  // Sanity: the pet starts down at the viewport floor, not on the card.
  expect(Math.abs(start!.y + start!.height - 700)).toBeLessThanOrEqual(4);

  // Drag the pet above the card, hold still so the release is gentle,
  // then let go: it should drop onto the card top.
  await page.mouse.move(start!.x + start!.width / 2, start!.y + start!.height / 2);
  await page.mouse.down();
  await page.mouse.move(cardCenterX, cardTop - 90, { steps: 24 });
  await page.waitForTimeout(350);
  await page.mouse.up();

  // The pet lands (fall → react) and then stands/walks on the card: its
  // hit-box bottom stays glued to the card's top edge throughout.
  await expect
    .poll(
      async () => {
        const box = await hitBox();
        if (!box) return Number.NaN;
        return Math.abs(box.y + box.height - cardTop);
      },
      { timeout: 10_000, intervals: [100] },
    )
    .toBeLessThanOrEqual(4);

  const shot = testInfo.outputPath('pet-on-card.png');
  await page.screenshot({ path: shot });
  await copyFile(shot, '/tmp/pet-on-card.png');

  expect(pageErrors).toEqual([]);
});
