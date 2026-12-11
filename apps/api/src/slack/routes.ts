import { randomBytes, createHash } from 'node:crypto';
import { Router } from 'express';
import type { Pool } from 'pg';
import type { AuthStore } from '../auth/store.js';
import { sessionToken } from '../auth/session.js';
import type { AppConfig } from '../config.js';
import { transaction } from '../db.js';
import { encryptHook, exchange, slackConfigured } from './provider.js';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export function slackRoutes(config: AppConfig, pool: Pool, accounts: AuthStore, transport = fetch) {
  const router = Router();
  const resultUrl = (outcome: string) => config.WEB_ORIGIN + '/dashboard#scheduled/slack/' + outcome;
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  // Slack returns to HTTPS. Finish on the workspace origin so the browser can
  // prove it still owns the same Outbox session, including during local development.
  router.get('/callback', (req, res) => {
    const finish = new URL('/api/integrations/slack/finish', config.WEB_ORIGIN);
    for (const field of ['state','code','error']) {
      const value = req.query[field];
      if (typeof value === 'string' && value.length <= 1024) finish.searchParams.set(field, value);
    }
    res.set('Referrer-Policy', 'no-referrer').redirect(finish.href);
  });

  router.use(async (req, res, next) => {
    const token = sessionToken(req, config);
    const user = token && await accounts.account(token);
    if (!user || !token) {
      if (req.path === '/finish') return res.redirect(resultUrl('expired'));
      return res.status(401).json({ error: { message: 'Sign in to manage Slack.' } });
    }
    if (req.method !== 'GET' && req.get('origin') !== config.WEB_ORIGIN) {
      return res.status(403).json({ error: { message: 'Open your workspace to manage Slack.' } });
    }
    res.locals.owner = user.id;
    res.locals.sessionHash = digest(token);
    next();
  });

  router.get('/', async (_req, res) => {
    const connection = await pool.query(
      `SELECT workspace,channel,(SELECT status FROM slack_alerts WHERE connection_id=c.id
        ORDER BY id DESC LIMIT 1) AS "latestAlert" FROM slack_connections c WHERE user_id=$1`, [res.locals.owner]);
    res.json({ configured: slackConfigured(config), connection: connection.rows[0] ?? null });
  });

  router.post('/start', async (_req, res) => {
    if (!slackConfigured(config)) return res.status(503).json({ error: { message: 'Configure Slack in the server environment first.' } });
    const state = randomBytes(32).toString('base64url');
    await pool.query(
      `INSERT INTO slack_attempts(user_id,session_hash,state_hash,expires_at) VALUES ($1,$2,$3,now()+interval '10 minutes')
       ON CONFLICT(user_id) DO UPDATE SET session_hash=excluded.session_hash,state_hash=excluded.state_hash,
         expires_at=excluded.expires_at`, [res.locals.owner,res.locals.sessionHash,digest(state)]);
    const url = new URL('https://slack.com/oauth/v2/authorize');
    url.search = new URLSearchParams({ client_id: config.SLACK_CLIENT_ID!, scope: 'incoming-webhook',
      redirect_uri: config.SLACK_REDIRECT_URI!, state }).toString();
    res.json({ url: url.href });
  });

  router.get('/finish', async (req, res) => {
    const { state, code, error } = req.query;
    if (typeof state !== 'string' || !slackConfigured(config)) return res.redirect(resultUrl('expired'));
    const owner = res.locals.owner;
    const outcome = await transaction(pool, async db => {
      await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
      const attempt = await db.query(
        'DELETE FROM slack_attempts WHERE user_id=$1 AND session_hash=$2 AND state_hash=$3 AND expires_at>now()',
        [owner,res.locals.sessionHash,digest(state)]);
      if (!attempt.rowCount) return 'expired';
      if (error === 'access_denied') return 'cancelled';
      if (error || typeof code !== 'string' || code.length > 1024) return 'failed';
      let installation;
      try { installation = await exchange(config, code, transport); } catch { return 'failed'; }
      await db.query('DELETE FROM slack_connections WHERE user_id=$1', [owner]);
      await db.query(
        'INSERT INTO slack_connections(user_id,workspace,channel,encrypted_hook) VALUES ($1,$2,$3,$4)',
        [owner,installation.workspace,installation.channel,encryptHook(installation.hook,config.TOKEN_ENCRYPTION_KEY!,owner)]);
      return 'connected';
    });
    res.redirect(resultUrl(outcome));
  });

  router.delete('/', async (_req, res) => {
    await transaction(pool, async db => {
      await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [res.locals.owner]);
      await db.query('DELETE FROM slack_attempts WHERE user_id=$1', [res.locals.owner]);
      await db.query('DELETE FROM slack_connections WHERE user_id=$1', [res.locals.owner]);
    });
    res.json({ ok: true });
  });
  return router;
}
