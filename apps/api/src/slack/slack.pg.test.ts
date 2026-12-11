import { randomUUID, randomBytes } from 'node:crypto';
import express from 'express';
import { Pool } from 'pg';
import request from 'supertest';
import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import { parseConfig } from '../config.js';
import { migrate } from '../db.js';
import { AuthStore } from '../auth/store.js';
import { schedule } from '../scheduler/schedules.js';
import { admit } from '../scheduler/delivery.js';
import { slackRoutes } from './routes.js';
import { dispatchAlert } from './alerts.js';

const database = process.env.TEST_DATABASE_URL;
describe.skipIf(!database)('Slack installation and rate-limit delivery', () => {
  const schema = 'slack_test_' + randomUUID().replaceAll('-','');
  const admin = new Pool({ connectionString: database });
  const pool = new Pool({ connectionString: database, options: '-c search_path=' + schema });
  const accounts = new AuthStore(pool);
  const config = parseConfig({ NODE_ENV: 'test', SLACK_CLIENT_ID: 'local-test', SLACK_CLIENT_SECRET: 'local-test',
    SLACK_REDIRECT_URI: 'https://callback.example/api/integrations/slack/callback',
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'), MAX_EMAILS_PER_HOUR_PER_SENDER: '1' });
  const hook = 'https://hooks.slack.com/services/TTEST/BTEST/test-secret';
  const provider = vi.fn(async () => Response.json({ ok: true, team: { name: 'Test workspace' },
    incoming_webhook: { channel: '#sandbox', url: hook } }));
  const app = express();
  const path = '/api/integrations/slack';
  app.use(path, slackRoutes(config, pool, accounts, provider));
  let alice: string, bob: string, owner: string;
  beforeAll(async () => {
    await admin.query('CREATE SCHEMA ' + schema);
    await migrate(pool);
    const login = (name: string) => accounts.signIn({ subject: name, email: name+'@example.invalid', name, avatar: null });
    const token = await login('alice');
    owner = (await accounts.account(token))!.id;
    alice = 'outbox_session=' + token;
    bob = 'outbox_session=' + await login('bob');
  });
  afterAll(async () => {
    await pool.end();
    await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await admin.end();
  });
  const start = () => request(app).post(path+'/start').set('Cookie',alice).set('Origin',config.WEB_ORIGIN);
  const finish = (state: string, cookie: string) => request(app).get(path+'/finish').query({ state, code: 'grant' }).set('Cookie',cookie);
  const status = (cookie: string) => request(app).get(path).set('Cookie',cookie);
  async function connect() {
    const url = new URL((await start()).body.url);
    expect(url.origin).toBe('https://slack.com');
    const state = url.searchParams.get('state')!;
    const callback = await request(app).get(path+'/callback').query({ state, code: 'grant' }).expect(302);
    expect(new URL(callback.headers.location).origin).toBe(config.WEB_ORIGIN);
    expect((await finish(state,bob)).headers.location).toMatch(/expired$/);
    expect((await finish(state,alice)).headers.location).toMatch(/connected$/);
    expect((await finish(state,alice)).headers.location).toMatch(/expired$/);
  }
  async function hitLimit(sender: string) {
    const result = await schedule(pool,owner,randomUUID(),{
      sender, recipients: ['demo@example.invalid'], startAt: new Date().toISOString(), delayMs: 0, hourlyLimit: 1,
      subject: 'Test', body: 'Check' },1);
    const { rows } = await pool.query('SELECT id FROM deliveries WHERE campaign_id=$1',[result.id]);
    return admit(pool, rows[0].id, config);
  }
  it('posts once per sender window, retries throttling, and drops pending alerts when disconnected', async () => {
    await request(app).post(path+'/start').expect(401);
    await request(app).post(path+'/start').set('Cookie',alice).expect(403);
    await hitLimit('before@example.invalid');
    await connect();
    expect((await status(bob)).body.connection).toBeNull();
    expect((await status(alice)).body.connection).toEqual({ workspace: 'Test workspace', channel: '#sandbox', latestAlert: null });
    const stored = await pool.query('SELECT encrypted_hook FROM slack_connections');
    expect(stored.rows[0].encrypted_hook).not.toContain('test-secret');
    expect(await dispatchAlert(pool,config.TOKEN_ENCRYPTION_KEY!,provider)).toBe(false);
    await hitLimit('box@example.invalid');
    await hitLimit('box@example.invalid');
    expect((await pool.query('SELECT id FROM slack_alerts')).rowCount).toBe(1);
    const post = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('wait',{status:429,headers:{'Retry-After':'60'}}))
      .mockResolvedValueOnce(new Response('ok'));
    await dispatchAlert(pool,config.TOKEN_ENCRYPTION_KEY!,post);
    expect(await dispatchAlert(pool,config.TOKEN_ENCRYPTION_KEY!,post)).toBe(false);
    await pool.query('UPDATE slack_alerts SET next_attempt=now()');
    await Promise.all([dispatchAlert(pool,config.TOKEN_ENCRYPTION_KEY!,post),dispatchAlert(pool,config.TOKEN_ENCRYPTION_KEY!,post)]);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][0]).toBe(hook);
    expect(JSON.parse(String(post.mock.calls[1][1]?.body)).text).toContain('box@example.invalid reached its hourly limit of 1');
    expect((await status(alice)).body.connection.latestAlert).toBe('sent');
    await hitLimit('other@example.invalid');
    await request(app).delete(path).set('Origin',config.WEB_ORIGIN).set('Cookie',alice).expect(200);
    await connect();
    expect(await dispatchAlert(pool,config.TOKEN_ENCRYPTION_KEY!,post)).toBe(false);
    await hitLimit('reconnected@example.invalid');
    expect((await status(alice)).body.connection.latestAlert).toBe('pending');
  });
});
