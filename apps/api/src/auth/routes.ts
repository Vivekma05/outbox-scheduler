import { parseCookie } from 'cookie';
import { Router, type CookieOptions } from 'express';
import type { AppConfig } from '../config.js';
import type { GoogleProvider } from './google.js';
import { ATTEMPT_MS, SESSION_MS, type AuthStore } from './store.js';

export function authRoutes(config: AppConfig, store: AuthStore, google?: GoogleProvider) {
  const router = Router();
  const secure = new URL(config.GOOGLE_REDIRECT_URI).protocol === 'https:';
  const cookie: CookieOptions = { path: '/', sameSite: 'lax', httpOnly: true, secure };
  const attempt = secure ? '__Host-outbox_flow' : 'outbox_flow';
  const session = secure ? '__Host-outbox_session' : 'outbox_session';
  const redirect = (reason: string) => new URL('/?signin=' + reason, config.WEB_ORIGIN).href;
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.get('/google', (_req, res) => {
    if (!google) {
      res.status(503).json({ error: { code: 'GOOGLE_UNCONFIGURED', message: 'Google sign-in needs configuration.' } });
      return;
    }
    // Start on the callback host even when Vite was opened via its 127.0.0.1 alias.
    res.json({ url: new URL('/api/auth/google/start', config.GOOGLE_REDIRECT_URI).href });
  });

  router.get('/google/start', async (_req, res) => {
    if (!google) return res.redirect(redirect('unavailable'));
    try {
      const flow = await store.begin();
      res.cookie(attempt, flow.browser, { ...cookie, maxAge: ATTEMPT_MS });
      res.redirect(google.authorizationUrl(flow.state, flow));
    } catch {
      res.redirect(redirect('unavailable'));
    }
  });

  router.get('/google/callback', async (req, res) => {
    const { state, code, error } = req.query;
    const browser = parseCookie(req.headers.cookie ?? '')[attempt];
    if (!google || !browser || typeof state !== 'string') return res.redirect(redirect('expired'));
    const flow = await store.consume(state, browser);
    if (!flow) return res.redirect(redirect('expired'));
    res.clearCookie(attempt, cookie);
    if (error === 'access_denied') return res.redirect(redirect('cancelled'));
    if (typeof code !== 'string' || error) return res.redirect(redirect('failed'));
    let profile;
    try {
      profile = await google.identify(code, flow);
    } catch {
      return res.redirect(redirect('failed'));
    }
    const token = await store.signIn(profile);
    res.cookie(session, token, { ...cookie, maxAge: SESSION_MS });
    res.redirect(new URL('/dashboard', config.WEB_ORIGIN).href);
  });

  router.get('/me', async (req, res) => {
    const token = parseCookie(req.headers.cookie ?? '')[session];
    const user = token && await store.account(token);
    if (!user) {
      if (token) res.clearCookie(session, cookie);
      return res.status(401).json({ error: { code: 'SIGNED_OUT', message: 'Sign in to open your workspace.' } });
    }
    res.json({ user });
  });

  router.post('/logout', async (req, res) => {
    if (req.get('origin') !== config.WEB_ORIGIN) {
      return res.status(403).json({ error: { code: 'ORIGIN_MISMATCH', message: 'Open your workspace to sign out.' } });
    }
    const token = parseCookie(req.headers.cookie ?? '')[session];
    if (token) await store.signOut(token);
    res.clearCookie(session, cookie);
    res.json({ ok: true });
  });
  return router;
}
