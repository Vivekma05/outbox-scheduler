import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { AppConfig } from '../config.js';

const grant = z.object({
  ok: z.literal(true), team: z.object({ name: z.string().min(1) }),
  incoming_webhook: z.object({ channel: z.string().min(1), url: z.string() }),
});

export function slackConfigured(config: AppConfig) {
  return Boolean(config.SLACK_CLIENT_ID && config.SLACK_CLIENT_SECRET && config.TOKEN_ENCRYPTION_KEY && config.SLACK_REDIRECT_URI);
}

export function slackHook(raw: string) {
  const url = new URL(raw);
  if (url.origin !== 'https://hooks.slack.com' || url.username || url.password || url.search || url.hash ||
    !/^\/services\/[\w-]+\/[\w-]+\/[\w-]+$/.test(url.pathname)) throw new Error('Invalid Slack webhook');
  return url.href;
}

export async function exchange(config: AppConfig, code: string, transport = fetch) {
  const response = await transport('https://slack.com/api/oauth.v2.access', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ client_id: config.SLACK_CLIENT_ID!, client_secret: config.SLACK_CLIENT_SECRET!,
      code, redirect_uri: config.SLACK_REDIRECT_URI! }),
  });
  if (!response.ok) throw new Error('Slack authorization failed');
  const result = grant.parse(await response.json());
  return { workspace: result.team.name, channel: result.incoming_webhook.channel, hook: slackHook(result.incoming_webhook.url) };
}

export function encryptHook(hook: string, key: string, owner: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key,'base64'), iv);
  cipher.setAAD(Buffer.from(owner));
  const data = Buffer.concat([cipher.update(hook, 'utf8'), cipher.final()]);
  return [iv,cipher.getAuthTag(),data].map(part => part.toString('base64')).join('.');
}

export function decryptHook(value: string, key: string, owner: string) {
  const parts = value.split('.').map(part => Buffer.from(part, 'base64'));
  const cipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64'), parts[0]!);
  cipher.setAuthTag(parts[1]!);
  cipher.setAAD(Buffer.from(owner));
  return slackHook(Buffer.concat([cipher.update(parts[2]!), cipher.final()]).toString('utf8'));
}
