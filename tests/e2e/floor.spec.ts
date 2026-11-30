import { devices, expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * The floor (docs/ROADMAP.md block 7): reduced-motion calm mode,
 * mobile touch interaction, and the accessibility guarantee.
 */

const FIXTURE = '/tests/e2e/fixtures/floor.html';

interface PagePetApi {
  do: (action: string) => void;
  getState: () => { state?: string } | null;
  openConfigPanel: () => Promise<void>;
  closeConfigPanel: () => void;
}


interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function hitRect(page: Page): Promise<Rect | null> {
  return page.evaluate(() => {
    const el = document
      .querySelector('web-pet')
      ?.shadowRoot?.querySelector('[data-page-pet-hit]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
}

async function petState(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const s = (window as unknown as { PagePet: PagePetApi }).PagePet.getState();
    return s?.state ?? null;
  });
}

async function waitForPet(page: Page): Promise<void> {
  await expect.poll(() => hitRect(page), { timeout: 20_000 }).not.toBeNull();
}

test.describe('prefers-reduced-motion calm mode', () => {
  test.use({ reducedMotion: 'reduce' });

  test('the pet stays at its corner anchor, only idles/sleeps, still obeys do()', async ({
    page,
  }) => {
    await page.goto(FIXTURE);
    await waitForPet(page);
    const viewport = page.viewportSize()!;

    const first = (await hitRect(page))!;
    // Anchored at the bottom-right corner (the default position).
    expect(first.x + first.width).toBeGreaterThan(viewport.width - 40);
    expect(first.y + first.height).toBeGreaterThan(viewport.height - 4);

    // Over ~7 seconds of autonomous behavior: no movement, and the
    // state never leaves the stationary pair.
    const seen = new Set<string>();
    const deadline = Date.now() + 7_000;
    while (Date.now() < deadline) {
      const state = await petState(page);
      if (state) seen.add(state);
      const rect = (await hitRect(page))!;
      expect(Math.abs(rect.x - first.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(rect.y - first.y)).toBeLessThanOrEqual(1);
      await page.waitForTimeout(250);
    }
    for (const state of seen) expect(['idle', 'sleep']).toContain(state);

    // Direct commands still work in calm mode.
    await page.evaluate(() => (window as unknown as { PagePet: PagePetApi }).PagePet.do('sleep'));
    await expect.poll(() => petState(page), { timeout: 5_000 }).toBe('sleep');
    await page.evaluate(() => (window as unknown as { PagePet: PagePetApi }).PagePet.do('react'));
    await expect.poll(() => petState(page), { timeout: 5_000 }).toBe('react');
    // …and afterwards the pet is still exactly at its anchor.
    await page.waitForTimeout(1_200);
    const after = (await hitRect(page))!;
    expect(Math.abs(after.x - first.x)).toBeLessThanOrEqual(1);
  });
});

test.describe('mobile touch', () => {
  // devices['Pixel 7'] minus defaultBrowserType (not allowed in a
  // describe-level use(); the project runs Chromium anyway).
  const pixel7 = devices['Pixel 7'];
  test.use({
    viewport: pixel7.viewport,
    userAgent: pixel7.userAgent,
    deviceScaleFactor: pixel7.deviceScaleFactor,
    isMobile: pixel7.isMobile,
    hasTouch: pixel7.hasTouch,
  });

  test('tap reacts, touch drag moves the pet, hit box stays fully on-screen', async ({ page }) => {
    await page.goto(FIXTURE);
    await waitForPet(page);
    const viewport = page.viewportSize()!;

    const assertOnScreen = async (): Promise<Rect> => {
      const rect = (await hitRect(page))!;
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(rect.y + rect.height).toBeLessThanOrEqual(viewport.height + 1);
      return rect;
    };
    const start = await assertOnScreen();

    // Pin the pet so the tap target is stable, then tap it awake.
    await page.evaluate(() => (window as unknown as { PagePet: PagePetApi }).PagePet.do('sleep'));
    await expect.poll(() => petState(page), { timeout: 5_000 }).toBe('sleep');
    const sleepRect = (await hitRect(page))!;
    await page.touchscreen.tap(
      sleepRect.x + sleepRect.width / 2,
      sleepRect.y + sleepRect.height / 2,
    );
    await expect.poll(() => petState(page), { timeout: 5_000 }).toBe('react');

    // Touch-drag the pet sideways via raw CDP touch events.
    const rect = (await hitRect(page))!;
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const touchPoint = (x: number, y: number) => ({ x, y, id: 1 });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [touchPoint(cx, cy)],
    });
    for (let i = 1; i <= 6; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [touchPoint(cx - i * 20, cy - 30)],
      });
      await page.waitForTimeout(40);
    }
    await expect.poll(() => petState(page), { timeout: 5_000 }).toBe('dragged');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    // After release it settles somewhere clearly left of the start,
    // still fully inside the small viewport.
    await expect
      .poll(
        async () => {
          const r = (await hitRect(page))!;
          return start.x - r.x;
        },
        { timeout: 10_000 },
      )
      .toBeGreaterThan(40);
    await assertOnScreen();
  });
});

test.describe('accessibility floor', () => {
  test('overlay is aria-hidden and unfocusable; the open panel is the documented exception', async ({
    page,
  }) => {
    await page.goto(FIXTURE);
    await waitForPet(page);

    // The whole overlay is hidden from the accessibility tree.
    await expect(page.locator('web-pet')).toHaveAttribute('aria-hidden', 'true');

    // No focusable element exists inside the shadow root, and tabbing
    // through the page never lands inside the pet.
    const focusableInside = await page.evaluate(
      () =>
        document
          .querySelector('web-pet')
          ?.shadowRoot?.querySelectorAll(
            'a[href], button, input, select, textarea, [tabindex]',
          ).length ?? -1,
    );
    expect(focusableInside).toBe(0);
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      const insidePet = await page.evaluate(() => {
        const host = document.querySelector('web-pet');
        return document.activeElement === host && host?.shadowRoot?.activeElement != null;
      });
      expect(insidePet).toBe(false);
    }

    // The config panel is the deliberate exception: opened on purpose,
    // it mounts in document.body as a dialog with real, focusable
    // controls — outside the aria-hidden overlay.
    await page.evaluate(() => (window as unknown as { PagePet: PagePetApi }).PagePet.openConfigPanel());
    const panel = page.locator('.page-pet-panel');
    await expect(panel).toHaveCount(1, { timeout: 10_000 });
    await expect(panel).toHaveAttribute('role', 'dialog');
    expect(await panel.locator('button, input, select, textarea').count()).toBeGreaterThan(0);
    await page.evaluate(() => (window as unknown as { PagePet: PagePetApi }).PagePet.closeConfigPanel());
    await expect(panel).toHaveCount(0);
  });
});
