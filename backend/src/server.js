import { createServer } from 'node:http';
import { createApp } from './app.js';
import { loadConfig } from './config/env.js';
import { createServices } from './container.js';
import { createLogger } from './lib/logger.js';
import { createPrismaClient } from './lib/prisma.js';
import { createRedisClient } from './lib/redis.js';
import { attachSocketServer } from './modules/games/socket.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

let config;
try {
  config = loadConfig();
} catch (err) {
  // Logger config is unknown until validation passes; the message never contains values.
  console.error(err.message);
  process.exit(1);
}
const logger = createLogger(config);
const prisma = createPrismaClient(config);
const redis = createRedisClient(config, logger);
const services = createServices({ config, prisma, redis, logger });

const app = createApp({
  config,
  logger,
  healthChecks: {
    database: () => prisma.$queryRaw`SELECT 1`,
    redis: () => redis.ping(),
  },
  services,
});
const server = createServer(app);
const realtime = attachSocketServer(server, { config, sessionService: services.sessionService, engine: services.engine, logger });
services.realtime.disconnectSession = realtime.disconnectSession;
services.realtime.isUserOnline = realtime.isUserOnline;

// Frees the Hosting class of a host who has gone idle (no requests, no live connection).
const HOST_SWEEP_MS = 60 * 1000;
const hostSweep = setInterval(() => {
  services.hostService.sweep().catch((err) => logger.error({ err }, 'Host idle check failed'));
}, HOST_SWEEP_MS);
hostSweep.unref();

if (!services.google) {
  logger.warn('GOOGLE_CLIENT_ID is not set: sign-in is unavailable until Google OAuth is configured');
}

// Not fatal: both clients keep retrying, and readiness reports them as down meanwhile.
prisma
  .$queryRaw`SELECT 1`
  .then(() => logger.info('PostgreSQL connected'))
  .then(() => services.engine.recoverOnStartup())
  .catch((err) => logger.error({ err }, 'PostgreSQL connection failed'));
redis.connect().catch((err) => logger.error({ err }, 'Redis connect failed'));

server.on('error', (err) => {
  logger.fatal({ err }, 'HTTP server failed');
  process.exit(1);
});
server.listen(config.port, () =>
  logger.info({ port: config.port, env: config.nodeEnv }, 'QuizBlitz API listening'),
);

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down');
  setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();

  clearInterval(hostSweep);
  services.engine.stopAll();
  await realtime.close();
  await new Promise((resolve) => server.close(resolve));
  redis.destroy();
  await prisma.$disconnect();
  process.exit(0);
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => shutdown(signal));
