import { createAdminService } from './modules/admin/admin.service.js';
import { createGoogleClient } from './modules/auth/google.js';
import { createSessionService } from './modules/auth/session.service.js';
import { createUserService } from './modules/auth/user.service.js';
import { createGameEngine } from './modules/games/game.engine.js';
import { createGameQueries } from './modules/games/game.queries.js';
import { createLeaderboardService } from './modules/games/leaderboard.service.js';
import { createHostService } from './modules/host/host.service.js';
import { createQuizService } from './modules/quizzes/quiz.service.js';

/**
 * Builds every service from the shared clients. Tests may pass `google` (a stand-in client) and
 * `engineOptions` (for example a shorter feedback pause).
 */
export function createServices({ config, prisma, redis, logger, google, engineOptions = {}, hostOptions = {} }) {
  const sessionService = createSessionService({ prisma, secret: config.sessionSecret });
  const userService = createUserService({ prisma });
  const leaderboard = createLeaderboardService({ prisma, redis, logger });
  const quizService = createQuizService({ prisma });
  const engine = createGameEngine({ prisma, quizService, leaderboard, logger, ...engineOptions });
  const hostService = createHostService({ prisma, engine, sessionService, logger, ...hostOptions });

  const googleClient =
    google !== undefined
      ? google
      : config.google
        ? createGoogleClient({ ...config.google, redirectUri: `${config.backendUrl}/auth/callback` })
        : null;

  const realtime = { disconnectSession() {}, isUserOnline: () => false };
  // The idle sweep signs the host out and asks whether they still have a live connection.
  hostService.hooks.onSessionRevoked = (sessionId) => realtime.disconnectSession(sessionId);
  hostService.hooks.isUserOnline = (userId) => realtime.isUserOnline(userId);

  return {
    sessionService,
    hostService,
    userService,
    google: googleClient,
    leaderboard,
    quizService,
    engine,
    gameQueries: createGameQueries({ prisma }),
    adminService: createAdminService({ prisma, leaderboard }),
    // Replaced once the Socket.IO server exists; lets HTTP routes end live connections.
    realtime,
    /**
     * A session signed out or was revoked: end its live connections and, if it held the Hosting
     * class, free it (closing that host's open games).
     */
    async sessionEnded(sessionId) {
      realtime.disconnectSession(sessionId);
      try {
        await hostService.sessionEnded(sessionId);
      } catch (err) {
        logger.error({ err, sessionId }, 'Could not free the Hosting class');
      }
    },
  };
}
