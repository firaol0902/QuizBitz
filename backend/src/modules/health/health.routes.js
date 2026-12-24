import { Router } from 'express';
import { createHealthController } from './health.controller.js';
import { createHealthService } from './health.service.js';

/** @param {Record<string, () => Promise<unknown>>} checks dependency probes that reject when down */
export function createHealthRouter(checks) {
  const controller = createHealthController(createHealthService(checks));
  const router = Router();

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/', controller.ready);
  router.get('/ready', controller.ready);
  router.get('/live', controller.live);

  return router;
}
