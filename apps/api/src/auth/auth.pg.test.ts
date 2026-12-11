import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { parseConfig } from '../config.js';
import { migrate } from '../db.js';
import { AuthStore } from './store.js';
import type { GoogleProvider } from './google.js';

const connectionString = process.env.TEST_DATABASE_URL;
const config = parseConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const schema = 'auth_test_' + randomUUID().replaceAll('-', '');
const provider: GoogleProvider = {
  authorizationUrl(state) { return 'https://accounts.google.com/?state=' + state; },
  async identify(code) {
    return { subject: code, email: code + '@example.test', name: code, avatar: null };
  },
};

describe.skipIf(!connectionString)('OAuth routes with PostgreSQL', () => {
  const admin = new Pool({ connectionString });
  const poolOptions = { connectionString, options: '-c search_path=' + schema };
  const pool = new Pool(poolOptions);
  const app = createApp(config, new AuthStore(pool), provider);

  beforeAll(async () => {
    await admin.query('CREATE SCHEMA ' + schema);
    await Promise.all([migrate(pool), migrate(pool)]);
  });
  afterAll(async () => {
    await pool.end();
    await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await admin.end();
  });

  async function begin() {
    const agent = request.agent(app);
    const response = await agent.get('/api/auth/google/start').expect(302);
    const state = new URL(response.headers.location).searchParams.get('state');
    expect(state).toBeTruthy();
    return { agent, state: state! };
  }

  it('binds the challenge to the browser and consumes it only once under concurrent callbacks', async () => {
    const { agent, state } = await begin();
    const query = { state, code: 'one-use' };
    const path = '/api/auth/google/callback';
    await request(app).get(path).query(query).expect(302).expect('Location', /expired/);
    const other = await begin();
    await other.agent.get(path).query(query).expect(302).expect('Location', /expired/);
    const callbacks = await Promise.all([agent.get(path).query(query), agent.get(path).query(query)]);
    expect(callbacks.map(res => new URL(res.headers.location).pathname).sort()).toEqual(['/', '/dashboard']);
    await agent.get('/api/auth/me').expect(200);
  });

  it('preserves sessions across new app instances and revokes only the signed-out session', async () => {
    const first = await begin();
    const signed = await first.agent.get('/api/auth/google/callback').query({ state: first.state, code: 'alice' });
    const cookie = (signed.headers['set-cookie'] as unknown as string[]).find(value => value.startsWith('outbox_session='))!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const sessionCookie = cookie.split(';')[0]!;
    const second = await begin();
    await second.agent.get('/api/auth/google/callback').query({ state: second.state, code: 'bob' });
    const newPool = new Pool(poolOptions);
    try {
      const restarted = createApp(config, new AuthStore(newPool), provider);
      const profile = await request(restarted).get('/api/auth/me').set('Cookie', sessionCookie).expect(200);
      expect(profile.body.user.email).toBe('alice@example.test');
      await request(restarted).post('/api/auth/logout').set('Cookie', sessionCookie)
        .set('Origin', 'https://unrelated.example').expect(403);
      await request(restarted).post('/api/auth/logout').set('Cookie', sessionCookie)
        .set('Origin', config.WEB_ORIGIN).expect(200);
      await request(app).get('/api/auth/me').set('Cookie', sessionCookie).expect(401);
      const bob = await second.agent.get('/api/auth/me').expect(200);
      expect(bob.body.user.email).toBe('bob@example.test');
      expect(bob.body.user.id).not.toBe(profile.body.user.id);
    } finally {
      await newPool.end();
    }
  });

  it('expires stale requests and sessions and keeps a stable identity across email changes', async () => {
    const store = new AuthStore(pool);
    const flow = await store.begin();
    await pool.query("UPDATE login_attempts SET expires_at = now() - interval '1 second' WHERE nonce = $1", [flow.nonce]);
    expect(await store.consume(flow.state, flow.browser)).toBeUndefined();
    const identity = { subject: 'stable', email: 'old@example.test', name: 'Example', avatar: null };
    const oldToken = await store.signIn(identity);
    const old = await store.account(oldToken);
    const newToken = await store.signIn({ ...identity, email: 'new@example.test' });
    expect(await store.account(newToken)).toMatchObject({ id: old!.id, email: 'new@example.test' });
    await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1", [old!.id]);
    expect(await store.account(newToken)).toBeUndefined();
  });

  it('consumes a cancelled attempt without starting a session', async () => {
    const { agent, state } = await begin();
    await agent.get('/api/auth/google/callback').query({ state, error: 'access_denied' })
      .expect(302).expect('Location', /cancelled/);
    await agent.get('/api/auth/me').expect(401);
    await agent.get('/api/auth/google/callback').query({ state, code: 'late' })
      .expect(302).expect('Location', /expired/);
  });
});
