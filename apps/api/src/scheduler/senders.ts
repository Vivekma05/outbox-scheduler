import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import type { Outgoing } from './delivery.js';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const schema = z.array(z.object({ user: z.email(), pass: z.string().min(1), label: z.string().min(1).max(80) })).max(100);

export function loadSenders(path: string) {
  let json: string;
  try { json = readFileSync(resolve(root, path), 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const senders = schema.parse(JSON.parse(json.replace(/^\uFEFF/, ''))).map(s => ({ ...s, user: s.user.toLowerCase() }));
  if (new Set(senders.map(s => s.user)).size !== senders.length) throw new Error('Duplicate SMTP sender');
  return senders;
}

export type Senders = ReturnType<typeof loadSenders>;

export function etherealTransport(senders: Senders) {
  const transports = new Map(senders.map(s => [s.user, nodemailer.createTransport({
    host: 'smtp.ethereal.email', port: 587, secure: false, requireTLS: true,
    auth: { user: s.user, pass: s.pass }, connectionTimeout: 15_000, greetingTimeout: 15_000,
    socketTimeout: 30_000, disableFileAccess: true, disableUrlAccess: true,
  })]));
  return async (mail: Outgoing) => {
    const transport = transports.get(mail.sender);
    if (!transport) throw Object.assign(new Error('Sender unavailable'), { code: 'ENOSENDER' });
    const info = await transport.sendMail({
      from: mail.sender, to: mail.recipient, subject: mail.subject, text: mail.body,
      html: mail.html || undefined,
      attachments: mail.attachments.map(file => ({
        filename: file.name, contentType: file.mime, content: Buffer.from(file.data, 'base64'),
      })),
      messageId: '<' + mail.id + '@outbox.invalid>',
    });
    return nodemailer.getTestMessageUrl(info) || null;
  };
}
