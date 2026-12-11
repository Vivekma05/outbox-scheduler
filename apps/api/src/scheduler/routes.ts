import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { sessionToken } from '../auth/session.js';
import type { AuthStore } from '../auth/store.js';
import type { Senders } from './senders.js';
import { scheduleInput } from './input.js';
import { deliveryDetail, listDeliveries, schedule } from './schedules.js';
import { MailSearch } from './search.js';
import { queueSnapshot } from './monitor.js';

const listQuery = z.object({
  view: z.enum(['scheduled','sent']).default('scheduled'),
  offset: z.coerce.number().int().min(0).max(10_000_000).default(0),
  q: z.string().trim().max(150).regex(/^[^\x00]*$/).default(''),
  starred: z.enum(['true','false']).default('false').transform(value => value === 'true'),
  status: z.enum(['scheduled','sending','sent','failed','uncertain']).optional(),
});

export function schedulerRoutes(pool: Pool, config: AppConfig, accounts: AuthStore, senders: Senders) {
  const router = Router();
  const search = new MailSearch(config);
  router.use(async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const token = sessionToken(req, config);
    const account = token && await accounts.account(token);
    if (!account) return res.status(401).json({ error: { code: 'SIGNED_OUT', message: 'Sign in to open your workspace.' } });
    if (!['GET','HEAD'].includes(req.method) && req.get('origin') !== config.WEB_ORIGIN) {
      return res.status(403).json({ error: { code: 'ORIGIN_MISMATCH', message: 'Open the workspace to update email.' } });
    }
    res.locals.userId = account.id;
    next();
  });
  router.get('/senders', (_req, res) => {
    res.json({ senders: senders.map(({ user, label }) => ({ email: user, label })),
      minDelayMs: config.MIN_SEND_DELAY_MS, hourlyLimit: config.MAX_EMAILS_PER_HOUR_PER_SENDER });
  });
  router.post('/schedules', async (req, res) => {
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
    const matches = query.data.q ? await search.find(res.locals.userId, query.data.q).catch(() => undefined) : undefined;
    res.json(await listDeliveries(pool, res.locals.userId, query.data, matches));
  });
  router.get('/emails/:id', async (req, res) => {
    const mail = z.uuid().safeParse(req.params.id).success && await deliveryDetail(pool, res.locals.userId, req.params.id);
    if (!mail) return res.status(404).json({ error: { code: 'MISSING', message: 'Email not found.' } });
    res.json(mail);
  });
  router.put('/emails/:id/star', async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success || typeof req.body?.starred !== 'boolean') {
      return res.status(400).json({ error: { code: 'INVALID_STAR', message: 'Invalid star selection.' } });
    }
    const result = await pool.query(
      `UPDATE deliveries d SET starred=$1 FROM campaigns c
       WHERE d.id=$2 AND c.id=d.campaign_id AND c.user_id=$3 RETURNING d.starred`,
      [req.body.starred, req.params.id, res.locals.userId],
    );
    if (!result.rowCount) return res.status(404).json({ error: { code: 'MISSING', message: 'Email not found.' } });
    res.json(result.rows[0]);
  });
  router.get('/queue', async (_req, res) => {
    try { res.json(await queueSnapshot(config.REDIS_URL)); }
    catch { res.status(503).json({ error: { code: 'QUEUE_DOWN', message: 'The delivery queue is offline.' } }); }
  });
  return router;
}
