import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';

export interface GoogleProfile {
  subject: string;
  email: string;
  name: string;
  avatar: string | null;
}
export interface Account extends Omit<GoogleProfile, 'subject'> { id: string }
export interface Challenge { verifier: string; nonce: string }

export const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
export const ATTEMPT_MS = 10 * 60 * 1000;
const secret = () => randomBytes(32).toString('base64url');
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export class AuthStore {
  constructor(private readonly pool: Pool) {}

  async begin() {
    const state = secret();
    const browser = secret();
    const verifier = secret();
    const nonce = secret();
    await this.pool.query('DELETE FROM login_attempts WHERE expires_at <= now()');
    await this.pool.query(
      `INSERT INTO login_attempts(state_hash, browser_hash, verifier, nonce, expires_at)
       VALUES ($1, $2, $3, $4, now() + $5 * interval '1 millisecond')`,
      [hash(state), hash(browser), verifier, nonce, ATTEMPT_MS],
    );
    return { state, browser, verifier, nonce };
  }

  async consume(state: string, browser: string): Promise<Challenge | undefined> {
    const result = await this.pool.query<Challenge>(
      `DELETE FROM login_attempts
       WHERE state_hash = $1 AND browser_hash = $2 AND expires_at > now()
       RETURNING verifier, nonce`, [hash(state), hash(browser)],
    );
    return result.rows[0];
  }

  async signIn(profile: GoogleProfile) {
    const token = secret();
    await this.pool.query('DELETE FROM sessions WHERE expires_at <= now()');
    // One statement makes the identity update and new session atomic.
    await this.pool.query(
      `WITH account AS (
         INSERT INTO users(google_subject,email,name,avatar) VALUES ($1,$2,$3,$4)
         ON CONFLICT (google_subject) DO UPDATE SET
           email = excluded.email, name = excluded.name, avatar = excluded.avatar
         RETURNING id
       )
       INSERT INTO sessions(token_hash,user_id,expires_at)
       SELECT $5,id,now() + $6 * interval '1 millisecond' FROM account`,
      [profile.subject, profile.email, profile.name, profile.avatar, hash(token), SESSION_MS],
    );
    return token;
  }

  async account(token: string) {
    const result = await this.pool.query<Account>(
      `SELECT u.id,u.email,u.name,u.avatar FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`, [hash(token)],
    );
    return result.rows[0];
  }

  async signOut(token: string) {
    await this.pool.query('DELETE FROM sessions WHERE token_hash = $1', [hash(token)]);
  }
}
