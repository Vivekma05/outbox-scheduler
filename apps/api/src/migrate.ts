import { openDatabase, migrate } from './db.js';
import { parseConfig } from './config.js';

const pool = openDatabase(parseConfig(process.env).DATABASE_URL);
try {
  await migrate(pool);
  console.log('Database migrations are up to date.');
} finally {
  await pool.end();
}
