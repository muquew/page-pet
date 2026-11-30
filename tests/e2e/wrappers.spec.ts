import { expect, test } from '@playwright/test';

/**
 * Framework wrappers (docs/DISTRIBUTION.md): the React and Vue
 * examples mount the pet through their wrapper components. Each must
 * show exactly one pet, expose the ref API, and remove every trace
 * of the pet when the component unmounts.
 */

const PAGES = [
  { name: 'react', url: '/packages/react/example/dist/index.html', greeting: 'React 猫' },
  { name: 'vue', url: '/packages/vue/example/dist/index.html', greeting: 'Vue 猫' },
] as const;

async function hitBoxCount(page: import('@playwright/test').Page): Promise<number> {
  return page.evaluate(
    () =>
      document.querySelector('web-pet')?.shadowRoot?.querySelectorAll('[data-page-pet-hit]')
        .length ?? 0,
  );
}

for (const { name, url, greeting } of PAGES) {
  test(`${name} wrapper: pet mounts once, ref API works, unmount removes it`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);

    // Exactly one pet (the React example runs under StrictMode's
    // double-effect invocation in a development build).
    await expect.poll(() => hitBoxCount(page), { timeout: 20_000 }).toBe(1);
    expect(await page.locator('web-pet').count()).toBe(1);
    if (name === 'react') {
      await page.screenshot({ path: '/tmp/pet-react-example.png' });
    }

    // Ref API: say() shows the bubble over the pet.
    await page.getByTestId('say-hello').click();
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              document
                .querySelector('web-pet')
                ?.shadowRoot?.querySelector('[data-page-pet-bubble]')?.textContent ?? '',
          ),
        { timeout: 10_000 },
      )
      .toContain(greeting);

    // Unmount: the component's cleanup destroys the pet completely.
    await page.getByTestId('toggle-pet').click();
    await expect.poll(() => page.locator('web-pet').count(), { timeout: 10_000 }).toBe(0);

    // Remount: a fresh pet appears.
    await page.getByTestId('toggle-pet').click();
    await expect.poll(() => hitBoxCount(page), { timeout: 20_000 }).toBe(1);

    expect(errors).toEqual([]);
  });
}
