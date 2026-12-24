import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { authenticate } from './middleware/authenticate.js';
import { csrfProtection } from './middleware/csrf.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { strictCors } from './middleware/strictCors.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import { createApiRouter } from './routes/api.routes.js';

/** Builds the app from injected dependencies so tests control every external service. */
export function createApp({ config, logger, healthChecks, services }) {
  const app = express();
  // Behind a reverse proxy in production, so req.secure and client IPs are correct.
  if (config.isProduction) app.set('trust proxy', 1);

  app.use(
    pinoHttp({
      logger,
      // Always generated here: a client-supplied id could be used to forge log entries.
      genReqId: (req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
    }),
  );
  app.use(helmet());
  app.use(strictCors(config.allowedOrigins));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // Top-level probe for Docker, load balancers and uptime monitors: no cookies, no CSRF.
  app.use('/health', createHealthRouter(healthChecks));

  app.use(authenticate(services.sessionService));
  app.use(csrfProtection(config));
  // Requests from the host keep the Hosting class from being freed as idle.
  app.use((req, res, next) => {
    if (req.auth?.user.role === 'admin') {
      services.hostService.touch(req.auth.user.id).catch((err) => req.log.warn({ err }, 'Host activity not recorded'));
    }
    next();
  });
  app.use('/auth', createAuthRouter({ config, ...services, onSessionRevoked: services.sessionEnded }));
  app.use('/api', createApiRouter({ healthChecks, services }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
