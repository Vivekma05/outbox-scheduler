import type { Pool } from 'pg';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AppConfig } from '../config.js';

export interface Matches { campaigns: string[]; deliveries: string[] }

// Content is immutable after scheduling. Index each subject and body once,
// and keep recipient documents small even for 5,000-address campaigns.
export class MailSearch {
  constructor(private readonly config: AppConfig) {}

  private async request(path: string, method: string, data?: string, type = 'application/json') {
    const url = this.config.ELASTICSEARCH_URL.replace(/\/$/, '') + '/' + this.config.ELASTICSEARCH_INDEX + path;
    const headers = new Headers({ 'Content-Type': type });
    if (this.config.ELASTICSEARCH_API_KEY) headers.set('Authorization', 'ApiKey ' + this.config.ELASTICSEARCH_API_KEY);
    const response = await fetch(url, { method, headers, body: data, signal: AbortSignal.timeout(5000) });
    const result = await response.json();
    if (!response.ok && result.error?.type !== 'resource_already_exists_exception') {
      throw new Error('Elasticsearch request failed (' + response.status + ')');
    }
    return result;
  }

  async ensureIndex() {
    await this.request('', 'PUT', JSON.stringify({
      settings: { number_of_replicas: 0 },
      mappings: { properties: { owner: { type: 'keyword' }, content: { type: 'wildcard' } } },
    }));
  }

  async indexBatch(pool: Pool) {
    const pending = await pool.query(
      'SELECT id,user_id,sender,subject,body FROM campaigns WHERE indexed_at IS NULL ORDER BY id LIMIT 10',
    );
    if (!pending.rowCount) return 0;
    const ids = pending.rows.map(c => c.id);
    const recipients = await pool.query(
      'SELECT id,recipient,campaign_id FROM deliveries WHERE campaign_id=ANY($1::uuid[])', [ids],
    );
    const lines: string[] = [];
    function append(id: string, owner: string, content: string) {
      lines.push(JSON.stringify({ index: { _id: id } }), JSON.stringify({ owner, content: content.toLowerCase() }));
    }
    const owners = new Map(pending.rows.map(row => [row.id, row.user_id]));
    for (const row of pending.rows) append('c' + row.id, row.user_id, [row.sender, row.subject, row.body].join('\n'));
    for (const row of recipients.rows) append('d' + row.id, owners.get(row.campaign_id), row.recipient);
    const result = await this.request('/_bulk?refresh=wait_for', 'POST', lines.join('\n') + '\n', 'application/x-ndjson');
    if (result.errors) throw new Error('Elasticsearch rejected a mailbox document');
    await pool.query('UPDATE campaigns SET indexed_at=now() WHERE id=ANY($1::uuid[])', [ids]);
    return ids.length;
  }

  async find(owner: string, term: string): Promise<Matches> {
    const literal = term.toLowerCase().replace(/[?*\\]/g, char => '\\' + char);
    const { hits } = await this.request('/_search', 'POST', JSON.stringify({
      _source: false, size: 10000, track_total_hits: true,
      query: { bool: { filter: [
        { term: { owner } }, { wildcard: { content: { value: '*' + literal + '*' } } },
      ] } },
    }));
    if (hits.total.value > hits.hits.length) throw new Error('Search exceeds a single index page');
    const matches: Matches = { campaigns: [], deliveries: [] };
    for (const { _id } of hits.hits) {
      const list = _id.startsWith('c') ? matches.campaigns : matches.deliveries;
      list.push(_id.slice(1));
    }
    return matches;
  }

  async run(pool: Pool, signal: AbortSignal, warn: (message: string) => void) {
    let ready = false;
    let warned = false;
    while (!signal.aborted) {
      try {
        if (!ready) {
          await this.ensureIndex();
          ready = true;
        }
        const count = await this.indexBatch(pool);
        warned = false;
        if (count === 10) continue;
      } catch {
        if (!warned) warn('Mailbox indexing is delayed. Search will use PostgreSQL while Elasticsearch recovers.');
        warned = true;
        ready = false;
      }
      await sleep(ready ? 2000 : 15000, undefined, { signal }).catch(() => {});
    }
  }
}
