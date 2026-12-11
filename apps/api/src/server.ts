import { createApp } from './app.js';
import { parseConfig } from './config.js';
import pino from 'pino';
import { openDatabase } from './db.js';
import { MailSearch } from './scheduler/search.js';

const config = parseConfig(process.env);
const log = pino({ level: config.LOG_LEVEL });
const pool = openDatabase(config.DATABASE_URL);
const app = createApp(config, pool);
const stop = new AbortController();
const indexing = new MailSearch(config).run(pool, stop.signal, message => log.warn(message));
const server = app.listen(config.PORT, config.HOST, () => {
  log.info({ host: config.HOST, port: config.PORT }, 'Outbox API listening');
});

server.on('error', (error) => {
  log.fatal({ err: error }, 'Could not start API');
  stop.abort();
  void indexing.then(() => pool.end());
  process.exitCode = 1;
});

let stopping = false;
function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  stop.abort();
  log.info({ signal }, 'Shutting down API');
  const timeout = setTimeout(() => process.exit(1), 10_000);
  timeout.unref();
  server.close(async (error) => {
    await indexing;
    await pool.end();
    clearTimeout(timeout);
    process.exitCode = error ? 1 : 0;
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
