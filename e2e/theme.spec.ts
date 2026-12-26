import { expect, test } from '@playwright/test';

import { openApp } from './helpers';

const DAY = 'rgb(228, 232, 239)';
const NIGHT = 'rgb(42, 53, 96)';

test('Settings pins light or dark on every page, and Device follows the system again', async ({ page, isMobile }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openApp(page);
  const openSettings = async () => {
    if (isMobile && !(await page.getByRole('button', { name: 'Settings', exact: true }).isVisible())) await page.getByRole('button', { name: 'Menu' }).click();
    await page
      .getByRole('button', { name: 'Settings', exact: true })
      .or(page.getByRole('menuitem', { name: 'Settings' }))
      .first()
      .click();
  };
  const choose = (name: string) => page.getByRole('radio', { name }).check();

  await openSettings();
  await expect(page.getByRole('radio', { name: 'Device' })).toBeChecked();
  await expect(page.locator('body')).toHaveCSS('background-color', DAY);

  await choose('Dark');
  await expect(page.locator('body')).toHaveCSS('background-color', NIGHT);
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', '#1c2650');

  await page.goto('/privacy');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(241, 243, 251)');

  await openApp(page);
  await expect(page.locator('body')).toHaveCSS('background-color', NIGHT);
  await openSettings();
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();

  await choose('Device');
  await expect(page.locator('body')).toHaveCSS('background-color', DAY);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('body')).toHaveCSS('background-color', NIGHT);
  await choose('Light');
  await expect(page.locator('body')).toHaveCSS('background-color', DAY);
});
