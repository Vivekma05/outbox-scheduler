import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { openDatabase } from './db.js';
import { AuthStore } from './auth/store.js';
import { createApp } from './app.js';
import { parseConfig } from './config.js';

const config = parseConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const pool = openDatabase(config.DATABASE_URL);
const app = createApp(config, new AuthStore(pool));
afterAll(() => pool.end());

describe('API boundary', () => {
  it('reports liveness without claiming database or queue readiness', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', service: 'outbox-api', version: '0.1.0' });
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('reports missing Google credentials without creating a session', async () => {
    const res = await request(app).get('/api/auth/google');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('GOOGLE_UNCONFIGURED');
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('returns a consistent JSON error for unknown routes', async () => {
    const res = await request(app).get('/api/missing');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('rejects malformed JSON without exposing stack traces', async () => {
    const res = await request(app).post('/api/missing')
      .set('Content-Type', 'application/json').send('{bad json');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
    expect(res.body.error.requestId).toEqual(expect.any(String));
    expect(res.body.error.stack).toBeUndefined();
  });

  it('allows the configured web origin to use credentials', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not grant cross-origin access to an unrelated origin', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'https://unrelated.example');
    expect(res.headers['access-control-allow-origin']).not.toBe('https://unrelated.example');
  });
});

describe('configuration', () => {
  it('rejects invalid ports and origins before the server starts', () => {
    expect(() => parseConfig({ PORT: '0' })).toThrow();
    expect(() => parseConfig({ PORT: 'not-a-number' })).toThrow();
    expect(() => parseConfig({ WEB_ORIGIN: 'not-a-url' })).toThrow();
  });
});
