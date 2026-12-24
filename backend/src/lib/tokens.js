import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** 256 bits from the OS CSPRNG, URL-safe. Used for every opaque credential we issue. */
export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

/**
 * Keyed hash for storing credentials. HMAC rather than a bare SHA-256 means a database dump
 * alone cannot even be used to test guesses without SESSION_SECRET. 64 hex characters.
 */
export function hashToken(secret, token) {
  return createHmac('sha256', secret).update(token).digest('hex');
}

/** Constant-time comparison of two strings of any length. */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Signs a small JSON payload for a cookie the client stores but must not be able to alter. */
export function signPayload(secret, payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

/** Returns the payload, or null if the value was tampered with or is malformed. */
export function verifyPayload(secret, value) {
  if (typeof value !== 'string') return null;
  const [body, mac, extra] = value.split('.');
  if (!body || !mac || extra !== undefined) return null;
  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  if (!safeEqual(mac, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}
