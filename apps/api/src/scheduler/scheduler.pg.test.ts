import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { AuthStore } from '../auth/store.js';
import { parseConfig } from '../config.js';
import { migrate } from '../db.js';
import { admit, deliver, type Outgoing } from './delivery.js';
import { deliveryWorker, publish, recoverStale, redisConnection, relay } from './queue.js';
import { schedule } from './schedules.js';
import { MailSearch } from './search.js';

const connectionString = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.TEST_REDIS_URL;
const schema = 'delivery_test_' + randomUUID().replaceAll('-', '');
const config = parseConfig({
  NODE_ENV: 'test', LOG_LEVEL: 'silent', MIN_SEND_DELAY_MS: '35',
  MAX_EMAILS_PER_HOUR_PER_SENDER: '10', REDIS_URL: redisUrl,
  ELASTICSEARCH_URL: process.env.TEST_ELASTICSEARCH_URL,
  ELASTICSEARCH_INDEX: schema,
});
const sender = 'test@ethereal.email';
const requestBody = {
  sender, recipients: ['first@example.test'], subject: 'Check in', body: 'Hello',
  delayMs: 30, hourlyLimit: 5, startAt: new Date(Date.now() - 60_000).toISOString(),
};

describe.skipIf(!connectionString)('persistent mail delivery', () => {
  const admin = new Pool({ connectionString });
  const pool = new Pool({ connectionString, options: '-c search_path=' + schema });
  const auth = new AuthStore(pool);
  const app = createApp(config, pool, undefined, [{ user: sender, label: 'Test', pass: 'never-return-this' }]);
  let userId: string;
  let cookie: string;
  let otherCookie: string;

  beforeAll(async () => {
    await admin.query('CREATE SCHEMA ' + schema);
    await migrate(pool);
    const signIn = (name: string) => auth.signIn({ subject: name, email: name+'@example.test', name, avatar: null });
    const token = await signIn('Alice');
    userId = (await auth.account(token))!.id;
    cookie = 'outbox_session=' + token;
    otherCookie = 'outbox_session=' + await signIn('Bob');
  });

  afterAll(async () => {
    if (process.env.TEST_ELASTICSEARCH_URL) {
      await fetch(config.ELASTICSEARCH_URL + '/' + schema, { method: 'DELETE' });
    }
    await pool.end();
    await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await admin.end();
  });

  async function createDelivery(mailbox: string, hourlyLimit = 5) {
    const result = await schedule(pool, userId, randomUUID(), {
      ...requestBody, sender: mailbox, hourlyLimit,
    }, config.MIN_SEND_DELAY_MS);
    return (await pool.query<{ id: string }>('SELECT id FROM deliveries WHERE campaign_id=$1', [result.id])).rows[0]!.id;
  }

  it('validates the caller and the sender, hides secrets, and rejects malformed recipients', async () => {
    await request(app).get('/api/mail/senders').expect(401);
    const response = await request(app).get('/api/mail/senders').set('Cookie', cookie).expect(200);
    expect(response.body.senders).toEqual([{ email: sender, label: 'Test' }]);
    const post = () => request(app).post('/api/mail/schedules').set('Cookie', cookie).set('Idempotency-Key', 'test');
    await post().set('Origin', 'https://other.example').send(requestBody).expect(403);
    await post().set('Origin', config.WEB_ORIGIN).send({ ...requestBody, sender: 'other@example.test' }).expect(400);
    await post().set('Origin', config.WEB_ORIGIN).send({ ...requestBody, recipients: ['bad address'] }).expect(400);
  });

  it('deduplicates concurrent requests, rejects key reuse with different content and isolates lists', async () => {
    const submit = (body: string) => request(app).post('/api/mail/schedules')
      .set('Cookie', cookie).set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', 'batch-1000')
      .send({ ...requestBody, body, startAt: '2036-03-01T00:00:00Z',
        recipients: [...Array.from({ length: 1000 }, (_, n) => 'lead'+n+'@example.test'), ' LEAD1@example.test '] });
    const results = await Promise.all([submit('Hi'), submit('Hi')]);
    expect(results.map(res => res.status).sort()).toEqual([200, 201]);
    expect(results[0].body).toEqual({ id: results[1].body.id, recipientCount: 1000 });
    await submit('Changed').expect(409);
    const count = await pool.query('SELECT count(*)::int AS n FROM deliveries WHERE campaign_id=$1', [results[0].body.id]);
    expect(count.rows[0].n).toBe(1000);
    const inbox = await request(app).get('/api/mail/emails').set('Cookie', cookie).expect(200);
    expect(inbox.body.items).toHaveLength(50);
    expect(inbox.body.nextOffset).toBe(50);
    const other = await request(app).get('/api/mail/emails').set('Cookie', otherCookie).expect(200);
    expect(other.body.items).toEqual([]);
  });

  it('finds a rich email before and after indexing and protects its detail and star', async () => {
    const file = { name: 'brief.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-1.4\n%%EOF').toString('base64') };
    const created = await request(app).post('/api/mail/schedules').set('Cookie', cookie)
      .set('Origin', config.WEB_ORIGIN).set('Idempotency-Key', 'dashboard')
      .send({ ...requestBody, subject: 'Quarterly brief', html: '<p><strong>Hello</strong></p>', attachments: [file] }).expect(201);
    const lookup = () => request(app).get('/api/mail/emails?q=arterly').set('Cookie', cookie).expect(200);
    const first = await lookup();
    expect(first.body.items).toHaveLength(1);
    const id = first.body.items[0].id;
    if (process.env.TEST_ELASTICSEARCH_URL) {
      const search = new MailSearch(config);
      await search.ensureIndex();
      await search.indexBatch(pool);
      expect((await search.find(userId, 'arterly')).campaigns).toContain(created.body.id);
      expect((await lookup()).body.items[0].id).toBe(id);
    }
    const path = '/api/mail/emails/' + id;
    await request(app).get(path).set('Cookie', otherCookie).expect(404);
    const detail = await request(app).get(path).set('Cookie', cookie).expect(200);
    expect(detail.body).toMatchObject({ html: '<p><strong>Hello</strong></p>', attachments: [file] });
    const star = (session: string) => request(app).put(path + '/star').set('Origin', config.WEB_ORIGIN)
      .set('Cookie', session).send({ starred: true });
    await star(otherCookie).expect(404);
    await star(cookie).expect(200);
    const saved = await request(app).get('/api/mail/emails?starred=true').set('Cookie', cookie).expect(200);
    expect(saved.body.items.map((row: { id: string }) => row.id)).toEqual([id]);
    if (redisUrl) {
      const queue = await request(app).get('/api/mail/queue').set('Cookie', cookie).expect(200);
      expect(queue.body.counts).toHaveProperty('delayed');
    }
  });

  it('shares a fixed hourly budget across campaigns and workers and delays overflow', async () => {
    const mailbox = 'capped@example.test';
    const ids = await Promise.all([createDelivery(mailbox), createDelivery(mailbox), createDelivery(mailbox)]);
    const send = vi.fn(async () => null);
    const limits = { ...config, MAX_EMAILS_PER_HOUR_PER_SENDER: 1 };
    const results = await Promise.all(ids.map(id => deliver(pool, id, limits, send)));
    expect(send).toHaveBeenCalledTimes(1);
    const deferred = results.filter(t => t !== undefined);
    expect(deferred).toHaveLength(2);
    expect(deferred[0]).toBe(deferred[1]);
    expect(deferred[0]! % 3_600_000).toBe(0);
    expect(deferred[0]!).toBeGreaterThan(Date.now());
    const events = await pool.query('SELECT scope FROM limit_events WHERE sender=$1', [mailbox]);
    expect(events.rows).toEqual([{ scope: 'sender' }]);
    await pool.query("UPDATE sender_capacity SET hour_window=hour_window-interval '1 hour', available_at=now() WHERE sender=$1", [mailbox]);
    const pending = ids[results.findIndex(t => t !== undefined)]!;
    await pool.query('UPDATE deliveries SET due_at=now() WHERE id=$1', [pending]);
    await deliver(pool, pending, limits, send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('reserves the sender until handoff completes and then enforces the configured delay', async () => {
    const mailbox = 'paced@example.test';
    const first = await createDelivery(mailbox);
    const second = await createDelivery(mailbox);
    const limits = { ...config, MIN_SEND_DELAY_MS: 2000 };
    const send = vi.fn(async () => {
      expect((await admit(pool, second, limits)).kind).toBe('wait');
      return 'https://ethereal.email/message/example';
    });
    await Promise.all([deliver(pool, first, limits, send), deliver(pool, first, limits, send)]);
    await deliver(pool, first, limits, send);
    expect(send).toHaveBeenCalledTimes(1);
    const gap = await pool.query(
      `SELECT extract(epoch FROM (s.available_at-d.finished_at)) AS seconds
       FROM sender_capacity s, deliveries d WHERE s.sender=$1 AND d.id=$2`, [mailbox, first]);
    expect(Number(gap.rows[0].seconds)).toBeGreaterThanOrEqual(2);
    const sent = await request(app).get('/api/mail/emails?view=sent').set('Cookie', cookie).expect(200);
    expect(sent.body.items).toContainEqual(expect.objectContaining({ id: first, status: 'sent' }));
  });

  it('delays a rejected attempt, stops on permanent errors and quarantines ambiguous handoffs', async () => {
    const temporary = await createDelivery('temporary@example.test');
    const rejected = await createDelivery('permanent@example.test');
    const lost = await createDelivery('lost@example.test');
    const interrupted = await createDelivery('interrupted@example.test');
    const retry = await deliver(pool, temporary, config, async () => { throw { responseCode: 451 }; });
    expect(retry!).toBeGreaterThan(Date.now());
    await deliver(pool, rejected, config, async () => { throw { responseCode: 550 }; });
    await deliver(pool, lost, config, async () => { throw new Error('Connection lost after DATA'); });
    await admit(pool, interrupted, config);
    await pool.query("UPDATE deliveries SET claimed_at=now()-interval '6 minutes' WHERE id=$1", [interrupted]);
    await recoverStale(pool);
    const send = vi.fn(async () => null);
    for (const id of [lost, interrupted, rejected]) await deliver(pool, id, config, send);
    expect(send).not.toHaveBeenCalled();
    const states = await pool.query('SELECT id,status FROM deliveries WHERE id=ANY($1::uuid[])',
      [[temporary, rejected, lost, interrupted]]);
    expect(Object.fromEntries(states.rows.map(r => [r.id, r.status]))).toEqual({
      [temporary]: 'scheduled', [rejected]: 'failed', [lost]: 'uncertain', [interrupted]: 'uncertain',
    });
  });

  it.skipIf(!redisUrl)('recovers from a lost Redis job, then sends in order across two workers', async () => {
    const name = 'test-' + randomUUID();
    const queue = new Queue(name, { connection: redisConnection(config.REDIS_URL) });
    const start = Date.now() + 1300;
    const recipients = ['one@example.test', 'two@example.test', 'three@example.test'];
    const isolated = 'queue@example.test';
    const calls: string[] = [];
    const send = async (mail: Outgoing) => {
      if (mail.sender === isolated) calls.push(mail.recipient);
      return null;
    };
    const controller = new AbortController();
    const workers: ReturnType<typeof deliveryWorker>[] = [];
    const errors: unknown[] = [];
    let running: Promise<void> | undefined;
    try {
      const campaign = await schedule(pool, userId, randomUUID(), {
        ...requestBody, sender: isolated, recipients, startAt: new Date(start).toISOString(),
      }, config.MIN_SEND_DELAY_MS);
      const ids = await pool.query('SELECT id FROM deliveries WHERE campaign_id=$1 ORDER BY position', [campaign.id]);
      await publish(pool, queue);
      const job = await queue.getJob(ids.rows[0].id);
      expect(await job?.getState()).toBe('delayed');
      expect(job?.data).toEqual({ id: ids.rows[0].id });
      expect(await queue.getJob(ids.rows[1].id)).toBeUndefined();
      await job!.remove();
      workers.push(deliveryWorker(pool, config, send, name), deliveryWorker(pool, config, send, name));
      running = relay(pool, queue, controller.signal, error => errors.push(error));
      await vi.waitFor(() => expect(calls).toEqual(recipients), { timeout: 12_000, interval: 100 });
      const result = await pool.query(
        'SELECT status,claimed_at FROM deliveries WHERE campaign_id=$1 ORDER BY position', [campaign.id]);
      expect(result.rows.every(row => row.status === 'sent')).toBe(true);
      expect(result.rows[0].claimed_at.getTime()).toBeGreaterThanOrEqual(start);
      expect(errors).toEqual([]);
    } finally {
      controller.abort();
      await running;
      await Promise.all(workers.map(worker => worker.close()));
      await queue.obliterate({ force: true });
      await queue.close();
    }
  }, 20_000);
});
