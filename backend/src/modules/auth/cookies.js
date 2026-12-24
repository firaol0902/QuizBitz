/**
 * Cookie names and attributes in one place.
 * - The access cookie authenticates every API request and socket handshake. Short-lived.
 * - The refresh cookie is sent only to /auth, so ordinary API traffic never carries it.
 * - csrf_token is deliberately readable by JavaScript: the client echoes it in X-CSRF-Token.
 */
export const COOKIES = Object.freeze({
  access: 'qb_session',
  refresh: 'qb_refresh',
  csrf: 'csrf_token',
  oauth: 'qb_oauth',
});

export const ACCESS_TTL_MS = 15 * 60 * 1000;
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const OAUTH_TTL_MS = 10 * 60 * 1000;

export function cookieOptions(config) {
  const secure = config.isProduction;
  return {
    access: { httpOnly: true, secure, sameSite: 'lax', path: '/' },
    refresh: { httpOnly: true, secure, sameSite: 'strict', path: '/auth' },
    csrf: { httpOnly: false, secure, sameSite: 'strict', path: '/' },
    // Lax so it survives the top-level redirect back from Google; scoped to the callback.
    oauth: { httpOnly: true, secure, sameSite: 'lax', path: '/auth/callback', maxAge: OAUTH_TTL_MS },
  };
}

/** Sets the access and refresh cookies for a session issued or rotated just now. */
export function setSessionCookies(res, config, { accessToken, refreshToken, accessExpiresAt, expiresAt }) {
  const options = cookieOptions(config);
  const now = Date.now();
  res.cookie(COOKIES.access, accessToken, { ...options.access, maxAge: accessExpiresAt.getTime() - now });
  res.cookie(COOKIES.refresh, refreshToken, { ...options.refresh, maxAge: expiresAt.getTime() - now });
}

export function clearSessionCookies(res, config) {
  const options = cookieOptions(config);
  res.clearCookie(COOKIES.access, options.access);
  res.clearCookie(COOKIES.refresh, options.refresh);
}
