import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { io as connectSocket } from 'socket.io-client';
import { createApp } from '../../src/app.js';
import { createServices } from '../../src/container.js';
import { createLogger } from '../../src/lib/logger.js';
import { createPrismaClient } from '../../src/lib/prisma.js';
import { createRedisClient } from '../../src/lib/redis.js';
import { attachSocketServer } from '../../src/modules/games/socket.js';
import { config as baseConfig } from './integrationEnv.js';

/**
 * The real app, Socket.IO server, PostgreSQL and Redis, listening on a random port.
 * Rows are tagged with a per-harness id and removed in `close()`; existing data is untouched.
 */
export async function startHarness({ google = null, configOverrides = {}, engineOptions = {}, hostOptions = {} } = {}) {
  const config = Object.freeze({ ...baseConfig, ...configOverrides });
  const logger = createLogger(config);
  const prisma = createPrismaClient(config);
  const redis = createRedisClient(config, logger);
  await redis.connect();
  const services = createServices({ config, prisma, redis, logger, google, engineOptions, hostOptions });
  const app = createApp({
    config,
    logger,
    healthChecks: { database: () => prisma.$queryRaw`SELECT 1`, redis: () => redis.ping() },
    services,
  });
  const server = createServer(app);
  const realtime = attachSocketServer(server, { config, sessionService: services.sessionService, engine: services.engine, logger });
  services.realtime.disconnectSession = realtime.disconnectSession;
  services.realtime.isUserOnline = realtime.isUserOnline;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  const tag = `test-${randomUUID().slice(0, 8)}`;
  const userIds = [];
  const sockets = [];

  /** A user with a real session, as the OAuth callback would create it. */
  async function signIn({ role = 'user', name = 'Player' } = {}) {
    const user = await prisma.user.create({
      data: { googleSub: `${tag}-${randomUUID()}`, email: `${randomUUID().slice(0, 8)}@${tag}.invalid`, displayName: name, role },
    });
    userIds.push(user.id);
    const session = await services.sessionService.createSession(user.id, 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0');
    const csrf = randomUUID();
    const cookie = `qb_session=${session.accessToken}; qb_refresh=${session.refreshToken}; csrf_token=${csrf}`;
    return { user, session, csrf, cookie, headers: { Cookie: cookie, 'X-CSRF-Token': csrf } };
  }

  /** A connected Socket.IO client using the account's cookies, as a browser would. */
  function socketFor(account, { origin } = {}) {
    const socket = connectSocket(url, {
      path: '/socket.io',
      transports: ['websocket'],
      reconnection: false,
      extraHeaders: { Cookie: account.cookie, ...(origin ? { Origin: origin } : {}) },
    });
    sockets.push(socket);
    return socket;
  }

  async function close() {
    for (const socket of sockets) socket.disconnect();
    services.engine.stopAll();
    await realtime.close();
    // Order matters: games restrict deleting quizzes and users, quizzes restrict deleting users.
    await prisma.game.deleteMany({ where: { hostId: { in: userIds } } });
    await prisma.quiz.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    redis.destroy();
    await prisma.$disconnect();
  }

  return { app, url, config, prisma, redis, services, signIn, socketFor, close, trackUser: (id) => userIds.push(id), tag };
}

/** Emits an event and resolves with the acknowledgement. */
export function emit(socket, event, payload) {
  return new Promise((resolve, reject) => {
    socket.timeout(5000).emit(event, payload, (err, reply) => (err ? reject(err) : resolve(reply)));
  });
}

/** Resolves with the next `game:state` matching `predicate`. */
export function nextState(socket, predicate = () => true, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('game:state', listener);
      reject(new Error('Timed out waiting for game state'));
    }, timeoutMs);
    function listener(state) {
      if (!predicate(state)) return;
      clearTimeout(timer);
      socket.off('game:state', listener);
      resolve(state);
    }
    socket.on('game:state', listener);
  });
}

export function connected(socket) {
  return new Promise((resolve, reject) => {
    if (socket.connected) return resolve();
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
}

/** A complete quiz body: `n` questions, the correct answer is always option index 1. */
export function quizBody(n = 2, { title = 'Integration quiz', timeLimitSeconds = 20, points = 10 } = {}) {
  return {
    title,
    description: 'Made by the test suite',
    questions: Array.from({ length: n }, (_, i) => ({
      text: `Question ${i + 1}?`,
      timeLimitSeconds,
      points,
      options: [{ text: `Wrong ${i}` }, { text: `Right ${i}` }, { text: `Nope ${i}` }, { text: `Never ${i}` }],
      correctIndex: 1,
    })),
  };
}
