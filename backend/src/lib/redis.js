import { createClient } from 'redis';

/** One shared client per process. Configuration comes only from the validated config. */
export function createRedisClient({ redisUrl }, logger) {
  const client = createClient({
    url: redisUrl,
    // Fail commands immediately while disconnected instead of queueing them unboundedly.
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 5000,
      reconnectStrategy: (retries) => Math.min(retries * 100, 3000),
    },
  });
  // Without an 'error' listener a dropped connection would crash the process.
  client.on('error', (err) => logger.error({ err }, 'Redis connection error'));
  client.on('ready', () => logger.info('Redis connected'));
  client.on('reconnecting', () => logger.warn('Redis reconnecting'));
  return client;
}
