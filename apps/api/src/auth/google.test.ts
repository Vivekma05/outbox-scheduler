import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { CertificateFormat } from 'google-auth-library/build/src/auth/oauth2client.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseConfig } from '../config.js';
import { googleProvider } from './google.js';

const config = parseConfig({ GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret' });
const google = googleProvider(config)!;
const challenge = { nonce: 'test-nonce', verifier: 'test-verifier' };
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

function useSignedResponse(changes: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: '123', aud: 'test-client', iss: 'https://accounts.google.com', iat: now,
    exp: now + 3600, email: 'alice@example.test', email_verified: true, nonce: challenge.nonce, ...changes };
  const encode = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const data = encode({ alg: 'RS256', kid: 'test-key' }) + '.' + encode(claims);
  const token = data + '.' + sign('sha256', Buffer.from(data), privateKey).toString('base64url');
  vi.spyOn(OAuth2Client.prototype, 'getFederatedSignonCertsAsync').mockResolvedValue({
    certs: { 'test-key': publicKey.export({ format: 'pem', type: 'spki' }).toString() },
    format: CertificateFormat.PEM,
  });
  return vi.spyOn(OAuth2Client.prototype, 'getToken').mockResolvedValue({ tokens: { id_token: token }, res: null });
}

afterEach(() => vi.restoreAllMocks());

describe('Google identity', () => {
  it('requests only identity scopes and binds the callback to PKCE and a nonce', () => {
    const url = new URL(google.authorizationUrl('state', challenge));
    expect(url.origin).toBe('https://accounts.google.com');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      state: 'state', nonce: challenge.nonce, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(challenge.verifier).digest('base64url'),
      redirect_uri: config.GOOGLE_REDIRECT_URI, scope: 'openid email profile',
    });
  });
  it('exchanges a code with its verifier and accepts a signed identity for this client', async () => {
    const exchange = useSignedResponse();
    expect(await google.identify('code', challenge)).toMatchObject({ subject: '123', email: 'alice@example.test' });
    expect(exchange).toHaveBeenCalledWith({ code: 'code', codeVerifier: challenge.verifier });
  });
  it.each([{ aud: 'another-client' }, { nonce: 'different' }, { email_verified: false }, { email_verified: 'false' }])(
    'rejects invalid identity claims %o', async (claims) => {
      useSignedResponse(claims);
      await expect(google.identify('code', challenge)).rejects.toThrow();
    });
});
