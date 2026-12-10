import { expect, test } from '@playwright/test';

test('login is usable without horizontal overflow and reports unavailable OAuth', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Good to see you.' })).toBeVisible();
  const button = page.getByRole('button', { name: 'Continue with Google' });
  await expect(button).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: `.local/login-${testInfo.project.name}.png`, fullPage: true });

  // Check against the real API; the foundation must never simulate a session.
  await button.click();
  await expect(page.getByRole('alert')).toHaveText('Google sign-in is not available yet.');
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
  await page.unroute('**/api/auth/google');
  await button.click();
  await expect(page.getByRole('alert')).toHaveText('Google sign-in is not available yet.');
});
