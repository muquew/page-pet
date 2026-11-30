import { copyFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// Host-completion acceptance, end to end in a real browser:
// 1. the lazily loaded config panel opens, a forbidden zone is drawn
//    with the mouse and shows up in the exported init config;
// 2. interaction stats count a real click on the pet and an API skill
//    cast, and persist to localStorage on destroy (persistStats);
// 3. PRIVACY FLOOR: after the engine has loaded, a scripted session
//    (clicks, casts, panel open/close) produces zero network requests.
// Requires a fresh build: run via `pnpm test:e2e` (which builds first).

interface StatsShape {
  petClicks: number;
  drags: number;
  skillsCast: Record<string, number>;
  sessionActiveMs: number;
}

interface PagePetApi {
  getStats(): StatsShape | null;
  getState(): { state: string } | null;
  do(action: string): void;
  say(text: string): void;
  destroy(): void;
  openConfigPanel(): Promise<void>;
  closeConfigPanel(): void;
}

async function waitForPet(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const host = document.querySelector('web-pet');
    return Boolean(host?.shadowRoot?.querySelector('[data-page-pet-hit]'));
  });
}

async function hitBoxCenter(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() => {
    const host = document.querySelector('web-pet');
    const hit = host?.shadowRoot?.querySelector('[data-page-pet-hit]');
    if (!hit) throw new Error('pet hit box missing');
    const rect = hit.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
}

test('config panel: draw a forbidden zone and export it', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/tests/e2e/fixtures/panel.html');
  await waitForPet(page);

  // The panel is off by default: no panel DOM until opened.
  await expect(page.locator('.page-pet-panel')).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { PagePet: PagePetApi }).PagePet.openConfigPanel());
  await expect(page.locator('.page-pet-panel')).toHaveCount(1);

  // Enter draw mode and drag a rectangle on the page.
  await page.getByRole('button', { name: /圈选禁区/ }).click();
  await expect(page.locator('.page-pet-panel-draw-layer')).toHaveCount(1);
  await page.mouse.move(120, 110);
  await page.mouse.down();
  await page.mouse.move(420, 320, { steps: 8 });
  await page.mouse.up();

  // The zone renders as an overlay and lands in the session config.
  await expect(page.locator('.page-pet-panel-zones .pp-zone')).toHaveCount(1);
  await page.getByRole('button', { name: /圈选禁区/ }).click(); // leave draw mode
  await expect(page.locator('.page-pet-panel-draw-layer')).toHaveCount(0);

  // The exported init config reproduces the zone.
  await page.getByRole('button', { name: '导出配置' }).click();
  const exported = await page.locator('.page-pet-panel textarea.pp-json').inputValue();
  const parsed = JSON.parse(exported) as { forbiddenZones?: unknown };
  expect(parsed.forbiddenZones).toEqual([{ x: 120, y: 110, width: 300, height: 210 }]);

  const shot = testInfo.outputPath('pet-config-panel.png');
  await page.screenshot({ path: shot });
  await copyFile(shot, '/tmp/pet-config-panel.png');

  // Closing removes every trace.
  await page.evaluate(() => (window as unknown as { PagePet: PagePetApi }).PagePet.closeConfigPanel());
  await expect(page.locator('.page-pet-panel')).toHaveCount(0);
  await expect(page.locator('.page-pet-panel-zones')).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test('stats count interactions and persist on destroy', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/panel.html');
  await waitForPet(page);

  // Before any interaction the counters are zero.
  const initial = await page.evaluate(() => (window as unknown as { PagePet: PagePetApi }).PagePet.getStats());
  expect(initial).toMatchObject({ petClicks: 0, skillsCast: {} });

  // A real click on the pet counts as a pet click.
  const center = await hitBoxCenter(page);
  await page.mouse.click(center.x, center.y);
  await page.waitForFunction(() => {
    const api = (window as unknown as { PagePet: PagePetApi }).PagePet;
    return (api.getStats()?.petClicks ?? 0) >= 1;
  });

  // A drag counts as a drag.
  const from = await hitBoxCenter(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 120, from.y - 60, { steps: 10 });
  await page.mouse.up();
  await page.waitForFunction(() => {
    const api = (window as unknown as { PagePet: PagePetApi }).PagePet;
    return (api.getStats()?.drags ?? 0) >= 1;
  });

  // An API cast counts per skill id once the pet is castable again.
  await page.waitForFunction(() => {
    const api = (window as unknown as { PagePet: PagePetApi }).PagePet;
    const state = api.getState()?.state;
    return state !== undefined && state !== null && !['dragged', 'fall', 'climb'].includes(state);
  });
  await page.evaluate(() => (window as unknown as { PagePet: PagePetApi }).PagePet.do('skill:sparkle'));
  await page.waitForFunction(() => {
    const api = (window as unknown as { PagePet: PagePetApi }).PagePet;
    return (api.getStats()?.skillsCast?.sparkle ?? 0) >= 1;
  });

  // Active time accrues while the page is visible.
  const activeMs = await page.evaluate(() => (window as unknown as { PagePet: PagePetApi }).PagePet.getStats()?.sessionActiveMs ?? 0);
  expect(activeMs).toBeGreaterThan(0);

  // destroy() persists the counters (the fixture opted in).
  await page.evaluate(() => (window as unknown as { PagePet: PagePetApi }).PagePet.destroy());
  const stored = await page.evaluate(() => {
    const key = Object.keys(window.localStorage).find((k) => k.startsWith('page-pet:stats:'));
    return key ? window.localStorage.getItem(key) : null;
  });
  expect(stored).not.toBeNull();
  const parsed = JSON.parse(stored as string) as { petClicks: number; skillsCast: object };
  expect(parsed.petClicks).toBeGreaterThanOrEqual(1);
  expect(parsed.skillsCast).toMatchObject({ sparkle: 1 });
});

test('privacy floor: zero outbound requests after engine load', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/panel.html');
  await waitForPet(page);

  // Instrument ALL network traffic from this point on.
  const requests: string[] = [];
  await page.route('**/*', (route) => {
    requests.push(route.request().url());
    void route.continue();
  });

  // A scripted interaction session: click the pet, cast, open and
  // close the panel, read stats, wait a beat.
  const center = await hitBoxCenter(page);
  await page.mouse.click(center.x, center.y);
  await page.evaluate(() => {
    const api = (window as unknown as { PagePet: PagePetApi }).PagePet;
    api.do('skill:sparkle');
    api.say('你好');
  });
  await page.evaluate(() => (window as unknown as { PagePet: PagePetApi }).PagePet.openConfigPanel());
  await expect(page.locator('.page-pet-panel')).toHaveCount(1);
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    const api = (window as unknown as { PagePet: PagePetApi }).PagePet;
    api.getStats();
    api.closeConfigPanel();
  });
  await page.waitForTimeout(300);

  expect(requests).toEqual([]);
});
