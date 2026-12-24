import { Router } from 'express';
import { AppError } from '../../lib/errors.js';
import { sendData } from '../../lib/http.js';
import { randomToken, safeEqual, signPayload, verifyPayload } from '../../lib/tokens.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { issueCsrfCookie } from '../../middleware/csrf.js';
import {
  clearSessionCookies,
  COOKIES,
  cookieOptions,
  OAUTH_TTL_MS,
  setSessionCookies,
} from './cookies.js';
import { OidcError } from './google.js';
import { toPublicUser } from './user.service.js';

/**
 * Where to send the browser after sign-in. Only same-site paths: anything else, including
 * protocol-relative `//evil.test` and backslash tricks, falls back to the home page.
 */
export function safeReturnTo(value) {
  if (typeof value !== 'string' || value.length > 512) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  return value;
}

/**
 * @param {object} deps
 * @param {ReturnType<import('./google.js').createGoogleClient> | null} deps.google null when not configured
 */
export function createAuthRouter({ config, google, sessionService, userService, onSessionRevoked }) {
  const router = Router();
  const options = cookieOptions(config);

  async function startSession(req, res, user) {
    const session = await sessionService.createSession(user.id, req.get('User-Agent'));
    setSessionCookies(res, config, session);
    // A fresh CSRF token per sign-in, so a token planted before login is useless after it.
    issueCsrfCookie(res, config);
  }
  const loginError = (res, code) =>
    res.redirect(303, `${config.frontendUrl}/login?error=${encodeURIComponent(code)}`);

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/providers', (req, res) => sendData(res, { google: google !== null }));

  // Starts the authorization code flow. state, nonce and the PKCE verifier live in a signed,
  // HttpOnly, short-lived cookie bound to this browser, so a callback can't be replayed elsewhere.
  router.get('/login', (req, res) => {
    if (!google) {
      throw new AppError(503, 'GOOGLE_NOT_CONFIGURED', 'Google sign-in is not configured on this server');
    }
    const transaction = {
      state: randomToken(),
      nonce: randomToken(),
      codeVerifier: randomToken(48),
      returnTo: safeReturnTo(req.query.returnTo),
      expiresAt: Date.now() + OAUTH_TTL_MS,
    };
    res.cookie(COOKIES.oauth, signPayload(config.sessionSecret, transaction), options.oauth);
    res.redirect(303, google.authorizationUrl(transaction));
  });

  router.get('/callback', async (req, res) => {
    const transaction = verifyPayload(config.sessionSecret, req.cookies?.[COOKIES.oauth]);
    res.clearCookie(COOKIES.oauth, options.oauth);
    if (!google) return loginError(res, 'not_configured');

    // The user pressed Cancel on Google's consent screen, or Google refused.
    if (req.query.error) return loginError(res, req.query.error === 'access_denied' ? 'cancelled' : 'failed');

    const { code, state } = req.query;
    if (
      !transaction ||
      typeof transaction.expiresAt !== 'number' ||
      transaction.expiresAt < Date.now() ||
      typeof state !== 'string' ||
      !safeEqual(state, transaction.state) ||
      typeof code !== 'string' ||
      code.length > 2048
    ) {
      req.log.warn('OAuth callback rejected: missing, expired or mismatched state');
      return loginError(res, 'invalid_state');
    }

    try {
      const idToken = await google.exchangeCode({ code, codeVerifier: transaction.codeVerifier });
      const identity = await google.verifyIdToken(idToken, transaction.nonce);
      const user = await userService.upsertGoogleUser(identity);
      await startSession(req, res, user);
      req.log.info({ userId: user.id }, 'User signed in');
      return res.redirect(303, `${config.frontendUrl}${safeReturnTo(transaction.returnTo)}`);
    } catch (err) {
      if (!(err instanceof OidcError)) throw err;
      req.log.warn({ code: err.code, reason: err.message }, 'OAuth callback rejected');
      return loginError(res, err.code === 'EMAIL_NOT_VERIFIED' ? 'email_not_verified' : 'failed');
    }
  });

  router.post('/refresh', async (req, res) => {
    const result = await sessionService.rotate(req.cookies?.[COOKIES.refresh]);
    if (result.status !== 'rotated') {
      clearSessionCookies(res, config);
      if (result.status === 'reused') {
        req.log.warn({ sessionId: result.sessionId }, 'Refresh token reuse detected; session revoked');
        await onSessionRevoked?.(result.sessionId);
      }
      throw new AppError(401, 'REFRESH_FAILED', 'Your session has ended. Please sign in again.');
    }
    setSessionCookies(res, config, result);
    res.status(204).end();
  });

  router.post('/logout', async (req, res) => {
    const sessionId =
      req.auth?.sessionId ?? (await sessionService.sessionIdForRefreshToken(req.cookies?.[COOKIES.refresh]));
    if (sessionId) {
      await sessionService.revoke(sessionId);
      // Frees the Hosting class too, when this sign-in held it.
      await onSessionRevoked?.(sessionId);
    }
    clearSessionCookies(res, config);
    res.status(204).end();
  });

  router.get('/me', requireAuth, (req, res) => sendData(res, toPublicUser(req.auth.user)));

  return router;
}
