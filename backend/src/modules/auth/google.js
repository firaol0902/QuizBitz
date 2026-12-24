import { createRemoteJWKSet, jwtVerify } from 'jose';
import { createHash } from 'node:crypto';

export const GOOGLE = Object.freeze({
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
  jwksUri: 'https://www.googleapis.com/oauth2/v3/certs',
  // Google documents both forms as valid `iss` values.
  issuers: ['https://accounts.google.com', 'accounts.google.com'],
});

export class OidcError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'OidcError';
    this.code = code;
  }
}

/** PKCE S256 challenge for a verifier. */
export function pkceChallenge(verifier) {
  return createHash('sha256').update(verifier).digest('base64url');
}

/**
 * Google OpenID Connect client for the authorization code flow with PKCE.
 * `fetchImpl` and `jwks` are injectable so tests never call Google.
 */
export function createGoogleClient({ clientId, clientSecret, redirectUri, fetchImpl = fetch, jwks }) {
  const keySet = jwks ?? createRemoteJWKSet(new URL(GOOGLE.jwksUri));

  return {
    authorizationUrl({ state, nonce, codeVerifier }) {
      const url = new URL(GOOGLE.authorizationEndpoint);
      url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: pkceChallenge(codeVerifier),
        code_challenge_method: 'S256',
        prompt: 'select_account',
      }).toString();
      return url.toString();
    },

    /** Exchanges the code server-to-server. Google's tokens never reach the browser. */
    async exchangeCode({ code, codeVerifier }) {
      let response;
      try {
        response = await fetchImpl(GOOGLE.tokenEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
            code_verifier: codeVerifier,
          }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch (cause) {
        throw new OidcError('TOKEN_EXCHANGE_FAILED', `Token endpoint unreachable: ${cause.message}`);
      }
      const body = await response.json().catch(() => ({}));
      if (!response.ok || typeof body.id_token !== 'string') {
        // `error` is Google's machine code (e.g. invalid_grant); safe to log, never echoed.
        throw new OidcError('TOKEN_EXCHANGE_FAILED', `Token exchange failed: ${body.error ?? response.status}`);
      }
      return body.id_token;
    },

    /** Verifies signature, issuer, audience, expiry and nonce, and returns the verified identity. */
    async verifyIdToken(idToken, expectedNonce) {
      let payload;
      try {
        ({ payload } = await jwtVerify(idToken, keySet, {
          issuer: GOOGLE.issuers,
          audience: clientId,
          algorithms: ['RS256'],
          clockTolerance: 30,
        }));
      } catch (cause) {
        throw new OidcError('INVALID_ID_TOKEN', `ID token rejected: ${cause.code ?? cause.message}`);
      }
      if (typeof payload.nonce !== 'string' || payload.nonce !== expectedNonce) {
        throw new OidcError('INVALID_NONCE', 'ID token nonce does not match');
      }
      if (typeof payload.sub !== 'string' || !payload.sub) {
        throw new OidcError('INVALID_ID_TOKEN', 'ID token has no subject');
      }
      if (payload.email_verified !== true || typeof payload.email !== 'string') {
        throw new OidcError('EMAIL_NOT_VERIFIED', 'Google account email is not verified');
      }
      return {
        sub: payload.sub,
        email: payload.email,
        // Checked just above; carried along so account linking can insist on it too.
        emailVerified: true,
        name: typeof payload.name === 'string' ? payload.name : null,
        picture: typeof payload.picture === 'string' ? payload.picture : null,
      };
    },
  };
}
