import { AppError } from '../lib/errors.js';

export function notFoundHandler(req, res, next) {
  next(new AppError(404, 'NOT_FOUND', 'Resource not found'));
}

// body-parser raises these for malformed client input.
const BODY_ERRORS = {
  'entity.parse.failed': new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON'),
  'entity.too.large': new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large'),
  'encoding.unsupported': new AppError(415, 'UNSUPPORTED_ENCODING', 'Unsupported content encoding'),
};

// Express identifies error middleware by its four-argument signature.
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  const known = err instanceof AppError ? err : BODY_ERRORS[err?.type];
  if (!known) req.log.error({ err }, 'Unhandled request error');

  // Internal details stay in the log; the request id lets us correlate a report with it.
  const { status, code, message, details } =
    known ?? new AppError(500, 'INTERNAL_ERROR', 'Something went wrong');
  const error = { code, message, requestId: req.id };
  if (details !== undefined) error.details = details;
  return res.status(status).json({ error });
}
