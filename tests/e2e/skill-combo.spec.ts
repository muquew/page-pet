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

/**
 * States from which the controller accepts a skill cast: grounded and
 * not dragged/falling/climbing (castSkill's own refusal set). After
 * parking, the pet may still be climbing down or falling when a fixed
 * delay expires — casting then is refused and the test flakes. Poll
 * the live state instead. The timeout is generous on purpose: under
 * full-suite CPU contention the pet's rAF clock crawls, so wall-clock
 * patience is what makes this deterministic.
 */
const CASTABLE_STATES = ['idle', 'walk', 'run', 'sleep', 'react', 'skill'];

async function waitForCastableState(page: import('@playwright/test').Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const state = await page.evaluate(
          () =>
            (
              window as unknown as { PagePet: { getState: () => { state: string } } }
            ).PagePet.getState().state,
        );
        return CASTABLE_STATES.includes(state);
      },
      { timeout: 25_000 },
    )
    .toBe(true);
}

test('thunder arcs lightning at the nearby buttons', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/examples/demo.html');
  await waitForPet(page);
  await parkPetNearButtons(page);
  await waitForCastableState(page);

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
  await waitForCastableState(page);

  // Both casts happen in ONE synchronous evaluate, recording the
  // skill events as they fire. A timed gap between the casts (an
  // earlier version of this test used setTimeout) lets the pet's own
  // autonomous casts interleave and legitimately break the chain —
  // and asserting on the demo's "last skill" status line races with
  // any later autonomous cast. The event log is the stable oracle:
  // the pair must appear adjacently as sparkle → storm-sparkle.
  await page.evaluate(() => {
    const pet = (
      window as unknown as {
        PagePet: {
          do: (a: string) => void;
          on: (e: string, cb: (skillId: string) => void) => void;
        };
        __skillLog: string[];
      }
    ).PagePet;
    const w = window as unknown as { __skillLog: string[] };
    w.__skillLog = [];
    pet.on('skill', (skillId) => w.__skillLog.push(skillId));
    pet.do('skill:sparkle');
    pet.do('skill:thunder');
  });

  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const log = (window as unknown as { __skillLog?: string[] }).__skillLog ?? [];
          return log.some((s, i) => s === 'sparkle' && log[i + 1] === 'storm-sparkle');
        }),
      { timeout: 5_000 },
    )
    .toBe(true);
  expect(pageErrors).toEqual([]);
});

test('a combo charges the result skill cooldown, not the triggering skill', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/examples/demo.html');
  await waitForPet(page);
  await waitForCastableState(page);

  const doSkill = (id: string): Promise<void> =>
    page.evaluate(
      (skillId) =>
        (window as unknown as { PagePet: { do: (a: string) => void } }).PagePet.do(
          `skill:${skillId}`,
        ),
      id,
    );
  const skillLog = (): Promise<string[]> =>
    page.evaluate(() => (window as unknown as { __skillLog?: string[] }).__skillLog ?? []);

  // Fire the combo synchronously while recording every skill event
  // (see the storm test above for why a timed gap and the demo's
  // "last skill" status line both race with autonomous casts).
  await page.evaluate(() => {
    const pet = (
      window as unknown as {
        PagePet: {
          do: (a: string) => void;
          on: (e: string, cb: (skillId: string) => void) => void;
        };
      }
    ).PagePet;
    const w = window as unknown as { __skillLog: string[] };
    w.__skillLog = [];
    pet.on('skill', (skillId) => w.__skillLog.push(skillId));
    pet.do('skill:sparkle');
    pet.do('skill:thunder');
  });
  await expect
    .poll(async () => (await skillLog()).includes('storm-sparkle'), { timeout: 5_000 })
    .toBe(true);

  // The combo charged the RESULT skill's cooldown: a direct cast of
  // storm-sparkle right away is refused — no new storm-sparkle event.
  const mark = (await skillLog()).length;
  await doSkill('storm-sparkle');
  await page.waitForTimeout(600);
  expect((await skillLog()).slice(mark)).not.toContain('storm-sparkle');

  // But thunder did NOT burn its own cooldown on the combo cast: it
  // can be cast again right away (and reports as a plain cast).
  await waitForCastableState(page);
  await doSkill('thunder');
  await expect
    .poll(async () => (await skillLog()).slice(mark).includes('thunder'), { timeout: 5_000 })
    .toBe(true);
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
