import { parseCookie } from 'cookie';
import type { Request } from 'express';
import type { AppConfig } from '../config.js';

export function sessionCookie(config: AppConfig) {
  return config.GOOGLE_REDIRECT_URI.startsWith('https:') ? '__Host-outbox_session' : 'outbox_session';
}
export function sessionToken(req: Request, config: AppConfig) {
  return parseCookie(req.headers.cookie ?? '')[sessionCookie(config)];
}
