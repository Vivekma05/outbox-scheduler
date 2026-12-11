import { setTimeout as sleep } from 'node:timers/promises';
import type { Pool } from 'pg';
import { transaction } from '../db.js';
import { decryptHook } from './provider.js';

export async function dispatchAlert(pool: Pool, key: string, transport = fetch) {
  return transaction(pool, async db => {
    // Keep the row locked through the bounded HTTP request. A disconnect or
    // another worker cannot redirect an in-flight alert to a different channel.
    const { rows } = await db.query(
      `SELECT a.*,c.user_id,c.encrypted_hook FROM slack_alerts a JOIN slack_connections c ON c.id=a.connection_id
       WHERE a.status='pending' AND a.next_attempt<=now() ORDER BY a.next_attempt,a.id
       LIMIT 1 FOR SHARE OF c SKIP LOCKED FOR UPDATE OF a SKIP LOCKED`);
    const alert = rows[0];
    if (!alert) return false;
    let status = 'pending';
    let delay = Math.min(900, 2 ** (alert.attempts + 1));
    const reset = new Date(alert.hour_window.getTime() + 3600000).toISOString();
    try {
      const hook = decryptHook(alert.encrypted_hook, key, alert.user_id);
      const response = await transport(hook, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Outbox: ' + alert.sender + ' reached its hourly limit of ' +
          alert.sender_limit + '. Additional deliveries are deferred until ' + reset + '.', mrkdwn: false }),
      });
      if (response.ok && (await response.text()).trim() === 'ok') status = 'sent';
      else if (response.status === 429) delay = Math.max(delay, Math.min(86400, Number(response.headers.get('Retry-After')) || 1));
      else if (response.status < 500) status = 'failed';
    } catch { /* A transient network failure is retried separately from email delivery. */ }
    if (status === 'pending' && alert.attempts >= 7) status = 'failed';
    await db.query(`UPDATE slack_alerts SET status=$2,attempts=attempts+1,
      next_attempt=now()+$3*interval '1 second' WHERE id=$1`, [alert.id,status,delay]);
    return true;
  });
}

export async function notifySlack(pool: Pool, key: string | undefined, signal: AbortSignal, onError: (error: unknown) => void) {
  if (!key) return;
  while (!signal.aborted) {
    try { if (await dispatchAlert(pool,key)) continue; } catch (error) { onError(error); }
    await sleep(1000, undefined, { signal }).catch(() => {});
  }
}
