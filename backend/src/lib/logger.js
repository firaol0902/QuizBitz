import pino from 'pino';

export function createLogger({ logLevel }) {
  return pino({
    level: logLevel,
    // Credentials travel in these headers and must never reach the logs.
    redact: [
      'req.headers.cookie',
      'req.headers.authorization',
      'req.headers["x-csrf-token"]',
      'res.headers["set-cookie"]',
    ],
  });
}
