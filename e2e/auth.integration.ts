import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

import { openApp } from './helpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('registers a passkey after email confirmation, signs back in and removes it', async ({ page, request }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await openApp(page, '/?mode=text');
  await button(page, 'Sign in').click();
  const dialog = page.getByRole('dialog', { name: 'Save your cards' });
  await expect(dialog).toContainText('save your cards and progress online');
  await button(page, 'Sign in with a passkey').click();
  await expect(dialog.getByRole('alert')).toHaveText('Please confirm your age first.');
  await dialog.getByRole('checkbox').check();
  const email = `passkey-${crypto.randomUUID()}@test.dev`;
  await dialog.getByLabel('Email', { exact: true }).fill(email);
  await button(page, 'Email me a code').click();
  await expect(dialog.getByLabel('6-digit code')).toBeVisible();
  const mail = `${process.env.MAILPIT_URL}/api/v1`;
  const messageId = async () => {
    const { messages } = await (await request.get(`${mail}/messages`)).json();
    return messages.find((item: { To: { Address: string }[] }) => item.To.some((to) => to.Address === email))?.ID;
  };
  await expect.poll(messageId).toBeTruthy();
  const { HTML } = await (await request.get(`${mail}/message/${await messageId()}`)).json();
  await dialog.getByLabel('6-digit code').fill(HTML.match(/(\d{6}) is your Lietner sign-in code/)[1]);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await button(page, 'Synced').click();
  await button(page, 'Passkeys').click();
  await button(page, 'Add a passkey').click();
  await expect(page.getByText('Passkey added.', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await button(page, 'Sign out').click();
  await page.getByRole('dialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out', exact: true }).click();
  await button(page, 'Close settings').click();
  await button(page, 'Sign in').click();
  await dialog.getByRole('checkbox').check();
  await button(page, 'Sign in with a passkey').click();
  await button(page, 'Synced').click();
  await expect(page.getByText(`Signed in as ${email}`, { exact: true })).toBeVisible();
  await button(page, 'Passkeys').click();
  const remove = page.getByRole('button', { name: /^Remove Passkey/ });
  await remove.click();
  await button(page, 'Remove').click();
  await expect(page.getByText('Passkey removed.', { exact: true })).toBeVisible();
  await expect(remove).toHaveCount(0);
  await page.keyboard.press('Escape');
  await button(page, 'Delete account').click();
  await button(page, 'Delete my account').click();
  await expect(page.getByText('Your account and its data were deleted.')).toBeVisible();
});

test('Google uses PKCE and cleans a cancelled redirect without starting sync', async ({ page, baseURL }) => {
  await page.route('**/auth/v1/authorize?*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('provider')).toBe('google');
    expect(params.get('redirect_to')).toBe(`${baseURL}/`);
    expect(params.get('code_challenge_method')?.toLowerCase()).toBe('s256');
    expect(params.get('code_challenge')).toBeTruthy();
    await route.fulfill({ status: 302, headers: { location: `${baseURL}/?error=access_denied&error_description=cancelled` } });
  });
  await openApp(page, '/?mode=text');
  await button(page, 'Sign in').click();
  await button(page, 'Continue with Google').click();
  await expect(page.getByText('Please confirm your age first.')).toBeVisible();
  await page.getByRole('checkbox').check();
  await button(page, 'Continue with Google').click();
  await expect(page.getByText(/Google sign-in didn’t finish/)).toBeVisible({ timeout: 15000 });
  await expect(page).toHaveURL(`${baseURL}/`);
  await expect(button(page, 'Sign in')).toBeVisible();
});

test('a Google callback waits for merge consent even after reload and is consumed only once', async ({ page, baseURL }) => {
  // Stand in for the provider and the exchange. The browser still runs the real Supabase SDK.
  let exchanges = 0;
  let writes = 0;
  const user = { id: crypto.randomUUID(), email: 'oauth@test.dev' };
  await page.route('**/auth/v1/authorize?*', (route) => route.fulfill({ status: 302, headers: { location: `${baseURL}/?mode=text&code=local-test-code` } }));
  await page.route('**/auth/v1/token?grant_type=pkce', (route) => {
    exchanges++;
    const body = route.request().postDataJSON();
    expect(body.auth_code).toBe('local-test-code');
    expect(body.code_verifier).toBeTruthy();
    return route.fulfill({ json: { user, access_token: 'local-test', refresh_token: 'local-refresh', expires_in: 3600, token_type: 'bearer' } });
  });
  await page.route('**/auth/v1/logout*', (route) => route.fulfill({ status: 204 }));
  await page.route('**/rest/v1/**', (route) => {
    if (route.request().method() !== 'HEAD') writes++;
    return route.fulfill({ headers: { 'Content-Range': '0-0/1', 'Access-Control-Expose-Headers': 'Content-Range' }, status: 200 });
  });
  await openApp(page, '/?mode=text');
  await page.getByRole('textbox', { name: 'Deck name' }).fill('Private deck');
  await button(page, 'Create deck').click();
  await button(page, 'or add cards by hand').click();
  await page.getByPlaceholder('Front (question)').fill('Guest');
  await page.getByPlaceholder('Back (answer)').fill('Only');
  await page.getByRole('button', { name: /Add card/ }).click();
  await expect(page.locator('.card-list h3')).toHaveText('1 card');
  await button(page, 'Close editor').click();
  await button(page, 'Sign in').click();
  await page.getByRole('checkbox').check();
  await button(page, 'Continue with Google').click();
  await expect(button(page, 'Cancel sign-in')).toBeVisible();
  await expect(page).toHaveURL(`${baseURL}/?mode=text`);
  await page.reload();
  await button(page, 'Cancel sign-in').click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('lietner-auth'))).toBeNull();
  await expect(page.locator('.home-status')).toHaveText('1 card due today');
  expect(exchanges).toBe(1);
  expect(writes).toBe(0);
});

test('an unsolicited code cannot start sign-in and disabled passkeys stay hidden', async ({ page }) => {
  let exchanges = 0;
  await page.route('**/auth/v1/token*', (route) => {
    exchanges++;
    return route.abort();
  });
  await page.route('**/auth/v1/settings', (route) => route.fulfill({ json: { passkeys_enabled: false } }));
  await openApp(page, '/?mode=text&code=unexpected');
  await expect(page.getByText(/Google sign-in didn’t finish/)).toBeVisible();
  const settings = page.waitForResponse('**/auth/v1/settings');
  await button(page, 'Sign in').click();
  await settings;
  await expect(button(page, 'Sign in with a passkey')).toHaveCount(0);
  await expect(button(page, 'Email me a code')).toBeVisible();
  expect(exchanges).toBe(0);
});

test('passkey failure leaves email and Google usable', async ({ page }) => {
  await page.route('**/auth/v1/passkeys/authentication/options', (route) => route.fulfill({ status: 429, json: { code: 429, msg: 'Too many requests' } }));
  await openApp(page, '/?mode=text');
  await button(page, 'Sign in').click();
  await page.getByRole('checkbox').check();
  await button(page, 'Sign in with a passkey').click();
  await expect(page.getByRole('alert')).toContainText('Passkey sign-in didn’t finish');
  await page.getByLabel('Email', { exact: true }).fill('fallback@test.dev');
  await expect(button(page, 'Continue with Google')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Escape aborts a stalled passkey request and returns to guest mode', async ({ page }) => {
  const path = '**/auth/v1/passkeys/authentication/options';
  await page.route(path, () => {}); // Keep the request pending until the browser cancels it.
  await openApp(page, '/?mode=text');
  await button(page, 'Sign in').click();
  await page.getByRole('checkbox').check();
  const pending = page.waitForRequest(path);
  await button(page, 'Sign in with a passkey').click();
  await pending;
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await button(page, 'Sign in').click();
  await expect(button(page, 'Email me a code')).toBeEnabled();
  expect(await page.evaluate(() => localStorage.getItem('lietner-auth'))).toBeNull();
});
