import { AppError } from '../../lib/errors.js';

/** A readable device label from a User-Agent header, without a parsing dependency. */
export function describeDevice(userAgent) {
  if (!userAgent) return 'Unknown device';
  const browser =
    [['Edg/', 'Edge'], ['OPR/', 'Opera'], ['Firefox/', 'Firefox'], ['Chrome/', 'Chrome'], ['Safari/', 'Safari']].find(
      ([token]) => userAgent.includes(token),
    )?.[1] ?? 'Browser';
  const os =
    [['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Android', 'Android'], ['Windows', 'Windows'], ['Mac OS X', 'macOS'], ['Linux', 'Linux']].find(
      ([token]) => userAgent.includes(token),
    )?.[1] ?? 'unknown OS';
  return `${browser} on ${os}`;
}

export function createAdminService({ prisma, leaderboard, now = () => new Date() }) {
  const activeSession = () => ({ revokedAt: null, expiresAt: { gt: now() } });

  return {
    async overview() {
      const [users, admins, activeSessions, liveGames, finishedGames, cache] = await Promise.all([
        prisma.user.count(),
        prisma.user.count({ where: { role: 'admin' } }),
        prisma.session.count({ where: activeSession() }),
        prisma.game.count({ where: { status: { in: ['lobby', 'in_progress'] } } }),
        prisma.game.count({ where: { status: 'finished' } }),
        leaderboard.stats(),
      ]);
      const lookups = cache.available ? cache.hits + cache.misses : 0;
      return {
        users,
        admins,
        activeSessions,
        liveGames,
        finishedGames,
        // null when Redis is down or has not served a lookup yet: there is no real rate to show.
        cacheHitRate: lookups > 0 ? cache.hits / lookups : null,
      };
    },

    async listUsers({ search, role, limit, offset }) {
      const where = {
        ...(role ? { role } : {}),
        ...(search
          ? { OR: [{ email: { contains: search, mode: 'insensitive' } }, { displayName: { contains: search, mode: 'insensitive' } }] }
          : {}),
      };
      const [total, users] = await Promise.all([
        prisma.user.count({ where }),
        prisma.user.findMany({
          where,
          orderBy: [{ lastLoginAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
          take: limit,
          skip: offset,
          select: {
            id: true,
            email: true,
            displayName: true,
            role: true,
            lastLoginAt: true,
            createdAt: true,
            _count: { select: { sessions: { where: activeSession() } } },
          },
        }),
      ]);
      return {
        total,
        items: users.map((user) => ({
          id: user.id,
          email: user.email,
          displayName: user.displayName,
          role: user.role,
          lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
          createdAt: user.createdAt.toISOString(),
          activeSessions: user._count.sessions,
        })),
      };
    },

    /** Admins cannot change their own role, so the last admin can never lock everyone out. */
    async setRole(actor, userId, role) {
      if (actor.id === userId) {
        throw new AppError(403, 'CANNOT_CHANGE_OWN_ROLE', 'You cannot change your own role');
      }
      const updated = await prisma.user.updateMany({ where: { id: userId }, data: { role } });
      if (updated.count === 0) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
      return { id: userId, role };
    },

    async listSessions({ userId, currentSessionId }) {
      const sessions = await prisma.session.findMany({
        where: { ...activeSession(), ...(userId ? { userId } : {}) },
        orderBy: { lastUsedAt: 'desc' },
        take: 200,
        select: {
          id: true,
          userAgent: true,
          createdAt: true,
          lastUsedAt: true,
          expiresAt: true,
          user: { select: { id: true, displayName: true, email: true } },
        },
      });
      return sessions.map((session) => ({
        id: session.id,
        userId: session.user.id,
        userName: session.user.displayName,
        userEmail: session.user.email,
        device: describeDevice(session.userAgent),
        createdAt: session.createdAt.toISOString(),
        lastActiveAt: session.lastUsedAt.toISOString(),
        expiresAt: session.expiresAt.toISOString(),
        isCurrent: session.id === currentSessionId,
      }));
    },

    async assertRevocable(sessionId, currentSessionId) {
      if (sessionId === currentSessionId) {
        throw new AppError(400, 'USE_LOGOUT', 'Sign out to end your own session');
      }
      const session = await prisma.session.findUnique({ where: { id: sessionId }, select: { revokedAt: true } });
      if (!session || session.revokedAt) throw new AppError(404, 'SESSION_NOT_FOUND', 'Session not found or already ended');
    },

    cacheStats: () => leaderboard.stats(),
  };
}
