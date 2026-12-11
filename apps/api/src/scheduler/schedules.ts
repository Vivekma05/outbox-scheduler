import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { transaction } from '../db.js';
import type { Schedule } from './input.js';

export async function schedule(pool: Pool, userId: string, key: string, input: Schedule, minDelay: number) {
  const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const spacing = Math.max(minDelay, input.delayMs);
  return transaction(pool, async db => {
    const created = await db.query<{ id: string }>(
      `INSERT INTO campaigns(user_id,request_key,request_hash,sender,subject,body,delay_ms,hourly_limit,recipient_count)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(user_id,request_key) DO NOTHING RETURNING id`,
      [userId, key, digest, input.sender, input.subject, input.body, spacing, input.hourlyLimit, input.recipients.length],
    );
    if (!created.rowCount) {
      const existing = await db.query<{ id: string; request_hash: string }>(
        'SELECT id,request_hash FROM campaigns WHERE user_id=$1 AND request_key=$2', [userId, key],
      );
      const previous = existing.rows[0]!;
      return { status: previous.request_hash === digest ? 200 : 409, id: previous.id };
    }
    const id = created.rows[0]!.id;
    await db.query(
      `INSERT INTO deliveries(campaign_id,recipient,position,due_at)
       SELECT $1,address,ordinal,$2::timestamptz + ((ordinal - 1) * $3::bigint) * interval '1 millisecond'
       FROM unnest($4::text[]) WITH ORDINALITY AS leads(address,ordinal)`,
      [id, input.startAt, spacing, input.recipients],
    );
    return { status: 201, id };
  });
}

export async function listDeliveries(pool: Pool, userId: string, view: 'scheduled' | 'sent', offset: number) {
  const states = view === 'scheduled' ? ['scheduled','sending'] : ['sent','failed','uncertain'];
  const result = await pool.query(
    `SELECT d.id,c.id AS "campaignId",c.sender,d.recipient,c.subject,d.due_at AS "scheduledAt",
            d.finished_at AS "finishedAt",d.status,d.preview_url AS "previewUrl",d.detail
     FROM deliveries d JOIN campaigns c ON c.id=d.campaign_id
     WHERE c.user_id=$1 AND d.status=ANY($2)
     ORDER BY ${view === 'scheduled' ? 'd.due_at ASC' : 'd.finished_at DESC'},d.id
     LIMIT 51 OFFSET $3`, [userId, states, offset],
  );
  return { items: result.rows.slice(0,50), nextOffset: result.rows.length > 50 ? offset + 50 : null };
}
