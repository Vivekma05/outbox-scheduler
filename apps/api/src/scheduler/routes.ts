import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { sessionToken } from '../auth/session.js';
import type { AuthStore } from '../auth/store.js';
import type { Senders } from './senders.js';
import { scheduleInput } from './input.js';
import { listDeliveries, schedule } from './schedules.js';

const listQuery = z.object({
  view: z.enum(['scheduled','sent']).default('scheduled'),
  offset: z.coerce.number().int().min(0).max(10_000_000).default(0),
});

export function schedulerRoutes(pool: Pool, config: AppConfig, accounts: AuthStore, senders: Senders) {
  const router = Router();
  router.use(async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const token = sessionToken(req, config);
    const account = token && await accounts.account(token);
    if (!account) return res.status(401).json({ error: { code: 'SIGNED_OUT', message: 'Sign in to open your workspace.' } });
    res.locals.userId = account.id;
    next();
  });
  router.get('/senders', (_req, res) => {
    res.json({ senders: senders.map(({ user, label }) => ({ email: user, label })),
      minDelayMs: config.MIN_SEND_DELAY_MS, hourlyLimit: config.MAX_EMAILS_PER_HOUR_PER_SENDER });
  });
  router.post('/schedules', async (req, res) => {
    if (req.get('origin') !== config.WEB_ORIGIN) {
      return res.status(403).json({ error: { code: 'ORIGIN_MISMATCH', message: 'Open the workspace to schedule email.' } });
    }
    const key = req.get('idempotency-key');
    if (!key || !/^[\w.-]{1,128}$/.test(key)) {
      return res.status(400).json({ error: { code: 'INVALID_KEY', message: 'Supply an Idempotency-Key header.' } });
    }
    const parsed = scheduleInput.safeParse(req.body);
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path.join('.') || 'request';
      return res.status(400).json({ error: { code: 'INVALID_SCHEDULE', message: 'Check the ' + field + ' field.' } });
    }
    const input = parsed.data;
    if (!senders.some(sender => sender.user === input.sender)) {
      return res.status(400).json({ error: { code: 'UNKNOWN_SENDER', message: 'Choose a configured sender.' } });
    }
    const result = await schedule(pool, res.locals.userId, key, input, config.MIN_SEND_DELAY_MS);
    if (result.status === 409) {
      return res.status(409).json({ error: { code: 'KEY_REUSED', message: 'This key already identifies a different schedule.' } });
    }
    res.status(result.status).json({ id: result.id, recipientCount: input.recipients.length });
  });
  router.get('/emails', async (req, res) => {
    const query = listQuery.safeParse(req.query);
    if (!query.success) return res.status(400).json({ error: { code: 'INVALID_QUERY', message: 'Check view and offset.' } });
    res.json(await listDeliveries(pool, res.locals.userId, query.data.view, query.data.offset));
  });
  return router;
}
