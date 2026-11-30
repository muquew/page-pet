import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// Four-page-type regression battery (docs/ROADMAP.md block 1): the
// same standard checks run against a realistic blog article page, a
// docs page with sidebar, a shop grid page and an admin table page —
// the pet starts, stands on a card-like element, reacts to (or
// approaches) a clicked button, and survives a scroll round-trip
// still functional.
// Requires a fresh build: run via `pnpm test:e2e` (which builds first).

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const PAGES = [
  { name: 'blog article', url: '/tests/e2e/fixtures/pages/blog.html' },
  { name: 'docs with sidebar', url: '/tests/e2e/fixtures/pages/docs.html' },
  { name: 'shop grid', url: '/tests/e2e/fixtures/pages/shop.html' },
  { name: 'admin table', url: '/tests/e2e/fixtures/pages/admin.html' },
] as const;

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

function petState(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const api = (window as unknown as { PagePet?: { getState(): { state: string } | null } })
      .PagePet;
    return api?.getState()?.state ?? null;
  });
}

for (const { name, url } of PAGES) {
  test(`battery: ${name}`, async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(url);
    await waitForPet(page);

    // Count pet click events for the post-scroll functionality check.
    await page.evaluate(() => {
      const w = window as unknown as {
        PagePet: { on(e: string, h: () => void): void };
        __petClicks: number;
      };
      w.__petClicks = 0;
      w.PagePet.on('click', () => {
        w.__petClicks += 1;
      });
    });

    // 1) Stands on the page's card-like platform. The drop point stays
    // inside the viewport (platforms can sit near the top edge). The
    // stand must hold for several consecutive samples (~0.4 s of
    // continuous contact): a pet falling or climbing THROUGH that
    // height crosses the ±4 px band in a sample or two, while a
    // standing pet stays glued. (It may wander off afterwards —
    // standing is a capability check, not a promise the pet stays.)
    const platform = await page.locator('[data-battery="platform"]').boundingBox();
    expect(platform).not.toBeNull();
    const start = await hitBox(page);
    expect(start).not.toBeNull();
    await page.mouse.move(start!.x + start!.width / 2, start!.y + start!.height / 2);
    await page.mouse.down();
    await page.mouse.move(platform!.x + platform!.width / 2, Math.max(8, platform!.y - 60), {
      steps: 24,
    });
    await page.waitForTimeout(350);
    await page.mouse.up();
    let glued = 0;
    await expect
      .poll(
        async () => {
          const box = await hitBox(page);
          const on = box ? Math.abs(box.y + box.height - platform!.y) <= 4 : false;
          glued = on ? glued + 1 : 0;
          return glued >= 4;
        },
        { timeout: 10_000, intervals: [100] },
      )
      .toBe(true);

    // 2) Clicking the page's button: the pet reacts or approaches it.
    const button = await page.locator('[data-battery="button"]').boundingBox();
    expect(button).not.toBeNull();
    const buttonCx = button!.x + button!.width / 2;
    const buttonCy = button!.y + button!.height / 2;
    const before = await hitBox(page);
    expect(before).not.toBeNull();
    const dist = (box: Box): number =>
      Math.hypot(box.x + box.width / 2 - buttonCx, box.y + box.height - buttonCy);
    const initialDist = dist(before!);
    await page.click('[data-battery="button"]');
    await expect
      .poll(
        async () => {
          const box = await hitBox(page);
          if (!box) return false;
          const state = await petState(page);
          return state === 'react' || dist(box) <= initialDist - 60 || dist(box) <= 150;
        },
        { timeout: 12_000, intervals: [200] },
      )
      .toBe(true);

    // 3) Scroll round-trip: the pet survives and stays functional.
    await page.evaluate(() => window.scrollTo(0, 900));
    await page.waitForTimeout(600);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(600);
    const after = await hitBox(page);
    expect(after).not.toBeNull();
    expect(await petState(page)).not.toBeNull();

    // Clicking the pet still produces its click event. (The click
    // point is clamped into the viewport: a pet caught mid-climb can
    // sit partially above the top edge, but its box still overlaps
    // the visible area.)
    await page.mouse.click(
      Math.min(996, Math.max(4, after!.x + after!.width / 2)),
      Math.min(696, Math.max(4, after!.y + after!.height / 2)),
    );
    await expect
      .poll(
        () =>
          page.evaluate(
            () => (window as unknown as { __petClicks: number }).__petClicks,
          ),
        { timeout: 5_000, intervals: [100] },
      )
      .toBeGreaterThanOrEqual(1);

    expect(pageErrors).toEqual([]);
  });
}
