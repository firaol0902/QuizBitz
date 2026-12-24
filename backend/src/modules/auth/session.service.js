import { hashToken, randomToken } from '../../lib/tokens.js';
import { ACCESS_TTL_MS, SESSION_TTL_MS } from './cookies.js';

// Writing lastUsedAt on every request would turn each read into a write.
const LAST_USED_RESOLUTION_MS = 60 * 1000;
const USER_AGENT_MAX = 512;

const earlier = (a, b) => (a < b ? a : b);

/**
 * Application sessions. A session is one sign-in on one device and owns a family of
 * single-use refresh tokens. Only keyed hashes of the access and refresh tokens are stored.
 *
 * These are QuizBlitz's own credentials; Google's tokens are used once at sign-in and discarded.
 */
export function createSessionService({ prisma, secret, now = () => new Date() }) {
  const hash = (token) => hashToken(secret, token);

  function issueTokens(current, expiresAt) {
    const accessToken = randomToken();
    const refreshToken = randomToken();
    const accessExpiresAt = earlier(new Date(current.getTime() + ACCESS_TTL_MS), expiresAt);
    return { accessToken, refreshToken, accessExpiresAt, expiresAt };
  }

  async function revokeFamily(tx, sessionId, at) {
    await tx.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: at } });
    await tx.refreshToken.updateMany({ where: { sessionId, revokedAt: null }, data: { revokedAt: at } });
  }

  return {
    async createSession(userId, userAgent) {
      const current = now();
      const tokens = issueTokens(current, new Date(current.getTime() + SESSION_TTL_MS));
      const session = await prisma.session.create({
        data: {
          userId,
          tokenHash: hash(tokens.accessToken),
          accessExpiresAt: tokens.accessExpiresAt,
          expiresAt: tokens.expiresAt,
          userAgent: userAgent ? String(userAgent).slice(0, USER_AGENT_MAX) : null,
          createdAt: current,
          lastUsedAt: current,
          refreshTokens: {
            create: { tokenHash: hash(tokens.refreshToken), expiresAt: tokens.expiresAt, createdAt: current },
          },
        },
      });
      return { sessionId: session.id, ...tokens };
    },

    /**
     * Resolves an access token to its session and user.
     * Returns `{ status: 'valid', ... }`, `{ status: 'expired' }` (refreshable) or `{ status: 'invalid' }`.
     */
    async authenticate(accessToken) {
      if (typeof accessToken !== 'string' || accessToken.length === 0 || accessToken.length > 200) {
        return { status: 'invalid' };
      }
      const session = await prisma.session.findUnique({
        where: { tokenHash: hash(accessToken) },
        include: { user: true },
      });
      const current = now();
      if (!session || session.revokedAt || session.expiresAt <= current) return { status: 'invalid' };
      if (session.accessExpiresAt <= current) return { status: 'expired' };

      if (current - session.lastUsedAt > LAST_USED_RESOLUTION_MS) {
        await prisma.session.update({ where: { id: session.id }, data: { lastUsedAt: current } });
      }
      return { status: 'valid', sessionId: session.id, user: session.user };
    },

    /**
     * Single-use refresh-token rotation, atomic in one transaction.
     * Presenting a token that was already used means it was copied: the whole family is
     * revoked, which signs out both the attacker and the legitimate holder.
     */
    async rotate(refreshToken) {
      if (typeof refreshToken !== 'string' || refreshToken.length === 0 || refreshToken.length > 200) {
        return { status: 'invalid' };
      }
      const current = now();
      return prisma.$transaction(async (tx) => {
        const token = await tx.refreshToken.findUnique({
          where: { tokenHash: hash(refreshToken) },
          include: { session: true },
        });
        if (!token) return { status: 'invalid' };
        const { session } = token;

        if (token.usedAt || token.revokedAt) {
          await revokeFamily(tx, session.id, current);
          return { status: 'reused', sessionId: session.id };
        }
        if (session.revokedAt || session.expiresAt <= current || token.expiresAt <= current) {
          return { status: 'invalid' };
        }

        // The conditional update is the race guard: of two concurrent refreshes with the same
        // token, Postgres lets exactly one match `usedAt: null`; the other sees reuse.
        const claimed = await tx.refreshToken.updateMany({
          where: { id: token.id, usedAt: null, revokedAt: null },
          data: { usedAt: current },
        });
        if (claimed.count !== 1) {
          await revokeFamily(tx, session.id, current);
          return { status: 'reused', sessionId: session.id };
        }

        const tokens = issueTokens(current, session.expiresAt);
        const next = await tx.refreshToken.create({
          data: { sessionId: session.id, tokenHash: hash(tokens.refreshToken), expiresAt: session.expiresAt, createdAt: current },
        });
        await tx.refreshToken.update({ where: { id: token.id }, data: { replacedById: next.id } });
        await tx.session.update({
          where: { id: session.id },
          data: { tokenHash: hash(tokens.accessToken), accessExpiresAt: tokens.accessExpiresAt, lastUsedAt: current },
        });
        return { status: 'rotated', sessionId: session.id, userId: session.userId, ...tokens };
      });
    },

    async revoke(sessionId) {
      await prisma.$transaction((tx) => revokeFamily(tx, sessionId, now()));
    },

    /** Finds the session a refresh token belongs to, for logout after the access cookie expired. */
    async sessionIdForRefreshToken(refreshToken) {
      if (typeof refreshToken !== 'string' || !refreshToken || refreshToken.length > 200) return null;
      const token = await prisma.refreshToken.findUnique({
        where: { tokenHash: hash(refreshToken) },
        select: { sessionId: true },
      });
      return token?.sessionId ?? null;
    },
  };
}
