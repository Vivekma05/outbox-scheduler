import { expect, test } from '@playwright/test';

test('signed-out visitors return to the login page and can see configuration errors', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Good to see you.' })).toBeVisible();
  const button = page.getByRole('button', { name: 'Continue with Google' });
  await expect(button).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: `.local/login-${testInfo.project.name}.png`, fullPage: true });

  await page.route('**/api/auth/google', route => route.fulfill({
    status: 503, json: { error: { message: 'Google sign-in needs configuration.' } },
  }));
  await button.click();
  await expect(page.getByRole('alert')).toHaveText('Google sign-in needs configuration.');
  await expect(button).toBeEnabled();
  await expect(page).toHaveURL('/');
  expect((await page.context().cookies()).filter((cookie) => /session|sid/i.test(cookie.name))).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('a connection failure is readable and lets the user retry', async ({ page }) => {
  await page.goto('/');
  await page.route('**/api/auth/google', (route) => route.abort('connectionrefused'));
  const button = page.getByRole('button', { name: 'Continue with Google' });
  await button.click();
  await expect(page.getByRole('alert')).toContainText('Please check your connection and try again.');
  await expect(button).toBeEnabled();
  await page.route('**/api/auth/google', route => route.fulfill({
    json: { url: '/?signin=cancelled' },
  }));
  await button.click();
  await expect(page.getByRole('alert')).toHaveText('Google sign-in was cancelled.');
});

test('restores the account header on reload and signs out', async ({ page }) => {
  let signedIn = true;
  const user = { id: 'fixture', name: 'Alex Park', email: 'alex@example.test', avatar: null };
  await page.route('**/api/mail/emails?**', route => route.fulfill({
    json: { items: [], counts: { scheduled: 0, sent: 0 }, nextOffset: null },
  }));
  await page.route('**/api/auth/me', route => route.fulfill(
    signedIn ? { json: { user } } : { status: 401, json: { error: { code: 'SIGNED_OUT' } } },
  ));
  await page.route('**/api/auth/logout', route => {
    expect(route.request().method()).toBe('POST');
    signedIn = false;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/');
  await expect(page).toHaveURL('/dashboard');
  await page.reload();
  const header = page.getByRole('banner');
  await expect(header.getByText(user.name)).toBeVisible();
  await expect(header.getByText(user.email)).toBeVisible();
  await header.getByRole('button', { name: 'Account menu' }).click();
  await header.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await page.goto('/dashboard');
  await expect(page).toHaveURL('/');
});
