import { expect, test } from '@playwright/test';

const user = { id: 'sample', name: 'Oliver Brown', email: 'oliver@example.test', avatar: null };
const base = { sender: user.email, status: 'scheduled', scheduledAt: '2030-06-12T09:00:00Z', finishedAt: null,
  starred: false, detail: null, previewUrl: null, attachmentCount: 0 };
const rows = [
  { ...base, id: 'one', recipient: 'john@example.test', subject: 'Meeting follow-up', snippet: 'Hi John, thanks for taking the time to meet today.' },
  { ...base, id: 'two', recipient: 'elise@example.test', subject: 'Your proposal', snippet: 'Here is the project outline we discussed.' },
];
test.beforeEach(async ({ page }) => {
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user } }));
  await page.route('**/api/mail/emails?**', route => {
    const query = new URL(route.request().url()).searchParams;
    const items = query.get('view') === 'sent' ? [] : rows.filter(row => row.subject.includes(query.get('q') || ''));
    return route.fulfill({ json: { items, nextOffset: null, counts: { scheduled: 2, sent: 0 } } });
  });
});

test('opens a searched message and switches folders', async ({ page }, testInfo) => {
  await page.route('**/api/mail/emails/one', route => route.fulfill({ json: { ...rows[0], body: rows[0].snippet, html: null, attachments: [] } }));
  await page.goto('/dashboard');
  await expect(page.getByText('Your proposal')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: '.local/mailbox-' + testInfo.project.name + '.png', scale: 'css' });
  await page.getByRole('searchbox').fill('Meeting');
  await expect(page.getByText('Your proposal')).toHaveCount(0);
  await page.getByRole('button', { name: /To: john/ }).click();
  await expect(page.getByRole('heading', { name: 'Meeting follow-up' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to mailbox' }).click();
  await page.getByRole('navigation').getByRole('button', { name: /^Sent/ }).click();
  await expect(page.getByText('No sent emails')).toBeVisible();
});

test('imports leads, formats a message, schedules it and safely retries', async ({ page }, testInfo) => {
  const payloads: { key: string; data: Record<string, unknown> }[] = [];
  await page.route('**/api/mail/senders', route => route.fulfill({ json: {
    senders: [{ email: user.email, label: 'Outreach' }], minDelayMs: 2000, hourlyLimit: 100,
  } }));
  await page.route('**/api/mail/schedules', route => {
    payloads.push({ key: route.request().headers()['idempotency-key'], data: route.request().postDataJSON() });
    return payloads.length === 1 ? route.abort() : route.fulfill({ status: 201, json: { recipientCount: 2 } });
  });
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Compose new email' }).click();
  await expect(page.getByLabel('From', { exact: true })).toHaveValue(user.email);
  await page.getByLabel('Lead file').setInputFiles({ name: 'leads.csv', mimeType: 'text/csv',
    buffer: Buffer.from('email\nfirst@example.test\nfirst@example.test\nsecond@example.test\nbroken@') });
  await expect(page.getByRole('status')).toContainText('2 recipients');
  await page.getByLabel('Subject', { exact: true }).fill('Project update');
  await page.getByRole('button', { name: 'Send later', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.local/compose-' + testInfo.project.name + '.png', scale: 'css' });
  await page.getByRole('button', { name: 'In one hour' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('textbox', { name: 'Email body' }).click();
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  await page.keyboard.type('Here is our project update.');
  await page.getByRole('button', { name: 'Send Later', exact: true }).last().click();
  await expect(page.getByRole('alert')).toContainText('Unable to connect');
  await page.getByRole('button', { name: 'Send Later', exact: true }).last().click();
  await expect(page.getByText('2 emails scheduled')).toBeVisible();
  expect(payloads[0]).toEqual(payloads[1]);
  expect(payloads[0].data).toMatchObject({ recipients: ['first@example.test','second@example.test'], html: '<p><strong>Here is our project update.</strong></p>' });
});
