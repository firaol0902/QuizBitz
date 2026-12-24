import { sendData } from '../../lib/http.js';

export function createHealthController(service) {
  return {
    // Liveness: the process is running. Deliberately ignores dependencies.
    live(req, res) {
      sendData(res, { status: 'ok' });
    },

    // Readiness: the process can serve real traffic; 503 tells a load balancer to wait.
    async ready(req, res) {
      const { ready, checks } = await service.readiness(req.log);
      sendData(res, { status: ready ? 'ok' : 'unavailable', checks }, ready ? 200 : 503);
    },
  };
}
