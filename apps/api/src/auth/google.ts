import { createHash } from 'node:crypto';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import type { AppConfig } from '../config.js';
import type { Challenge, GoogleProfile } from './store.js';

export interface GoogleProvider {
  authorizationUrl(state: string, challenge: Challenge): string;
  identify(code: string, challenge: Challenge): Promise<GoogleProfile>;
}

export function googleProvider(config: AppConfig): GoogleProvider | undefined {
  if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET) return;
  const client = new OAuth2Client({
    clientId: config.GOOGLE_CLIENT_ID,
    clientSecret: config.GOOGLE_CLIENT_SECRET,
    redirectUri: config.GOOGLE_REDIRECT_URI,
  });
  return {
    authorizationUrl(state, challenge) {
      const url = new URL(client.generateAuthUrl({
        scope: ['openid', 'email', 'profile'],
        state,
        code_challenge: createHash('sha256').update(challenge.verifier).digest('base64url'),
        code_challenge_method: CodeChallengeMethod.S256,
      }));
      url.searchParams.set('nonce', challenge.nonce);
      return url.href;
    },
    async identify(code, challenge) {
      const { tokens } = await client.getToken({ code, codeVerifier: challenge.verifier });
      if (!tokens.id_token) throw new Error('Missing ID token');
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: config.GOOGLE_CLIENT_ID });
      const profile = ticket.getPayload();
      if (!profile?.sub || profile.email_verified !== true || !profile.email || profile.nonce !== challenge.nonce) {
        throw new Error('Invalid Google identity');
      }
      return {
        subject: profile.sub, email: profile.email, name: profile.name || profile.email,
        avatar: profile.picture?.startsWith('https://') ? profile.picture : null,
      };
    },
  };
}
