import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// Business-linkage templates acceptance: each templates/*.html page
// runs against the built engine with the default cat, and its primary
// business event produces the pet's documented observable response
// (a skill event recorded by the page, a speech bubble, or the pet
// heading over to the relevant element).
// Requires a fresh build: run via `pnpm test:e2e` (which builds first).

interface PagePetApi {
  getState(): { state: string } | null;
  do(action: string): void;
}

async function waitForPet(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const host = document.querySelector('web-pet');
    return Boolean(host?.shadowRoot?.querySelector('[data-page-pet-hit]'));
  });
}

async function waitForBubble(page: Page, text: string): Promise<void> {
  await page.waitForFunction(
    (expected) => {
      const host = document.querySelector('web-pet');
      const bubble = host?.shadowRoot?.querySelector('[data-page-pet-bubble]');
      return (bubble?.textContent ?? '').includes(expected);
    },
    text,
    { timeout: 10_000 },
  );
}

/** Wait until the pet is grounded and able to cast (not held/airborne). */
async function waitForCastable(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const api = (window as unknown as { PagePet: PagePetApi }).PagePet;
      const state = api.getState()?.state;
      return (
        state !== undefined &&
        state !== null &&
        !['dragged', 'fall', 'climb'].includes(state)
      );
    },
    undefined,
    { timeout: 15_000 },
  );
}

/** Pin the pet into a fixed idle so a response stands out from autonomy. */
async function pinPet(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { PagePet: PagePetApi }).PagePet.do('idle'));
}

/** After pinning + triggering, the pet must break into a response. */
async function expectPetResponse(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const api = (window as unknown as { PagePet: PagePetApi }).PagePet;
      const state = api.getState()?.state;
      return state === 'walk' || state === 'run' || state === 'climb' || state === 'react';
    },
    undefined,
    { timeout: 10_000 },
  );
}

test('shop template: checkout celebrates, add-to-cart summons the pet', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await page.goto('/templates/shop.html');
  await waitForPet(page);

  await waitForCastable(page);
  await page.click('#checkout');
  await expect(page.locator('#pet-status')).toContainText('sparkle', { timeout: 10_000 });
  await waitForBubble(page, '支付成功');

  await pinPet(page);
  await page.click('#add-to-cart');
  await expect(page.locator('#cart-count')).toHaveText('1');
  await expectPetResponse(page);
  expect(pageErrors).toEqual([]);
});

test('blog template: finishing the article celebrates, commenting too', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await page.goto('/templates/blog.html');
  await waitForPet(page);

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await waitForBubble(page, '读完啦');

  await waitForCastable(page);
  await page.fill('#comment-text', '写得真好');
  await page.click('#comment-form button[type="submit"]');
  await expect(page.locator('#pet-status')).toContainText('sparkle', { timeout: 10_000 });
  await expect(page.locator('.comment')).toHaveCount(1);
  expect(pageErrors).toEqual([]);
});

test('docs template: search leads the pet to the first result, copy confirms', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await page.goto('/templates/docs.html');
  await waitForPet(page);

  await page.fill('#search-input', '安装');
  // The template nudges the pet 350 ms after rendering results; pin
  // the pet first so its response is unmistakably the nudge's doing.
  await pinPet(page);
  await page.click('#search-form button[type="submit"]');
  await expect(page.locator('.result')).toHaveCount(3);
  await expectPetResponse(page);

  await page.click('#copy-code');
  await waitForBubble(page, '代码已复制');
  expect(pageErrors).toEqual([]);
});

test('admin template: completing a task celebrates, an error summons the pet', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await page.goto('/templates/admin.html');
  await waitForPet(page);

  await waitForCastable(page);
  await page.check('#task-1');
  await expect(page.locator('#pet-status')).toContainText('blossom', { timeout: 10_000 });

  await page.click('#simulate-error');
  await expect(page.locator('#error-toast')).toHaveCount(1);
  // Pin before the template's delayed nudge (+350 ms) fires.
  await pinPet(page);
  await expectPetResponse(page);
  await waitForBubble(page, '好像出错了');
  expect(pageErrors).toEqual([]);
});
