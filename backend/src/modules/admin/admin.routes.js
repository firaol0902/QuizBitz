import { Router } from 'express';
import { z } from 'zod';
import { sendData } from '../../lib/http.js';
import { requireRole } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';

const role = z.enum(['user', 'admin']);
const usersQuery = z.object({
  search: z.string().trim().max(100).optional(),
  role: role.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** Every route here is admin-only, checked on the server against the role in the database. */
export function createAdminRouter({ adminService, sessionService, onSessionRevoked }) {
  const router = Router();
  router.use(requireRole('admin'));
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/overview', async (req, res) => sendData(res, await adminService.overview()));

  router.get('/users', validate({ query: usersQuery }), async (req, res) =>
    sendData(res, await adminService.listUsers(req.valid.query)),
  );

  router.patch(
    '/users/:userId/role',
    validate({ params: z.object({ userId: z.uuid() }), body: z.object({ role }) }),
    async (req, res) => {
      const result = await adminService.setRole(req.auth.user, req.valid.params.userId, req.valid.body.role);
      req.log.info({ actorId: req.auth.user.id, userId: result.id, role: result.role }, 'Role changed');
      sendData(res, result);
    },
  );

  router.get('/sessions', validate({ query: z.object({ userId: z.uuid().optional() }) }), async (req, res) =>
    sendData(res, await adminService.listSessions({ userId: req.valid.query.userId, currentSessionId: req.auth.sessionId })),
  );

  router.delete('/sessions/:sessionId', validate({ params: z.object({ sessionId: z.uuid() }) }), async (req, res) => {
    const { sessionId } = req.valid.params;
    await adminService.assertRevocable(sessionId, req.auth.sessionId);
    await sessionService.revoke(sessionId);
    onSessionRevoked?.(sessionId);
    req.log.info({ actorId: req.auth.user.id, sessionId }, 'Session revoked by admin');
    res.status(204).end();
  });

  router.get('/cache', async (req, res) => sendData(res, await adminService.cacheStats()));

  return router;
}
