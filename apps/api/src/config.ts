import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { z } from 'zod';

// Resolve from this file so dev and compiled entrypoints read the same root .env.
loadEnv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: z.url().default('http://localhost:5173'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).default('postgresql://outbox:outbox_local_only@localhost:5432/outbox'),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  SLACK_CLIENT_ID: z.string().optional(),
  SLACK_CLIENT_SECRET: z.string().optional(),
  SLACK_REDIRECT_URI: z.union([z.literal(''), z.url({ protocol: /^https$/ }).refine(raw => {
    const url = new URL(raw);
    return url.pathname === '/api/integrations/slack/callback' && !url.search && !url.hash && !url.username && !url.password;
  })]).optional(),
  TOKEN_ENCRYPTION_KEY: z.union([z.literal(''), z.base64().length(44).refine(key => Buffer.from(key, 'base64').length === 32)]).optional(),
  GOOGLE_REDIRECT_URI: z.url().default('http://localhost:4000/api/auth/google/callback'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).default('redis://127.0.0.1:6379'),
  ELASTICSEARCH_URL: z.url({ protocol: /^https?$/ }).default('http://127.0.0.1:9200'),
  ELASTICSEARCH_INDEX: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,100}$/).default('outbox-mail-v1'),
  ELASTICSEARCH_API_KEY: z.string().optional(),
  ETHEREAL_SENDERS_FILE: z.string().min(1).default('.local/ethereal-senders.json'),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
  MIN_SEND_DELAY_MS: z.coerce.number().int().min(1).max(86_400_000).default(2000),
  MAX_EMAILS_PER_HOUR_PER_SENDER: z.coerce.number().int().min(1).max(100_000).default(200),
});

export function parseConfig(env: Record<string, string | undefined>) {
  const config = schema.parse(env);
  const web = new URL(config.WEB_ORIGIN);
  const callback = new URL(config.GOOGLE_REDIRECT_URI);
  if (!['https:', 'http:'].includes(web.protocol) || web.hostname !== callback.hostname ||
      web.protocol !== callback.protocol || (config.NODE_ENV === 'production' && web.protocol !== 'https:')) {
    throw new Error('Use the same hostname and protocol for the web origin and OAuth callback. Production requires HTTPS.');
  }
  if (callback.pathname !== '/api/auth/google/callback' || callback.search || callback.hash ||
      web.pathname !== '/' || web.search || web.hash) {
    throw new Error('Check WEB_ORIGIN and the Google OAuth callback path.');
  }
  config.WEB_ORIGIN = web.origin;
  return config;
}

export type AppConfig = ReturnType<typeof parseConfig>;
