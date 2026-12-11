import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const path = new URL('../.env', import.meta.url);
const env = readFileSync(path, 'utf8');
const line = /^TOKEN_ENCRYPTION_KEY=([^\r\n]*)/m;
const existing = env.match(line);
if (existing?.[1]?.trim()) {
  console.log('An encryption key is already configured.');
} else {
  const setting = 'TOKEN_ENCRYPTION_KEY=' + randomBytes(32).toString('base64');
  const next = existing ? env.replace(line, setting) : env.trimEnd() + '\n' + setting + '\n';
  writeFileSync(path, next, { mode: 0o600 });
  console.log('Saved the Slack encryption key to the local .env file.');
}
