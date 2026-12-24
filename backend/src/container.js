import { createAdminService } from './modules/admin/admin.service.js';
import { createGoogleClient } from './modules/auth/google.js';
import { createPasswordService } from './modules/auth/password.service.js';
import { createSessionService } from './modules/auth/session.service.js';
import { createUserService } from './modules/auth/user.service.js';
import { createGameEngine } from './modules/games/game.engine.js';
import { createGameQueries } from './modules/games/game.queries.js';
import { createLeaderboardService } from './modules/games/leaderboard.service.js';
import { createQuizService } from './modules/quizzes/quiz.service.js';

/** Builds every service from the shared clients. `google` overrides the real client in tests. */
export function createServices({ config, prisma, redis, logger, google }) {
  const sessionService = createSessionService({ prisma, secret: config.sessionSecret });
  const userService = createUserService({ prisma, adminEmails: config.adminEmails });
  const leaderboard = createLeaderboardService({ prisma, redis, logger });
  const quizService = createQuizService({ prisma });
  const engine = createGameEngine({ prisma, quizService, leaderboard, logger });

  const googleClient =
    google !== undefined
      ? google
      : config.google
        ? createGoogleClient({ ...config.google, redirectUri: `${config.backendUrl}/auth/callback` })
        : null;

  return {
    sessionService,
    userService,
    passwordService: createPasswordService({ prisma }),
    google: googleClient,
    leaderboard,
    quizService,
    engine,
    gameQueries: createGameQueries({ prisma }),
    adminService: createAdminService({ prisma, leaderboard }),
    // Replaced once the Socket.IO server exists; lets HTTP routes end live connections.
    realtime: { disconnectSession() {} },
  };
}
