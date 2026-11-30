import { copyFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// The P2 acceptance linkage, end to end in a real browser: the demo's
// "checkout success" button calls PagePet.do('skill:sparkle') and
// PagePet.say(...); the pet must cast (the demo's on('skill') listener
// records it), show the speech bubble, and burst star particles —
// screenshotted inside the particle window.
// Requires a fresh build: run via `pnpm test:e2e` (which builds first).

test('checkout success makes the pet cast sparkle and speak', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/examples/demo.html');

  // Wait until the runtime is up: the pet's hit box exists.
  await page.waitForFunction(() => {
    const host = document.querySelector('web-pet');
    return Boolean(host?.shadowRoot?.querySelector('[data-page-pet-hit]'));
  });

  await page.click('#btn-checkout');

  // Screenshot first, while the particle burst (≤1.4 s) and the skill
  // pose (900 ms) are still on screen.
  const shot = testInfo.outputPath('pet-skill-sparkle.png');
  await page.screenshot({ path: shot });
  await copyFile(shot, '/tmp/pet-skill-sparkle.png');

  // The demo's PagePet.on('skill') listener recorded the cast.
  await expect(page.locator('#skill-status')).toHaveText('Last skill: sparkle');

  // The speech bubble shows the say() text inside the shadow DOM.
  const bubbleText = await page.evaluate(() => {
    const host = document.querySelector('web-pet');
    const bubble = host?.shadowRoot?.querySelector('[data-page-pet-bubble]');
    return bubble?.textContent ?? null;
  });
  expect(bubbleText).toContain('支付成功');

  expect(pageErrors).toEqual([]);
});
