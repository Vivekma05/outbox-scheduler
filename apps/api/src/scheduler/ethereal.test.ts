import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { Pool } from 'pg';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { AuthStore } from '../auth/store.js';
import { parseConfig } from '../config.js';
import { migrate } from '../db.js';
import { deliveryWorker, publish, redisConnection } from './queue.js';
import { etherealTransport, loadSenders } from './senders.js';

// Explicit opt-in because the test connects to Ethereal. The schema and queue
// are disposable and never contain users or campaigns from the running app.
it.skipIf(process.env.TEST_ETHEREAL !== '1')('delivers a scheduled message through Ethereal after restarting the worker', async () => {
  const connectionString = process.env.TEST_DATABASE_URL;
  const redis = process.env.TEST_REDIS_URL;
  if (!connectionString || !redis) throw new Error('Set TEST_DATABASE_URL and TEST_REDIS_URL before running the live test.');
  const config = parseConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent', REDIS_URL: redis,
    ETHEREAL_SENDERS_FILE: process.env.ETHEREAL_SENDERS_FILE });
  const mailboxes = loadSenders(config.ETHEREAL_SENDERS_FILE);
  if (!mailboxes.length) throw new Error('Run npm run smtp:setup before testing Ethereal.');
  const name = 'smtp_test_' + randomUUID().replaceAll('-', '');
  const admin = new Pool({ connectionString });
  const pool = new Pool({ connectionString, options: '-c search_path=' + name });
  const queue = new Queue(name, { connection: redisConnection(redis) });
  const startWorker = () => deliveryWorker(pool, config, etherealTransport(mailboxes), name);
  let worker: ReturnType<typeof startWorker> | undefined;
  try {
    await admin.query('CREATE SCHEMA ' + name);
    await migrate(pool);
    const app = createApp(config, pool, undefined, mailboxes);
    const auth = new AuthStore(pool);
    const token = await auth.signIn({ subject: name, name: 'Test', email: 'test@example.invalid', avatar: null });
    const cookie = 'outbox_session=' + token;
    worker = startWorker();
    await worker.waitUntilReady();
    const start = Date.now() + 3500;
    const payload = {
      sender: mailboxes[0]!.user, recipients: ['stage3@example.invalid'], startAt: new Date(start).toISOString(),
      subject: 'Delivery after restart', body: 'Synthetic scheduler integration check', delayMs: 2000, hourlyLimit: 1,
    };
    const submit = () => request(app).post('/api/mail/schedules').set('Cookie', cookie)
      .set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', name).send(payload);
    await submit().expect(201);
    await publish(pool, queue);
    const pending = await request(app).get('/api/mail/emails?view=scheduled').set('Cookie', cookie).expect(200);
    const id = pending.body.items[0].id;
    await worker.close();
    expect(await (await queue.getJob(id))?.getState()).toBe('delayed');
    worker = startWorker();
    await vi.waitFor(async () => {
      const sent = await request(app).get('/api/mail/emails?view=sent').set('Cookie', cookie).expect(200);
      expect(sent.body.items).toHaveLength(1);
      expect(sent.body.items[0]).toMatchObject({
        id, status: 'sent', previewUrl: expect.stringMatching(/^https:\/\/ethereal\.email\/message\//),
      });
    }, { interval: 400, timeout: 45_000 });
    await submit().expect(200);
    const result = await pool.query('SELECT attempts,claimed_at FROM deliveries');
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].attempts).toBe(1);
    expect(result.rows[0].claimed_at.getTime()).toBeGreaterThanOrEqual(start);
  } finally {
    await worker?.close();
    await queue.obliterate({ force: true });
    await queue.close();
    await pool.end();
    await admin.query('DROP SCHEMA IF EXISTS ' + name + ' CASCADE');
    await admin.end();
  }
}, 60_000);
