import { Queue } from 'bullmq';
import pino from 'pino';
import { parseConfig } from './config.js';
import { openDatabase } from './db.js';
import { loadSenders, etherealTransport } from './scheduler/senders.js';
import { notifySlack } from './slack/alerts.js';
import { deliveryWorker, queueName, redisConnection, relay } from './scheduler/queue.js';

const config = parseConfig(process.env);
const log = pino({ level: config.LOG_LEVEL });
const senders = loadSenders(config.ETHEREAL_SENDERS_FILE);
if (!senders.length) throw new Error('Configure Ethereal mailboxes first. Run npm run smtp:setup.');
const pool = openDatabase(config.DATABASE_URL);
const queue = new Queue(queueName, { connection: { ...redisConnection(config.REDIS_URL), maxRetriesPerRequest: 1 } });
const worker = deliveryWorker(pool, config, etherealTransport(senders));
const stop = new AbortController();
const onError = (err: unknown) => log.error({ error: err instanceof Error ? err.name : 'Error' }, 'Delivery service error');
worker.on('error', onError);
queue.on('error', onError);
worker.on('ready', () => log.info({ concurrency: config.WORKER_CONCURRENCY }, 'Delivery worker ready'));
worker.on('failed', (job) => log.warn({ jobId: job?.id }, 'Queue attempt failed'));
process.once('SIGINT', () => stop.abort());
process.once('SIGTERM', () => stop.abort());
try {
  await Promise.all([relay(pool, queue, stop.signal, onError), notifySlack(pool, config.TOKEN_ENCRYPTION_KEY, stop.signal, onError)]);
} finally {
  await worker.close();
  await queue.close();
  await pool.end();
}
