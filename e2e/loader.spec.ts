import { expect, test } from '@playwright/test';

test('the loader covers the page until the desk is ready, then clears', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/assets\/desk-.*\.bin/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/');
  const loader = page.locator('#loader');
  await expect(loader).toBeVisible();
  // Nothing of the page shows through while it is up.
  expect(await page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, 120)?.closest('#loader'))).toBe(true);
  await expect(page.locator('.home-panel')).toHaveCount(0);
  release();
  await expect(page.locator('.home-panel')).toBeVisible();
  await expect(loader).toHaveCount(0);
});

test.describe('with animations on', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('the loader runs for three seconds, and everything is loaded when it clears', async ({ page }) => {
    await page.addInitScript(() => {
      // Seen from inside the page: how long the loader was up, and what had loaded by then.
      new MutationObserver((_, observer) => {
        if (!document.querySelector('#loader.done')) return;
        observer.disconnect();
        const shownAt = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
        const arabic = [...document.fonts].filter(({ family, status }) => family.includes('Noto Naskh Arabic') && status === 'loaded');
        Object.assign(window, {
          loaderReport: {
            ran: performance.now() - shownAt,
            files: performance.getEntriesByType('resource').map(({ name }) => name),
            // The face weight-500 card text is drawn in.
            arabic: arabic.map(({ weight }) => weight),
          },
        });
      }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    });
    await page.goto('/');
    await expect(page.locator('.home-panel')).toBeVisible();
    // The page is built by now, but its shortcuts and controls wait for the loader.
    await expect(page.locator('#app')).toHaveAttribute('inert');
    // CI has no GPU, so there the desk's first frames can take longer than the usual wait.
    await expect(page.locator('#loader')).toHaveCount(0, { timeout: 60_000 });
    await expect(page.locator('#app')).not.toHaveAttribute('inert');
    const report = await page.evaluate(() => (window as unknown as { loaderReport: { ran: number; files: string[]; arabic: string[] } }).loaderReport);
    expect(report.ran).toBeGreaterThanOrEqual(2950);
    for (const mode of ['landscape', 'portrait']) expect(report.files.some((name) => name.includes(`light-towers-${mode}`))).toBe(true);
    expect(report.arabic).toContain('400');
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the static page shows instead of the loader', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#loader')).toBeHidden();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});
