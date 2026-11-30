import { copyFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// Multi-pet mode, end to end in a real browser against
// tests/e2e/fixtures/multi.html (two default cats: lively + lazy):
//  1. two hit elements, one shared canvas, both pets painted on it;
//  2. getState() returns the { pets: [...] } shape, targeted reads work;
//  3. targeted do('sleep', 1) and say(..., 1) reach only the second pet;
//  4. dragging one cat right next to the other makes them interact
//     (separation and/or a reaction — positions diverge);
//  5. both pets can be set walking via targeted do() calls.
// Requires a fresh build: run via `pnpm test:e2e` (which builds first).

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PetEntry {
  petId: string;
  index: number;
  state: string;
  mood: number;
  energy: number;
  personality: { activity: number; curiosity: number; sleepiness: number; bravery: number };
}

const FIXTURE = '/tests/e2e/fixtures/multi.html';

async function waitForPets(page: import('@playwright/test').Page): Promise<void> {
  await page.waitForFunction(() => {
    const host = document.querySelector('web-pet');
    const hits = host?.shadowRoot?.querySelectorAll('[data-page-pet-hit]');
    return hits?.length === 2;
  });
}

function hitBoxes(page: import('@playwright/test').Page): Promise<Box[]> {
  return page.evaluate(() => {
    const host = document.querySelector('web-pet');
    const hits = host?.shadowRoot?.querySelectorAll('[data-page-pet-hit]');
    if (!hits) return [];
    return [...hits].map((hit) => {
      const r = hit.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
  });
}

function allStates(page: import('@playwright/test').Page): Promise<{ pets: PetEntry[] } | null> {
  return page.evaluate(() => {
    const pet = (window as unknown as { PagePet?: { getState(): unknown } }).PagePet;
    return pet ? (pet.getState() as { pets: PetEntry[] } | null) : null;
  });
}

function stateOf(
  page: import('@playwright/test').Page,
  target: number | string,
): Promise<PetEntry | null> {
  return page.evaluate((t) => {
    const pet = (
      window as unknown as { PagePet?: { getState(x?: unknown): unknown } }
    ).PagePet;
    return pet ? (pet.getState(t) as PetEntry | null) : null;
  }, target);
}

function petDo(
  page: import('@playwright/test').Page,
  action: string,
  target: number,
): Promise<void> {
  return page.evaluate(
    ({ a, t }) => {
      (window as unknown as { PagePet: { do(x: string, y?: number): void } }).PagePet.do(a, t);
    },
    { a: action, t: target },
  );
}

/** Anchor (bottom-center) of a hit box. */
function anchor(box: Box): { x: number; y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height };
}

test('two cats: shared canvas, targeted API, drag interaction', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(FIXTURE);
  await waitForPets(page);

  // 1. One shared canvas; both pets painted on it.
  const canvasInfo = await page.evaluate(() => {
    const host = document.querySelector('web-pet');
    const canvases = host?.shadowRoot?.querySelectorAll('canvas');
    return { count: canvases?.length ?? 0 };
  });
  expect(canvasInfo.count).toBe(1);

  // 2. getState() multi shape + targeted reads.
  const all = await allStates(page);
  expect(all).not.toBeNull();
  expect(all!.pets).toHaveLength(2);
  expect(all!.pets[0]).toMatchObject({ petId: 'default-cat', index: 0 });
  expect(all!.pets[0].personality).toEqual({
    activity: 0.9,
    curiosity: 0.7,
    sleepiness: 0.25,
    bravery: 0.7,
  });
  expect(all!.pets[1]).toMatchObject({ petId: 'default-cat', index: 1 });
  expect(all!.pets[1].personality).toEqual({
    activity: 0.2,
    curiosity: 0.3,
    sleepiness: 0.9,
    bravery: 0.3,
  });
  expect((await stateOf(page, 1))?.index).toBe(1);
  expect((await stateOf(page, 'default-cat'))?.index).toBe(0);
  expect(await stateOf(page, 9)).toBeNull();
  expect(await stateOf(page, 'no-such-pet')).toBeNull();

  // Both pets are painted on the shared canvas (alpha pixels inside
  // each pet's hit-box region).
  const painted = await page.evaluate(() => {
    const host = document.querySelector('web-pet');
    const canvas = host?.shadowRoot?.querySelector('canvas');
    const hits = host?.shadowRoot?.querySelectorAll('[data-page-pet-hit]');
    if (!canvas || !hits) return [];
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];
    return [...hits].map((hit) => {
      const r = hit.getBoundingClientRect();
      const data = ctx.getImageData(
        Math.max(0, Math.floor(r.x)),
        Math.max(0, Math.floor(r.y)),
        Math.min(canvas.width, Math.ceil(r.width)),
        Math.min(canvas.height, Math.ceil(r.height)),
      ).data;
      let n = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
      return n;
    });
  });
  expect(painted).toHaveLength(2);
  expect(painted[0]).toBeGreaterThan(200);
  expect(painted[1]).toBeGreaterThan(200);

  // 3. Targeted do/say reach only the second pet.
  await petDo(page, 'sleep', 1);
  await expect
    .poll(async () => (await stateOf(page, 1))?.state, { timeout: 5_000, intervals: [150] })
    .toBe('sleep');

  await page.evaluate(() => {
    (
      window as unknown as { PagePet: { say(t: string, d?: number, target?: number): void } }
    ).PagePet.say('我是二号', undefined, 1);
  });
  const bubbles = await page.evaluate(() => {
    const host = document.querySelector('web-pet');
    const els = host?.shadowRoot?.querySelectorAll('[data-page-pet-bubble]');
    if (!els) return [];
    return [...els].map((el) => ({
      text: el.textContent,
      visible: (el as HTMLElement).style.display !== 'none',
    }));
  });
  expect(bubbles).toHaveLength(2);
  expect(bubbles.filter((b) => b.visible && b.text === '我是二号')).toHaveLength(1);

  // 4. Drag cat 0 right up against cat 1: they must not stay stacked —
  //    separation pushes them apart and/or one of them reacts.
  await petDo(page, 'idle', 0);
  await petDo(page, 'idle', 1);
  await page.waitForTimeout(250);
  const before = await hitBoxes(page);
  expect(before).toHaveLength(2);
  const a0 = anchor(before[0]);
  const a1 = anchor(before[1]);
  const from = { x: a0.x, y: before[0].y + before[0].height / 2 };
  // Drop point: overlapping cat 1's space by ~30px from its near side.
  const dir = a0.x <= a1.x ? 1 : -1;
  const dropX = a1.x - dir * (before[1].width / 2 + before[0].width / 2 - 30);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(dropX, from.y, { steps: 24 });
  await page.mouse.up();
  await page.waitForTimeout(400);

  const dropBoxes = await hitBoxes(page);
  const dropDist = Math.abs(anchor(dropBoxes[0]).x - anchor(dropBoxes[1]).x);
  let interacted = false;
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline && !interacted) {
    const boxes = await hitBoxes(page);
    const dist = Math.abs(anchor(boxes[0]).x - anchor(boxes[1]).x);
    const states = await allStates(page);
    const reacting = states?.pets.some((p) => p.state === 'react');
    if (dist >= dropDist + 20 || reacting) interacted = true;
    else await page.waitForTimeout(200);
  }
  expect(interacted).toBe(true);

  // 5. Both pets take targeted walk orders and actually move.
  const startBoxes = await hitBoxes(page);
  await petDo(page, 'walk', 0);
  await petDo(page, 'walk', 1);
  await expect
    .poll(
      async () => {
        const boxes = await hitBoxes(page);
        const moved0 = Math.abs(anchor(boxes[0]).x - anchor(startBoxes[0]).x) > 12;
        const moved1 = Math.abs(anchor(boxes[1]).x - anchor(startBoxes[1]).x) > 12;
        return moved0 && moved1;
      },
      { timeout: 20_000, intervals: [250] },
    )
    .toBe(true);

  const shot = testInfo.outputPath('two-cats.png');
  await page.screenshot({ path: shot });
  await copyFile(shot, '/tmp/pet-multi.png');

  expect(pageErrors).toEqual([]);
});
