import { AppError } from '../../lib/errors.js';

/** The Hosting class is freed after this long without requests or live connections from its host. */
export const HOST_IDLE_MS = 15 * 60 * 1000;
/** lastSeenAt is written at most this often per host, not on every request. */
const TOUCH_INTERVAL_MS = 30 * 1000;
const SLOT_ID = 1;
const OPEN = ['lobby', 'in_progress'];

const isUniqueViolation = (err) => err?.code === 'P2002';

/**
 * The single Hosting class. Whoever takes it is the only `admin` until it is freed: when the
 * session that took it signs out or is revoked, or when the host has been idle for HOST_IDLE_MS
 * (then that session is also signed out). The one-row HostSlot table makes "one host" a database
 * rule; the role changes in the same transaction as the slot, so the two never disagree.
 *
 * `isUserOnline` and `onSessionRevoked` come from the Socket.IO layer once it exists.
 */
export function createHostService({ prisma, engine, sessionService, logger, now = Date.now, idleMs = HOST_IDLE_MS }) {
  const lastTouch = new Map();
  // Often enough that an active host never looks idle, however short idleMs is (tests).
  const touchEvery = Math.min(TOUCH_INTERVAL_MS, idleMs / 4);
  const hooks = { isUserOnline: () => false, onSessionRevoked: () => {} };

  /** Ends the games the former host left open: a lobby is cancelled, a running game finishes. */
  async function closeHostedGames(userId) {
    const games = await prisma.game.findMany({ where: { hostId: userId, status: { in: OPEN } }, select: { id: true } });
    for (const { id } of games) {
      try {
        await engine.end({ id: userId }, id);
      } catch (err) {
        logger.warn({ err, gameId: id }, 'Could not end a game of a former host; cancelling it');
      }
      // The engine may have no live copy of the game (for example after a restart).
      await prisma.game.updateMany({ where: { id, status: { in: OPEN } }, data: { status: 'cancelled', endedAt: new Date(now()) } });
    }
  }

  /** Frees the slot if `where` matches the holder. Returns the former holder's id, or null. */
  async function release(where, reason) {
    const freed = await prisma.$transaction(async (tx) => {
      const slot = await tx.hostSlot.findFirst({ where: { id: SLOT_ID, ...where } });
      if (!slot) return null;
      await tx.hostSlot.delete({ where: { id: SLOT_ID } });
      await tx.user.update({ where: { id: slot.userId }, data: { role: 'user' } });
      return slot;
    });
    if (!freed) return null;
    lastTouch.delete(freed.userId);
    logger.info({ userId: freed.userId, reason }, 'Hosting class freed');
    await closeHostedGames(freed.userId);
    return freed;
  }

  const idleSince = (slot) => now() - slot.lastSeenAt.getTime();

  /** Frees an idle slot: the host is signed out, so their open pages see the change at once. */
  async function releaseIfIdle(slot) {
    if (!slot) return null;
    if (hooks.isUserOnline(slot.userId)) {
      await prisma.hostSlot.updateMany({ where: { id: SLOT_ID, userId: slot.userId }, data: { lastSeenAt: new Date(now()) } });
      return slot;
    }
    if (idleSince(slot) < idleMs) return slot;
    const freed = await release({ sessionId: slot.sessionId }, 'idle');
    if (freed) {
      await sessionService.revoke(freed.sessionId);
      hooks.onSessionRevoked(freed.sessionId);
    }
    return null;
  }

  return {
    hooks,

    /** Who holds the Hosting class, as any signed-in user may see it. */
    async status(viewer) {
      const slot = await releaseIfIdle(await prisma.hostSlot.findUnique({ where: { id: SLOT_ID } }));
      if (!slot) return { taken: false, hostName: null, isMe: false };
      const host = await prisma.user.findUnique({ where: { id: slot.userId }, select: { displayName: true } });
      return { taken: true, hostName: host?.displayName ?? null, isMe: slot.userId === viewer.id };
    },

    /** Takes the Hosting class for this sign-in, making the user the admin. */
    async claim(user, sessionId) {
      await releaseIfIdle(await prisma.hostSlot.findUnique({ where: { id: SLOT_ID } }));
      try {
        await prisma.$transaction(async (tx) => {
          // Same per-user lock as joining a game, so nobody can join as a player and take the
          // Hosting class at the same moment.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${user.id}, 0))`;
          const slot = await tx.hostSlot.findUnique({ where: { id: SLOT_ID } });
          if (slot && slot.userId !== user.id) throw new AppError(409, 'HOST_TAKEN', 'Someone else is hosting right now');
          const playing = await tx.gamePlayer.findFirst({ where: { userId: user.id, game: { status: { in: OPEN } } } });
          if (playing) {
            throw new AppError(409, 'ALREADY_PLAYING', 'You are a player in an open game. Leave it or wait for it to end before you host.');
          }
          const at = new Date(now());
          if (slot) {
            // Already the host (perhaps from another device): this sign-in now holds the slot.
            await tx.hostSlot.update({ where: { id: SLOT_ID }, data: { sessionId, lastSeenAt: at } });
          } else {
            await tx.hostSlot.create({ data: { id: SLOT_ID, userId: user.id, sessionId, claimedAt: at, lastSeenAt: at } });
          }
          await tx.user.update({ where: { id: user.id }, data: { role: 'admin' } });
        });
      } catch (err) {
        // Two users pressed "Hosting class" at the same moment: the single row admits one.
        if (isUniqueViolation(err)) throw new AppError(409, 'HOST_TAKEN', 'Someone else is hosting right now');
        throw err;
      }
      logger.info({ userId: user.id }, 'Hosting class taken');
      return { taken: true, hostName: user.displayName, isMe: true };
    },

    /** Called on every request and socket event by the host; keeps the slot from going idle. */
    async touch(userId) {
      const last = lastTouch.get(userId) ?? 0;
      if (now() - last < touchEvery) return;
      lastTouch.set(userId, now());
      await prisma.hostSlot.updateMany({ where: { id: SLOT_ID, userId }, data: { lastSeenAt: new Date(now()) } });
    },

    /** A session signed out or was revoked: frees the Hosting class if that session held it. */
    sessionEnded(sessionId) {
      return release({ sessionId }, 'signed out');
    },

    /** Run periodically: frees the slot of a host who has gone idle. */
    async sweep() {
      await releaseIfIdle(await prisma.hostSlot.findUnique({ where: { id: SLOT_ID } }));
    },
  };
}
