import { Server } from 'socket.io';
import { AppError } from '../../lib/errors.js';
import { COOKIES } from '../auth/cookies.js';
import { answerEventSchema, watchEventSchema } from './game.schemas.js';

export const sessionRoom = (sessionId) => `session:${sessionId}`;

/** Minimal Cookie header parser; values we issue are URL-safe so no decoding edge cases. */
export function readCookie(header, name) {
  if (typeof header !== 'string') return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function toAckError(err, logger) {
  if (err instanceof AppError) return { code: err.code, message: err.message };
  logger.error({ err }, 'Socket event failed');
  return { code: 'INTERNAL_ERROR', message: 'Something went wrong' };
}

/**
 * Socket.IO server for live games. Connections are authenticated with the same HttpOnly access
 * cookie as the API, and refused from origins outside ALLOWED_ORIGINS (cross-site WebSocket
 * hijacking). Every event is validated, authorized by the engine and acknowledged.
 */
export function attachSocketServer(httpServer, { config, sessionService, engine, logger }) {
  const allowed = new Set(config.allowedOrigins);
  const io = new Server(httpServer, {
    path: '/socket.io',
    serveClient: false,
    cors: { origin: [...allowed], credentials: true },
    allowRequest: (req, callback) => {
      const { origin } = req.headers;
      callback(null, !origin || allowed.has(origin));
    },
    maxHttpBufferSize: 10_000,
  });

  io.use(async (socket, next) => {
    try {
      const token = readCookie(socket.request.headers.cookie, COOKIES.access);
      const result = token ? await sessionService.authenticate(token) : { status: 'invalid' };
      if (result.status !== 'valid') {
        // The client refreshes on SESSION_EXPIRED and reconnects; AUTH_REQUIRED means sign in.
        return next(new Error(result.status === 'expired' ? 'SESSION_EXPIRED' : 'AUTH_REQUIRED'));
      }
      socket.data.user = result.user;
      socket.data.sessionId = result.sessionId;
      return next();
    } catch (err) {
      logger.error({ err }, 'Socket authentication failed');
      return next(new Error('AUTH_UNAVAILABLE'));
    }
  });

  engine.attach(io);

  io.on('connection', (socket) => {
    socket.join(sessionRoom(socket.data.sessionId));

    const handle = (event, schema, action) =>
      socket.on(event, async (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        const parsed = schema.safeParse(payload);
        if (!parsed.success) return reply({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid request' } });
        try {
          const result = await action(parsed.data);
          return reply({ ok: true, ...(result ?? {}) });
        } catch (err) {
          return reply({ ok: false, error: toAckError(err, logger) });
        }
      });

    handle('game:watch', watchEventSchema, ({ gameId }) => engine.watch(socket, gameId));
    handle('game:answer', answerEventSchema, ({ gameId, questionId, optionId }) =>
      engine.answer(socket.data.user, gameId, questionId, optionId),
    );
    handle('host:start', watchEventSchema, ({ gameId }) => engine.start(socket.data.user, gameId));
    handle('host:end', watchEventSchema, ({ gameId }) => engine.end(socket.data.user, gameId));

    socket.on('disconnect', () => engine.socketDisconnected(socket));
  });

  return {
    io,
    /** Whether this user has any live connection; a connected host is never idle. */
    isUserOnline(userId) {
      for (const socket of io.of('/').sockets.values()) if (socket.data.user?.id === userId) return true;
      return false;
    },
    /** Ends live connections of a revoked session, so revocation takes effect immediately. */
    disconnectSession(sessionId) {
      io.in(sessionRoom(sessionId)).disconnectSockets(true);
    },
    close: () => new Promise((resolve) => io.close(() => resolve())),
  };
}
