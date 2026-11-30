import { copyFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// Scroll physics + semantic sensing, end to end in a real browser
// against tests/e2e/fixtures/scroll-semantics.html:
//  1. a fast scroll slides and tilts the pet on its platform, and the
//     pet is still standing on the platform afterwards;
//  2. a 'play' event on the fixture video sends the pet to a viewing
//     spot below the video (on the platform), where it stays watching;
//  3. submitting the fixture form makes the pet celebrate and cast.
// Requires a fresh build: run via `pnpm test:e2e` (which builds first).

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const FIXTURE = '/tests/e2e/fixtures/scroll-semantics.html';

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

/** Width of the painted sprite's bounding box on the overlay canvas. */
function spriteWidth(page: import('@playwright/test').Page): Promise<number> {
  return page.evaluate(() => {
    const host = document.querySelector('web-pet');
    const cv = host?.shadowRoot?.querySelector('canvas');
    if (!cv) return 0;
    const ctx = cv.getContext('2d');
    if (!ctx) return 0;
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let minX = Infinity;
    let maxX = -Infinity;
    for (let y = 0; y < cv.height; y++) {
      for (let x = 0; x < cv.width; x++) {
        if (d[(y * cv.width + x) * 4 + 3] > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    const dpr = window.devicePixelRatio || 1;
    return maxX >= minX ? (maxX - minX + 1) / dpr : 0;
  });
}

test('fast scroll slides and tilts the pet on its platform', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(FIXTURE);
  await waitForPet(page);

  const platform = await page.locator('#platform').boundingBox();
  expect(platform).not.toBeNull();
  const platformTop = platform!.y;
  const platformCenterX = platform!.x + platform!.width / 2;

  // Drop the pet onto the platform (same drag as the platform spec).
  const start = await hitBox(page);
  expect(start).not.toBeNull();
  await page.mouse.move(start!.x + start!.width / 2, start!.y + start!.height / 2);
  await page.mouse.down();
  await page.mouse.move(platformCenterX, platformTop - 90, { steps: 24 });
  await page.waitForTimeout(350);
  await page.mouse.up();
  await expect
    .poll(
      async () => {
        const box = await hitBox(page);
        return box ? Math.abs(box.y + box.height - platformTop) : Number.NaN;
      },
      { timeout: 10_000, intervals: [100] },
    )
    .toBeLessThanOrEqual(4);

  // Freeze autonomous decisions for a few seconds so the measurements
  // below reflect scroll physics, not a stroll.
  await page.evaluate(() => {
    (window as unknown as { PagePet: { do(a: string): void } }).PagePet.do('idle');
  });
  await page.waitForTimeout(300);

  // Baseline: upright sprite width (max over a few idle frames) and x.
  let baselineWidth = 0;
  for (let i = 0; i < 6; i++) {
    baselineWidth = Math.max(baselineWidth, await spriteWidth(page));
    await page.waitForTimeout(60);
  }
  expect(baselineWidth).toBeGreaterThan(50);
  const before = await hitBox(page);
  expect(before).not.toBeNull();

  // Four fast wheel bursts (~400 px total), sampling throughout.
  await page.mouse.move(500, 200);
  let maxWidth = baselineWidth;
  let maxDeltaX = 0;
  let shotTaken = false;
  const sample = async (): Promise<void> => {
    maxWidth = Math.max(maxWidth, await spriteWidth(page));
    const box = await hitBox(page);
    if (box) maxDeltaX = Math.max(maxDeltaX, Math.abs(box.x - before!.x));
  };
  for (let burst = 0; burst < 4; burst++) {
    await page.mouse.wheel(0, 100);
    for (let i = 0; i < 3; i++) {
      await sample();
      await page.waitForTimeout(50);
    }
    if (!shotTaken) {
      shotTaken = true;
      const shot = testInfo.outputPath('pet-scroll-tilt.png');
      await page.screenshot({ path: shot });
      await copyFile(shot, '/tmp/pet-scroll-tilt.png');
    }
  }
  for (let i = 0; i < 6; i++) {
    await sample();
    await page.waitForTimeout(60);
  }

  // The tilt widens the painted sprite and/or the slide moves the pet.
  expect(maxWidth - baselineWidth >= 6 || maxDeltaX >= 8).toBe(true);

  // After the scroll settles the pet is still standing on the platform
  // (which has moved up with the page).
  await page.waitForTimeout(1000);
  const platformAfter = await page.locator('#platform').boundingBox();
  expect(platformAfter).not.toBeNull();
  expect(platformAfter!.y).toBeLessThan(platformTop - 150); // the page really scrolled
  const settled = await hitBox(page);
  expect(settled).not.toBeNull();
  expect(Math.abs(settled!.y + settled!.height - platformAfter!.y)).toBeLessThanOrEqual(5);

  expect(pageErrors).toEqual([]);
});

test('pet goes to watch when the video starts playing', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(FIXTURE);
  await waitForPet(page);

  const video = await page.locator('#vid').boundingBox();
  expect(video).not.toBeNull();
  const videoCenterX = video!.x + video!.width / 2;
  const platform = await page.locator('#platform').boundingBox();
  expect(platform).not.toBeNull();

  await page.evaluate(() => {
    document.querySelector('#vid')?.dispatchEvent(new Event('play'));
  });

  // The viewing spot is on the platform below the video: the pet ends
  // up standing on the platform's top edge, near the video's center.
  await expect
    .poll(
      async () => {
        const box = await hitBox(page);
        if (!box) return false;
        const bottomOk = Math.abs(box.y + box.height - platform!.y) <= 5;
        const centerX = box.x + box.width / 2;
        return bottomOk && Math.abs(centerX - videoCenterX) <= 90;
      },
      { timeout: 25_000, intervals: [250] },
    )
    .toBe(true);

  const shot = testInfo.outputPath('pet-video-watch.png');
  await page.screenshot({ path: shot });
  await copyFile(shot, '/tmp/pet-video-watch.png');

  expect(pageErrors).toEqual([]);
});

test('pet celebrates and casts when a form is submitted', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(FIXTURE);
  await waitForPet(page);

  // Bring the form into the sensed window and let the pet settle.
  await page.evaluate(() => window.scrollTo(0, 1600));
  await page.waitForTimeout(1500);

  const status = (): Promise<string | null> =>
    page.evaluate(() => document.querySelector('#skill-status')?.textContent ?? null);
  const castHappened = async (): Promise<boolean> => {
    try {
      await expect
        .poll(async () => (await status()) === 'Last skill: sparkle', {
          timeout: 2_000,
          intervals: [200],
        })
        .toBe(true);
      return true;
    } catch {
      return false;
    }
  };

  // Dispatch submit (the fixture prevents navigation); retry a couple
  // of times in case the pet was mid-fall on the first attempt.
  let cast = false;
  for (let attempt = 0; attempt < 3 && !cast; attempt++) {
    await page.evaluate(() => {
      document
        .querySelector('#pay-form')
        ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    cast = await castHappened();
  }
  expect(cast).toBe(true);
  expect(pageErrors).toEqual([]);
});
