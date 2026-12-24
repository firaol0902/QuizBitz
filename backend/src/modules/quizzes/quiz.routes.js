import { Router } from 'express';
import { sendData } from '../../lib/http.js';
import { requireRole } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { quizIdParams, quizInputSchema } from './quiz.schemas.js';

/**
 * Quiz authoring is for the current host, the only admin. Every query is also scoped to the
 * owner, so a host only ever sees, edits or hosts their own quizzes.
 */
export function createQuizRouter({ quizService }) {
  const router = Router();
  router.use(requireRole('admin'));

  router.get('/', async (req, res) => sendData(res, await quizService.list(req.auth.user.id)));

  router.post('/', validate({ body: quizInputSchema }), async (req, res) =>
    sendData(res, await quizService.create(req.auth.user.id, req.valid.body), 201),
  );

  router.get('/:quizId', validate({ params: quizIdParams }), async (req, res) =>
    sendData(res, await quizService.get(req.auth.user.id, req.valid.params.quizId)),
  );

  router.put('/:quizId', validate({ params: quizIdParams, body: quizInputSchema }), async (req, res) =>
    sendData(res, await quizService.update(req.auth.user.id, req.valid.params.quizId, req.valid.body)),
  );

  router.post('/:quizId/publish', validate({ params: quizIdParams }), async (req, res) =>
    sendData(res, await quizService.publish(req.auth.user.id, req.valid.params.quizId)),
  );

  router.post('/:quizId/unpublish', validate({ params: quizIdParams }), async (req, res) =>
    sendData(res, await quizService.unpublish(req.auth.user.id, req.valid.params.quizId)),
  );

  router.delete('/:quizId', validate({ params: quizIdParams }), async (req, res) =>
    sendData(res, await quizService.remove(req.auth.user.id, req.valid.params.quizId)),
  );

  return router;
}
