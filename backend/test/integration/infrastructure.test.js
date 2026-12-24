import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createServices } from '../../src/container.js';
import { createLogger } from '../../src/lib/logger.js';
import { createPrismaClient } from '../../src/lib/prisma.js';
import { createRedisClient } from '../../src/lib/redis.js';
import { config } from '../support/integrationEnv.js';

const logger = createLogger(config);
const prisma = createPrismaClient(config);
const redis = createRedisClient(config, logger);

beforeAll(() => redis.connect());
afterAll(async () => {
  redis.destroy();
  await prisma.$disconnect();
});

it('connects to PostgreSQL with every migration applied', async () => {
  const [{ pending }] = await prisma.$queryRaw`
    SELECT count(*)::int AS pending FROM "_prisma_migrations" WHERE finished_at IS NULL`;
  expect(pending).toBe(0);
  expect(await prisma.user.count()).toBeGreaterThanOrEqual(0);
});

it('reads and writes Redis, including key expiry', async () => {
  const key = `test:connectivity:${randomUUID()}`;
  await redis.set(key, 'ok', { expiration: { type: 'PX', value: 200 } });
  expect(await redis.get(key)).toBe('ok');
  expect(await redis.pTTL(key)).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(await redis.get(key)).toBeNull();
});

it('is ready against real PostgreSQL and Redis, and notices Redis going away', async () => {
  const app = createApp({
    config,
    logger,
    healthChecks: { database: () => prisma.$queryRaw`SELECT 1`, redis: () => redis.ping() },
    services: createServices({ config, prisma, redis, logger, google: null }),
  });

  const ready = await request(app).get('/health').expect(200);
  expect(ready.body).toEqual({ data: { status: 'ok', checks: { database: 'up', redis: 'up' } } });

  await redis.close();
  const degraded = await request(app).get('/health').expect(503);
  expect(degraded.body.data.checks).toEqual({ database: 'up', redis: 'down' });
  await redis.connect();
});
