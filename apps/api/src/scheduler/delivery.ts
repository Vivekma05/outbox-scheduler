import type { Pool, PoolClient } from 'pg';
import type { AppConfig } from '../config.js';
import { transaction } from '../db.js';
import type { Attachment } from './content.js';

export interface Outgoing {
  id: string; sender: string; recipient: string; subject: string; body: string;
  html: string | null; attachments: Attachment[];
}
type Candidate = Outgoing & {
  status: string; due_at: Date; user_id: string; campaign_id: string; delay_ms: number;
  hourly_limit: number; hour_window: Date | null; used: number; attempts: number;
};
type Admission = { kind: 'done' } | { kind: 'wait'; at: number } | { kind: 'send'; mail: Candidate };
type Limits = Pick<AppConfig, 'MIN_SEND_DELAY_MS' | 'MAX_EMAILS_PER_HOUR_PER_SENDER'>;
const HOUR = 3_600_000;
export const SMTP_LEASE = 5 * 60_000;

async function defer(db: PoolClient, id: string, at: number): Promise<Admission> {
  await db.query('UPDATE deliveries SET due_at=$2 WHERE id=$1', [id, new Date(at)]);
  return { kind: 'wait', at };
}

export async function admit(pool: Pool, id: string, limits: Limits): Promise<Admission> {
  return transaction(pool, async db => {
    const result = await db.query<Candidate>(
      `SELECT d.id,d.status,d.recipient,d.due_at,d.attempts,d.campaign_id,c.sender,c.user_id,c.subject,c.body,
              c.hourly_limit,c.hour_window,c.used,c.delay_ms,c.html,c.attachments
       FROM deliveries d JOIN campaigns c ON c.id=d.campaign_id WHERE d.id=$1 FOR UPDATE OF d,c`, [id],
    );
    const mail = result.rows[0];
    if (!mail || mail.status !== 'scheduled') return { kind: 'done' };
    await db.query('INSERT INTO sender_capacity(sender) VALUES ($1) ON CONFLICT DO NOTHING', [mail.sender]);
    const slot = (await db.query<{
      active_delivery: string | null; available_at: Date | number; hour_window: Date | null; used: number;
    }>('SELECT * FROM sender_capacity WHERE sender=$1 FOR UPDATE', [mail.sender])).rows[0]!;
    // Read the database clock after both locks are acquired, including on an hour boundary.
    const now: number = (await db.query('SELECT clock_timestamp() AS t')).rows[0].t.getTime();
    if (mail.due_at.getTime() > now) return { kind: 'wait', at: mail.due_at.getTime() };
    const window = Math.floor(now / HOUR) * HOUR;
    const senderUsed = slot.hour_window?.getTime() === window ? slot.used : 0;
    const batchUsed = mail.hour_window?.getTime() === window ? mail.used : 0;
    const max = limits.MAX_EMAILS_PER_HOUR_PER_SENDER;
    async function recordLimit(scope: string) {
      await db.query(
        `WITH hit AS (
           INSERT INTO limit_events(user_id,sender,scope,hour_window) VALUES ($1,$2,$3,$4)
           ON CONFLICT DO NOTHING RETURNING user_id,sender,scope,hour_window
         )
         INSERT INTO slack_alerts(connection_id,sender,hour_window,sender_limit)
         SELECT c.id,hit.sender,hit.hour_window,$5 FROM hit JOIN slack_connections c USING (user_id)
         WHERE hit.scope='sender' ON CONFLICT DO NOTHING`,
        [mail!.user_id, mail!.sender, scope, new Date(window), max],
      );
    }
    if (senderUsed >= max || batchUsed >= mail.hourly_limit) {
      if (senderUsed >= max) await recordLimit('sender');
      if (batchUsed >= mail.hourly_limit) await recordLimit(mail.campaign_id);
      return defer(db, id, window + HOUR);
    }

    const available = Number(slot.available_at);
    if (available > now) {
      // During SMTP the lease is a crash deadline. Recheck sooner for normal completion.
      const next = slot.active_delivery ? Math.min(available, now + Math.max(250, limits.MIN_SEND_DELAY_MS)) : available;
      return defer(db, id, next);
    }
    await db.query('UPDATE sender_capacity SET active_delivery=$2,available_at=$3,hour_window=$4,used=$5 WHERE sender=$1',
      [mail.sender, id, new Date(now + SMTP_LEASE), new Date(window), senderUsed + 1]);
    await db.query('UPDATE campaigns SET hour_window=$2,used=$3 WHERE id=$1',
      [mail.campaign_id, new Date(window), batchUsed + 1]);
    await db.query("UPDATE deliveries SET status='sending',claimed_at=$2,attempts=attempts+1 WHERE id=$1", [id, new Date(now)]);
    if (senderUsed + 1 === max) await recordLimit('sender');
    if (batchUsed + 1 === mail.hourly_limit) await recordLimit(mail.campaign_id);
    return { kind: 'send', mail };
  });
}

type Outcome = 'sent' | 'failed' | 'uncertain' | 'retry';
function smtpFailure(error: unknown, previousAttempts: number): { outcome: Outcome; detail: string } {
  const e = error as { code?: string; responseCode?: number } | null;
  const code = e?.responseCode ?? 0;
  const preConnect = ['EDNS', 'ECONNREFUSED'].includes(e?.code ?? '');
  if (preConnect || (code >= 400 && code < 500)) {
    return { outcome: previousAttempts < 2 ? 'retry' : 'failed', detail: 'Temporary SMTP failure' };
  }
  if ((code >= 500 && code < 600) || ['ENOSENDER','EAUTH','EENVELOPE'].includes(e?.code ?? '')) {
    return { outcome: 'failed', detail: 'SMTP account or message rejected' };
  }
  return { outcome: 'uncertain', detail: 'SMTP acceptance could not be confirmed' };
}

export async function deliver(
  pool: Pool, id: string, limits: Limits, send: (mail: Outgoing) => Promise<string | null>,
): Promise<number | undefined> {
  const admission = await admit(pool, id, limits);
  if (admission.kind === 'done') return;
  if (admission.kind === 'wait') return admission.at;
  const { mail } = admission;
  let outcome: Outcome = 'sent';
  let detail: string | null = null;
  let preview: string | null = null;
  try { preview = await send(mail); }
  catch (error) { ({ outcome, detail } = smtpFailure(error, mail.attempts)); }

  return transaction(pool, async db => {
    const retry = outcome === 'retry';
    const updated = await db.query<{ due_at: Date }>(
      `UPDATE deliveries SET status=$2,detail=$3,preview_url=$4,
         finished_at=CASE WHEN $5 THEN NULL ELSE clock_timestamp() END,
         due_at=CASE WHEN $5 THEN clock_timestamp()+$6 * interval '1 second' ELSE due_at END
       WHERE id=$1 AND status IN ('sending','uncertain') RETURNING due_at`,
      [id, retry ? 'scheduled' : outcome, detail, preview, retry, 5 * 2 ** mail.attempts],
    );
    await db.query(
      `UPDATE sender_capacity SET active_delivery=NULL,available_at=clock_timestamp()+$3 * interval '1 millisecond'
       WHERE sender=$1 AND active_delivery=$2`, [mail.sender, id, Math.max(mail.delay_ms, limits.MIN_SEND_DELAY_MS)],
    );
    return retry ? updated.rows[0]?.due_at.getTime() : undefined;
  });
}
