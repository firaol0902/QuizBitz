import { AppError } from '../lib/errors.js';
import { COOKIES } from '../modules/auth/cookies.js';

/**
 * Resolves the access cookie on every request. Sets `req.auth = { user, sessionId }` for a valid
 * session, or `req.authStatus = 'expired'` so the client knows a refresh can help.
 */
export function authenticate(sessionService) {
  return async (req, res, next) => {
    const token = req.cookies?.[COOKIES.access];
    if (!token) return next();
    const result = await sessionService.authenticate(token);
    if (result.status === 'valid') req.auth = { user: result.user, sessionId: result.sessionId };
    else req.authStatus = result.status;
    return next();
  };
}

export function requireAuth(req, res, next) {
  if (req.auth) return next();
  // SESSION_EXPIRED tells the client to call /auth/refresh once; AUTH_REQUIRED means sign in.
  const code = req.authStatus === 'expired' ? 'SESSION_EXPIRED' : 'AUTH_REQUIRED';
  return next(new AppError(401, code, 'Sign in to continue'));
}

/** Role checks run on the role stored in the database, read fresh on every request. */
export function requireRole(role) {
  return [
    requireAuth,
    (req, res, next) =>
      req.auth.user.role === role
        ? next()
        : next(new AppError(403, 'FORBIDDEN', 'You do not have permission to do that')),
  ];
}
