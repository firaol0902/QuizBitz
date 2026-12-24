import { Router } from 'express';
import { sendData } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { createGameSchema, gameIdParams, joinGameSchema } from './game.schemas.js';

export function createGameRouter({ engine, gameQueries, leaderboard }) {
  const router = Router();
  router.use(requireAuth);

  // Only the holder of the Hosting class (the admin) opens rooms.
  router.post('/', requireRole('admin'), validate({ body: createGameSchema }), async (req, res) =>
    sendData(res, await engine.createGame(req.auth.user, req.valid.body.quizId), 201),
  );

  router.post('/join', validate({ body: joinGameSchema }), async (req, res) =>
    sendData(res, await engine.joinGame(req.auth.user, req.valid.body)),
  );

  router.post('/:gameId/leave', validate({ params: gameIdParams }), async (req, res) => {
    await engine.leaveGame(req.auth.user, req.valid.params.gameId);
    res.status(204).end();
  });

  // The cached endpoint. Both the X-Cache header and the body say whether Redis answered (HIT),
  // had to be filled from PostgreSQL (MISS), or was unavailable so PostgreSQL answered directly
  // (BYPASS); the results page shows it.
  router.get('/:gameId/leaderboard', validate({ params: gameIdParams }), async (req, res) => {
    await gameQueries.assertCanView(req.auth.user, req.valid.params.gameId);
    const { board, cache, ttlSeconds } = await leaderboard.get(req.valid.params.gameId);
    res.set('X-Cache', cache);
    res.set('Cache-Control', 'no-store');
    sendData(res, { entries: board, cache: { status: cache, ttlSeconds } });
  });

  router.get('/:gameId/results', validate({ params: gameIdParams }), async (req, res) =>
    sendData(res, await gameQueries.results(req.auth.user, req.valid.params.gameId)),
  );

  return router;
}
