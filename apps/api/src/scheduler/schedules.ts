import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { transaction } from '../db.js';
import type { Schedule } from './input.js';
import type { Matches } from './search.js';

export async function schedule(pool: Pool, userId: string, key: string, input: Schedule, minDelay: number) {
  const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const spacing = Math.max(minDelay, input.delayMs);
  return transaction(pool, async db => {
    const created = await db.query<{ id: string }>(
      `INSERT INTO campaigns(user_id,request_key,request_hash,sender,subject,body,delay_ms,hourly_limit,recipient_count,html,attachments)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(user_id,request_key) DO NOTHING RETURNING id`,
      [userId, key, digest, input.sender, input.subject, input.body, spacing, input.hourlyLimit,
        input.recipients.length, input.html ?? null, JSON.stringify(input.attachments ?? [])],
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

interface MailQuery {
  view: 'scheduled' | 'sent';
  offset: number;
  q: string;
  starred: boolean;
  status?: string;
}

const columns = `d.id,c.id AS "campaignId",c.sender,d.recipient,c.subject,d.due_at AS "scheduledAt",
  d.finished_at AS "finishedAt",d.status,d.preview_url AS "previewUrl",d.detail,d.starred`;

export async function listDeliveries(pool: Pool, userId: string, query: MailQuery, matches?: Matches) {
  const { view, offset, q, starred, status } = query;
  const states = view === 'scheduled' ? ['scheduled','sending'] : ['sent','failed','uncertain'];
  // The relational join enforces ownership and live status even with stale search documents.
  const result = await pool.query(
    `SELECT ${columns},left(c.body,200) AS snippet,jsonb_array_length(c.attachments) AS "attachmentCount"
     FROM deliveries d JOIN campaigns c ON c.id=d.campaign_id
     WHERE c.user_id=$1 AND d.status=ANY($2)
       AND (NOT $4::boolean OR d.starred) AND ($5::text IS NULL OR d.status=$5)
       AND ($6::text = '' OR c.id=ANY($7::uuid[]) OR d.id=ANY($8::uuid[])
         OR (($9::boolean OR c.indexed_at IS NULL)
           AND strpos(lower(concat_ws(chr(10),c.sender,d.recipient,c.subject,c.body)),lower($6)) > 0))
     ORDER BY ${view === 'scheduled' ? 'd.due_at ASC' : 'd.finished_at DESC'},d.id
     LIMIT 51 OFFSET $3`, [userId, states, offset, starred, status, q, matches?.campaigns ?? [],
       matches?.deliveries ?? [], !matches],
  );
  const counts = await pool.query(
    `SELECT count(*) FILTER (WHERE d.status IN ('scheduled','sending'))::int AS scheduled,
            count(*) FILTER (WHERE d.status IN ('sent','failed','uncertain'))::int AS sent
     FROM deliveries d JOIN campaigns c ON c.id=d.campaign_id WHERE c.user_id=$1`, [userId],
  );
  return { items: result.rows.slice(0,50), counts: counts.rows[0], nextOffset: result.rows.length > 50 ? offset + 50 : null };
}

export async function deliveryDetail(pool: Pool, userId: string, id: string) {
  const result = await pool.query(
    `SELECT ${columns},c.body,c.html,c.attachments FROM deliveries d JOIN campaigns c ON c.id=d.campaign_id
     WHERE c.user_id=$1 AND d.id=$2`, [userId, id],
  );
  return result.rows[0];
}
