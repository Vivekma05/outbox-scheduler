import { Queue, Worker, DelayedError, type RedisOptions } from 'bullmq';
import type { Pool } from 'pg';
import { setTimeout as sleep } from 'node:timers/promises';
import { deliver, SMTP_LEASE, type Outgoing } from './delivery.js';
import type { AppConfig } from '../config.js';

export function redisConnection(raw: string): RedisOptions {
  const url = new URL(raw);
  const db = Number(url.pathname.slice(1) || 0);
  if (!Number.isSafeInteger(db) || db < 0) throw new Error('Invalid Redis database number');
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 6379), db,
    username: decodeURIComponent(url.username) || undefined, password: decodeURIComponent(url.password) || undefined,
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}
export const queueName = 'outbox-delivery';

// Publish only the first unfinished recipient per campaign. A deferred head
// holds its place without waking every other recipient at the same time.
export async function publish(pool: Pool, queue: Queue) {
  const claimed = await pool.query<{ id: string; due_at: Date }>(
    `WITH pending AS (
       SELECT candidate.id FROM deliveries candidate
       WHERE candidate.status='scheduled' AND candidate.publish_at <= now()
         AND NOT EXISTS (
           SELECT 1 FROM deliveries earlier
           WHERE earlier.campaign_id=candidate.campaign_id
             AND earlier.position < candidate.position
             AND earlier.status IN ('scheduled','sending')
         )
       ORDER BY publish_at,due_at,position LIMIT 200 FOR UPDATE OF candidate SKIP LOCKED
     )
     UPDATE deliveries d SET publish_at=clock_timestamp()+interval '5 seconds'
     FROM pending WHERE d.id=pending.id RETURNING d.id,d.due_at`,
  );
  if (!claimed.rows.length) return 0;
  const ordered = claimed.rows.sort((a,b) => a.due_at.getTime() - b.due_at.getTime());
  await queue.addBulk(ordered.map(row => ({
    name: 'deliver', data: { id: row.id },
    opts: { jobId: row.id, delay: Math.max(0, row.due_at.getTime() - Date.now()), attempts: 3,
      backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: { age: 86400, count: 5000 }, removeOnFail: true },
  })));
  await pool.query(
    `UPDATE deliveries SET publish_at=greatest(due_at,clock_timestamp())+interval '30 seconds'
     WHERE id=ANY($1::uuid[]) AND status='scheduled'`, [ordered.map(row => row.id)],
  );
  return ordered.length;
}

export function deliveryWorker(
  pool: Pool, config: AppConfig, send: (mail: Outgoing) => Promise<string | null>, name = queueName,
) {
  return new Worker(name, async (job, token) => {
    const next = await deliver(pool, job.data.id, config, send);
    if (next !== undefined) {
      await job.moveToDelayed(next, token);
      throw new DelayedError();
    }
  }, { connection: redisConnection(config.REDIS_URL), concurrency: config.WORKER_CONCURRENCY });
}

export async function recoverStale(pool: Pool) {
  await pool.query(
    `UPDATE deliveries SET status='uncertain',finished_at=clock_timestamp(),detail='Worker stopped during SMTP handoff'
     WHERE status='sending' AND claimed_at < now()-$1 * interval '1 millisecond'`, [SMTP_LEASE],
  );
}

export async function relay(pool: Pool, queue: Queue, signal: AbortSignal, onError: (error: unknown) => void) {
  let starting = true;
  while (!signal.aborted) {
    try {
      if (starting) {
        // Stable job IDs absorb overlap with another worker or a surviving Redis job.
        await pool.query("UPDATE deliveries SET publish_at=now() WHERE status='scheduled' AND publish_at>now()");
        starting = false;
      }
      await recoverStale(pool);
      if (await publish(pool, queue) === 200) continue;
    } catch (error) { onError(error); }
    await sleep(1000, undefined, { signal }).catch(() => {});
  }
}
