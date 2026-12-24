import { Router } from 'express';
import { sendData } from '../lib/http.js';
import { requireAuth, requireRole } from '../middleware/authenticate.js';
import { createAdminRouter } from '../modules/admin/admin.routes.js';
import { createGameRouter } from '../modules/games/game.routes.js';
import { createHealthRouter } from '../modules/health/health.routes.js';
import { createQuizRouter } from '../modules/quizzes/quiz.routes.js';

/** Everything the browser calls lives under /api, the path the dev proxy forwards. */
export function createApiRouter({ healthChecks, services }) {
  const router = Router();

  router.get('/', (req, res) => sendData(res, { name: 'QuizBlitz API' }));
  router.use('/health', createHealthRouter(healthChecks));
  router.use('/quizzes', createQuizRouter(services));
  router.use('/games', createGameRouter(services));
  router.use('/admin', createAdminRouter({ ...services, onSessionRevoked: services.sessionEnded }));

  // The Hosting class: anyone signed in can see who holds it and take it when it is free.
  router.get('/host/status', requireAuth, async (req, res) => sendData(res, await services.hostService.status(req.auth.user)));
  router.post('/host/claim', requireAuth, async (req, res) =>
    sendData(res, await services.hostService.claim(req.auth.user, req.auth.sessionId)),
  );

  // Only the current host (the admin) hosts; the overview covers their own quizzes and games.
  router.get('/host/overview', requireRole('admin'), async (req, res) =>
    sendData(res, await services.gameQueries.hostOverview(req.auth.user.id)),
  );
  router.get('/me/games', requireAuth, async (req, res) =>
    sendData(res, await services.gameQueries.myGames(req.auth.user.id)),
  );

  return router;
}
