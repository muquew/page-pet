import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Hosted edition (docs/DISTRIBUTION.md): the reference loader in
 * examples/hosted fetches a remote JSON config and merges it over
 * inline defaults. Live config must change the pet observably; a
 * dead or invalid config must fall back silently with the pet
 * still appearing.
 */

const PAGE = '/examples/hosted/index.html';

interface HostedState {
  personality: { activity: number; sleepiness: number };
  hitWidth: number;
}

async function readPet(page: Page): Promise<HostedState | null> {
  return page.evaluate(() => {
    const api = (
      window as unknown as {
        PagePet: {
          getState: () => {
            personality: { activity: number; sleepiness: number };
          } | null;
        };
      }
    ).PagePet;
    const state = api.getState();
    const hit = document
      .querySelector('web-pet')
      ?.shadowRoot?.querySelector('[data-page-pet-hit]');
    if (!state || !hit) return null;
    return { personality: state.personality, hitWidth: hit.getBoundingClientRect().width };
  });
}

test('remote config applies: lazy personality at 1.5x scale', async ({ page }) => {
  await page.goto(PAGE);
  await expect.poll(() => readPet(page), { timeout: 20_000 }).not.toBeNull();
  const pet = (await readPet(page))!;
  // config.json: personality 'lazy' (sleepiness 0.9, activity 0.2), scale 1.5.
  expect(pet.personality.sleepiness).toBeCloseTo(0.9);
  expect(pet.personality.activity).toBeCloseTo(0.2);
  expect(pet.hitWidth).toBeCloseTo(96 * 1.5, 0);
});

test('missing remote config falls back silently; the pet still appears', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${PAGE}?config=missing-config.json`);
  await expect.poll(() => readPet(page), { timeout: 20_000 }).not.toBeNull();
  const pet = (await readPet(page))!;
  // Inline defaults: calm baseline personality, scale 1.
  expect(pet.personality.sleepiness).toBeCloseTo(0.5);
  expect(pet.hitWidth).toBeCloseTo(96, 0);
  expect(errors).toEqual([]);
});

test('non-JSON remote config falls back silently too', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // index.html itself is served as the "config": res.json() must fail
  // and the loader must fall back.
  await page.goto(`${PAGE}?config=index.html`);
  await expect.poll(() => readPet(page), { timeout: 20_000 }).not.toBeNull();
  const pet = (await readPet(page))!;
  expect(pet.personality.sleepiness).toBeCloseTo(0.5);
  expect(errors).toEqual([]);
});
