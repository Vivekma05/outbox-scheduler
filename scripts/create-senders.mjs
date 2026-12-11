// Local test accounts. Credentials are written only after both registrations succeed.
import { mkdir, writeFile, access } from 'node:fs/promises';

const dir = new URL('../.local/', import.meta.url);
const destination = new URL('ethereal-senders.json', dir);
await mkdir(dir, { recursive: true });
const exists = await access(destination).then(() => true, () => false);
if (exists) {
  console.log('Keeping the existing .local/ethereal-senders.json.');
} else {
  process.env.ETHEREAL_CACHE = 'no';
  const { default: nodemailer } = await import('nodemailer');
  const senders = [];
  for (const label of ['Primary mailbox', 'Second mailbox']) {
    const account = await nodemailer.createTestAccount();
    senders.push({ label, user: account.user, pass: account.pass });
  }
  if (senders[0].user === senders[1].user) throw new Error('Expected two separate Ethereal accounts.');
  await writeFile(destination, JSON.stringify(senders, null, 2), { flag: 'wx', mode: 0o600 });
  console.log('Two Ethereal test mailboxes are configured. Restart the API and worker to load them.');
}
