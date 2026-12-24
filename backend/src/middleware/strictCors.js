import cors from 'cors';
import { AppError } from '../lib/errors.js';

/**
 * The cors package only omits headers for unknown origins; the request would still
 * execute. This rejects unknown origins outright. Requests without an Origin header
 * (same-origin GETs, health probes) are not cross-origin and pass through.
 */
export function strictCors(allowedOrigins) {
  const allowed = new Set(allowedOrigins);
  const applyHeaders = cors({
    origin: [...allowed],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
  });

  return (req, res, next) => {
    const { origin } = req.headers;
    if (origin && !allowed.has(origin)) {
      return next(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'Origin not allowed'));
    }
    return applyHeaders(req, res, next);
  };
}
