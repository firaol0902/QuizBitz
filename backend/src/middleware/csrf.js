import { AppError } from '../lib/errors.js';
import { randomToken, safeEqual } from '../lib/tokens.js';
import { COOKIES, cookieOptions } from '../modules/auth/cookies.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function issueCsrfCookie(res, config) {
  const token = randomToken();
  res.cookie(COOKIES.csrf, token, cookieOptions(config).csrf);
  return token;
}

/**
 * Double-submit CSRF protection. Every state-changing request must echo the csrf_token cookie
 * in X-CSRF-Token. Another site can make the browser send our cookies, but it cannot read them,
 * so it cannot produce the header. SameSite cookies and the Origin check in strictCors are the
 * other two layers.
 */
export function csrfProtection(config) {
  return (req, res, next) => {
    const cookie = req.cookies?.[COOKIES.csrf];
    if (!cookie) issueCsrfCookie(res, config);
    if (SAFE_METHODS.has(req.method)) return next();
    if (!cookie || !safeEqual(cookie, req.get('X-CSRF-Token'))) {
      return next(new AppError(403, 'CSRF_INVALID', 'Security token missing or invalid. Reload and try again.'));
    }
    return next();
  };
}
