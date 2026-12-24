import { describe, expect, it } from 'vitest';
import { createAttemptLimiter } from '../../src/lib/attemptLimiter.js';
import { hashPassword, verifyPassword } from '../../src/lib/passwords.js';

describe('password hashing', () => {
  it('verifies the right password and rejects others, with a unique salt each time', async () => {
    const a = await hashPassword('correct horse battery');
    const b = await hashPassword('correct horse battery');
    expect(a).not.toBe(b);
    expect(await verifyPassword('correct horse battery', a)).toBe(true);
    expect(await verifyPassword('Correct horse battery', a)).toBe(false);
    expect(await verifyPassword('anything', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('anything', null)).toBe(false);
  });
});

describe('attempt limiter', () => {
  it('blocks after the limit and forgets failures outside the window', () => {
    let now = 0;
    const limiter = createAttemptLimiter({ maxFailures: 2, windowMs: 1000, now: () => now });
    limiter.recordFailure('k');
    expect(limiter.isBlocked('k')).toBe(false);
    limiter.recordFailure('k');
    expect(limiter.isBlocked('k')).toBe(true);
    now = 1500;
    expect(limiter.isBlocked('k')).toBe(false);
    limiter.recordFailure('k');
    limiter.reset('k');
    expect(limiter.isBlocked('k')).toBe(false);
  });
});
