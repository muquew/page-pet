import { copyFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// Personality / mood / energy, end to end in a real browser against
// tests/e2e/fixtures/vitals.html (pet summoned with personality
// 'lazy'):
//  1. getState() reports the lazy parameters and full meters;
//  2. clicking the pet raises its mood;
//  3. repeatedly ordering it to run drains its energy, and once the
//     tank is low the decision bias puts it to sleep on its own.
// Requires a fresh build: run via `pnpm test:e2e` (which builds first).

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PetState {
  state: string;
  mood: number;
  energy: number;
  personality: {
    activity: number;
    curiosity: number;
    sleepiness: number;
    bravery: number;
  };
}

const FIXTURE = '/tests/e2e/fixtures/vitals.html';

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

function petState(page: import('@playwright/test').Page): Promise<PetState | null> {
  return page.evaluate(() => {
    const pet = (
      window as unknown as { PagePet?: { getState(): PetState | null } }
    ).PagePet;
    return pet ? pet.getState() : null;
  });
}

function petDo(page: import('@playwright/test').Page, action: string): Promise<void> {
  return page.evaluate((a) => {
    (window as unknown as { PagePet: { do(x: string): void } }).PagePet.do(a);
  }, action);
}

test('lazy pet: getState, click mood boost, energy drain into sleep', async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(FIXTURE);
  await waitForPet(page);

  // 1. getState: lazy parameters, meters at their starting readings.
  const initial = await petState(page);
  expect(initial).not.toBeNull();
  expect(initial!.personality).toEqual({
    activity: 0.2,
    curiosity: 0.3,
    sleepiness: 0.9,
    bravery: 0.3,
  });
  expect(initial!.energy).toBe(90);
  expect(initial!.mood).toBeGreaterThanOrEqual(65);

  // 2. Click the pet: it reacts and its mood rises.
  let clicked = false;
  for (let attempt = 0; attempt < 4 && !clicked; attempt++) {
    await petDo(page, 'idle'); // park it for a few seconds
    await page.waitForTimeout(300);
    const box = await hitBox(page);
    if (!box) continue;
    const before = await petState(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    try {
      await expect
        .poll(
          async () => {
            const s = await petState(page);
            return s !== null && before !== null && s.mood >= before.mood + 3;
          },
          { timeout: 3_000, intervals: [150] },
        )
        .toBe(true);
      clicked = true;
    } catch {
      // The pet slipped away mid-click; park it and try again.
    }
  }
  expect(clicked).toBe(true);

  // 3. Run the pet ragged: whenever it is free to take an order and
  // still has energy to burn, order another run.
  const drainDeadline = Date.now() + 150_000;
  let drained = false;
  while (Date.now() < drainDeadline) {
    const s = await petState(page);
    if (!s) break;
    if (s.energy <= 22) {
      drained = true;
      break;
    }
    if (s.state === 'idle' || s.state === 'react' || s.state === 'sleep') {
      await petDo(page, 'run');
    }
    await page.waitForTimeout(400);
  }
  expect(drained).toBe(true);

  // With the tank low, the pet puts itself to sleep without any order.
  await expect
    .poll(async () => (await petState(page))?.state, {
      timeout: 60_000,
      intervals: [500],
    })
    .toBe('sleep');

  const asleep = await petState(page);
  expect(asleep).not.toBeNull();
  expect(asleep!.energy).toBeLessThan(40);

  const shot = testInfo.outputPath('pet-lazy-sleep.png');
  await page.screenshot({ path: shot });
  await copyFile(shot, '/tmp/pet-lazy-sleep.png');

  expect(pageErrors).toEqual([]);
});
