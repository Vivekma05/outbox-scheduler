import { expect, test } from '@playwright/test';

test('manages the selected Slack channel from the account menu', async ({ page }) => {
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: {
    id: 'sample', name: 'Oliver Brown', email: 'oliver@example.test', avatar: null,
  } } }));
  await page.route('**/api/mail/emails?**', route => route.fulfill({ json: { items: [], nextOffset: null, counts: { sent: 0, scheduled: 0 } } }));
  await page.route('**/api/integrations/slack', route => route.fulfill({ json: route.request().method() === 'DELETE'
    ? { ok: true } : { configured: true, connection: { workspace: 'Example', channel: '#mail-alerts', latestAlert: 'sent' } } }));
  await page.goto('/dashboard');
  await page.getByRole('button',{ name: 'Account menu' }).click();
  await page.getByRole('button',{ name: 'Slack notifications' }).click();
  await expect(page.getByText('#mail-alerts')).toBeVisible();
  await page.getByRole('button',{ name: 'Disconnect' }).click();
  await expect(page.getByRole('status')).toHaveText('Slack disconnected.');
  await expect(page.getByRole('button',{ name: 'Connect Slack' })).toBeEnabled();
  await page.getByRole('button',{ name: 'Back to mailbox' }).click();
  await expect(page.getByRole('heading',{ name: 'No scheduled emails', exact: true })).toBeVisible();
});
