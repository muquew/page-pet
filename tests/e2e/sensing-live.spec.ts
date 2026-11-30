import { copyFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// Sensing closing checks (docs/ROADMAP.md block 1): live page changes
// — SPA route swaps, modal popups, lazy-loaded content — are tracked
// by the geometry table; same-origin iframe content is sensed in top
// document space; a <canvas> region is a platform by its box.
// Requires a fresh build: run via `pnpm test:e2e` (which builds first).

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function waitForPet(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const host = document.querySelector('web-pet');
    return Boolean(host?.shadowRoot?.querySelector('[data-page-pet-hit]'));
  });
}

function hitBox(page: Page): Promise<Box | null> {
  return page.evaluate(() => {
    const host = document.querySelector('web-pet');
    const hit = host?.shadowRoot?.querySelector('[data-page-pet-hit]');
    if (!hit) return null;
    const r = hit.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
}

/**
 * Drag the pet so it hovers just above (x, topY), then drop it. The
 * hover point stays inside the viewport even for platforms near the
 * top edge (a drop from off-screen lands the pet on whatever is at
 * the top of the page instead).
 */
async function dragPetAbove(page: Page, x: number, topY: number): Promise<void> {
  const start = await hitBox(page);
  expect(start).not.toBeNull();
  await page.mouse.move(start!.x + start!.width / 2, start!.y + start!.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, Math.max(8, topY - 60), { steps: 24 });
  await page.waitForTimeout(350);
  await page.mouse.up();
}

/**
 * Poll until the pet's hit-box bottom rests on the given viewport y
 * for several consecutive samples (~0.4 s of continuous contact). A
 * pet merely passing through that height — falling or climbing past —
 * crosses the ±4 px band in one or two samples and never counts; a
 * standing/walking pet stays glued (its animation bob is sub-sample).
 * The pet may still wander off afterwards: standing is a capability
 * check, not a promise the pet stays.
 */
async function expectStandingOn(page: Page, top: number, timeout = 10_000): Promise<void> {
  let glued = 0;
  await expect
    .poll(
      async () => {
        const box = await hitBox(page);
        const on = box ? Math.abs(box.y + box.height - top) <= 4 : false;
        glued = on ? glued + 1 : 0;
        return glued >= 4;
      },
      { timeout, intervals: [100] },
    )
    .toBe(true);
}

test('SPA route change: pet leaves the vanished platform and stands on the new route', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/tests/e2e/fixtures/spa.html');
  await waitForPet(page);

  const cardA = await page.locator('#card-a').boundingBox();
  expect(cardA).not.toBeNull();
  await dragPetAbove(page, cardA!.x + cardA!.width / 2, cardA!.y);
  await expectStandingOn(page, cardA!.y);

  // Navigate: route A's card is removed from the document entirely.
  const swappedAt = Date.now();
  await page.click('#goto-b');
  await expect(page.locator('#card-b')).toBeVisible();

  // The pet must not float where its platform was: it leaves the old
  // top edge promptly (observer + 150 ms debounce by design).
  let leftAt = Number.POSITIVE_INFINITY;
  await expect
    .poll(
      async () => {
        const box = await hitBox(page);
        if (!box) return false;
        const off = Math.abs(box.y + box.height - cardA!.y) > 40;
        if (off && leftAt === Number.POSITIVE_INFINITY) leftAt = Date.now();
        return off;
      },
      { timeout: 8_000, intervals: [50] },
    )
    .toBe(true);
  expect(leftAt - swappedAt).toBeLessThan(3_000);

  // …and settles somewhere real: the floor or the new route's card.
  const cardB = await page.locator('#card-b').boundingBox();
  expect(cardB).not.toBeNull();
  await expect
    .poll(
      async () => {
        const box = await hitBox(page);
        if (!box) return false;
        const bottom = box.y + box.height;
        return Math.abs(bottom - 700) <= 4 || Math.abs(bottom - cardB!.y) <= 4;
      },
      { timeout: 10_000, intervals: [100] },
    )
    .toBe(true);

  // The new route's geometry is live: the pet can stand on card B.
  await dragPetAbove(page, cardB!.x + cardB!.width / 2, cardB!.y);
  await expectStandingOn(page, cardB!.y);
  expect(pageErrors).toEqual([]);
});

test('modal popup: pet stands on the dialog top edge and falls when it closes', async ({
  page,
}, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/tests/e2e/fixtures/modal.html');
  await waitForPet(page);

  await page.click('#open-modal');
  const modal = await page.locator('#modal').boundingBox();
  expect(modal).not.toBeNull();

  await dragPetAbove(page, modal!.x + modal!.width / 2, modal!.y);
  await expectStandingOn(page, modal!.y);

  const shot = testInfo.outputPath('pet-modal-stand.png');
  await page.screenshot({ path: shot });
  await copyFile(shot, '/tmp/pet-modal-stand.png');

  // Closing the dialog removes the pet's platform: it falls to the floor.
  await page.click('#close-modal');
  await expectStandingOn(page, 700);
  expect(pageErrors).toEqual([]);
});

test('lazy-loaded content is discovered and standable', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/tests/e2e/fixtures/lazy.html');
  await waitForPet(page);
  await expect(page.locator('#lazy-card')).toHaveCount(0);

  // Scroll to the bottom: the fixture injects the card near the anchor.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.locator('#lazy-card')).toHaveCount(1, { timeout: 5_000 });

  const card = await page.locator('#lazy-card').boundingBox();
  expect(card).not.toBeNull();
  await dragPetAbove(page, card!.x + card!.width / 2, card!.y);
  await expectStandingOn(page, card!.y);
  expect(pageErrors).toEqual([]);
});

test('same-origin iframe: pet stands on a card inside the frame; cross-origin frame skipped', async ({
  page,
}, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/tests/e2e/fixtures/iframe.html');
  await waitForPet(page);

  // Wait for the inner document and compute the inner card's top edge
  // in top-viewport coordinates (frame origin + border + inner rect).
  const geo = await page.evaluate(async () => {
    const frame = document.getElementById('frame') as HTMLIFrameElement;
    for (let i = 0; i < 50; i++) {
      const card = frame.contentDocument?.getElementById('inner-card');
      if (card) {
        const fr = frame.getBoundingClientRect();
        const ir = card.getBoundingClientRect();
        return {
          top: fr.top + frame.clientTop + ir.top,
          centerX: fr.left + frame.clientLeft + ir.left + ir.width / 2,
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return null;
  });
  expect(geo).not.toBeNull();

  await dragPetAbove(page, geo!.centerX, geo!.top);
  await expectStandingOn(page, geo!.top);

  // The sprite is really painted there: opaque pixels on the overlay
  // canvas in a band just above the inner card's top edge.
  const box = await hitBox(page);
  expect(box).not.toBeNull();
  const opaque = await page.evaluate(
    ({ cx, top }) => {
      const host = document.querySelector('web-pet');
      const canvas = host?.shadowRoot?.querySelector('canvas');
      if (!canvas) return 0;
      const ctx = canvas.getContext('2d');
      if (!ctx) return 0;
      const x0 = Math.max(0, Math.floor(cx - 30));
      const y0 = Math.max(0, Math.floor(top - 60));
      const data = ctx.getImageData(x0, y0, 60, 55).data;
      let count = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) count += 1;
      return count;
    },
    { cx: box!.x + box!.width / 2, top: geo!.top },
  );
  expect(opaque).toBeGreaterThan(50);

  const shot = testInfo.outputPath('pet-iframe-stand.png');
  await page.screenshot({ path: shot });
  await copyFile(shot, '/tmp/pet-iframe-stand.png');

  // The cross-origin frame produced no errors and the pet still works.
  expect(pageErrors).toEqual([]);
});

test('canvas region is a platform by its box', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/tests/e2e/fixtures/canvas.html');
  await waitForPet(page);

  const canvas = await page.locator('#game').boundingBox();
  expect(canvas).not.toBeNull();
  await dragPetAbove(page, canvas!.x + canvas!.width / 2, canvas!.y);
  await expectStandingOn(page, canvas!.y);
  expect(pageErrors).toEqual([]);
});
