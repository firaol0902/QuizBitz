export const LEADERBOARD_TTL_SECONDS = 60 * 60;
export const CACHE_KEYS = Object.freeze({
  prefix: 'leaderboard:',
  hits: 'cache:stats:hits',
  misses: 'cache:stats:misses',
});

/** Competition ranking: equal scores share a rank and the next rank skips (1, 1, 3). */
export function rankPlayers(players) {
  const sorted = [...players].sort((a, b) => b.score - a.score || a.nickname.localeCompare(b.nickname));
  let rank = 0;
  return sorted.map((player, i) => {
    if (i === 0 || player.score !== sorted[i - 1].score) rank = i + 1;
    return { playerId: player.id, nickname: player.nickname, score: player.score, rank };
  });
}

/**
 * Leaderboards are read from Redis and computed from PostgreSQL on a miss.
 * Scores change only when a question is revealed; the engine then calls `refresh`, which
 * writes the new board through to Redis. If Redis is unavailable every read goes to the
 * database and reports `BYPASS`; hit and miss counters only count real cache lookups.
 */
export function createLeaderboardService({ prisma, redis, logger }) {
  const key = (gameId) => `${CACHE_KEYS.prefix}${gameId}`;
  const redisReady = () => Boolean(redis?.isReady);

  async function compute(gameId) {
    const players = await prisma.gamePlayer.findMany({
      where: { gameId },
      select: { id: true, nickname: true, score: true },
    });
    return rankPlayers(players);
  }

  async function store(gameId, board) {
    if (!redisReady()) return;
    try {
      await redis.set(key(gameId), JSON.stringify(board), { expiration: { type: 'EX', value: LEADERBOARD_TTL_SECONDS } });
    } catch (err) {
      logger.warn({ err, gameId }, 'Leaderboard cache write failed');
    }
  }

  return {
    compute,

    /**
     * `ttlSeconds` is how long the cached copy has left, as Redis reports it: the remaining
     * time after a HIT, the full TTL after a MISS stored a fresh copy, null on BYPASS.
     * @returns {Promise<{ board: ReturnType<typeof rankPlayers>, cache: 'HIT' | 'MISS' | 'BYPASS', ttlSeconds: number | null }>}
     */
    async get(gameId) {
      if (redisReady()) {
        try {
          const cached = await redis.get(key(gameId));
          if (cached !== null) {
            const [, ttl] = await Promise.all([redis.incr(CACHE_KEYS.hits), redis.ttl(key(gameId))]);
            return { board: JSON.parse(cached), cache: 'HIT', ttlSeconds: ttl >= 0 ? ttl : null };
          }
          await redis.incr(CACHE_KEYS.misses);
          const board = await compute(gameId);
          await store(gameId, board);
          return { board, cache: 'MISS', ttlSeconds: LEADERBOARD_TTL_SECONDS };
        } catch (err) {
          logger.warn({ err, gameId }, 'Leaderboard cache read failed; using the database');
        }
      }
      return { board: await compute(gameId), cache: 'BYPASS', ttlSeconds: null };
    },

    /** Recomputes after scores changed and replaces the cached copy. */
    async refresh(gameId) {
      const board = await compute(gameId);
      await store(gameId, board);
      return board;
    },

    /** Drops the cached copy. Resolves to whether Redis was reachable to do it. */
    async invalidate(gameId) {
      if (!redisReady()) return false;
      try {
        await redis.del(key(gameId));
        return true;
      } catch (err) {
        logger.warn({ err, gameId }, 'Leaderboard cache invalidation failed');
        return false;
      }
    },

    /** Real counters and keys from Redis, or `{ available: false }` when it cannot be reached. */
    async stats() {
      if (!redisReady()) return { available: false };
      try {
        const [hits, misses] = await Promise.all([redis.get(CACHE_KEYS.hits), redis.get(CACHE_KEYS.misses)]);
        const entries = [];
        for await (const keys of redis.scanIterator({ MATCH: `${CACHE_KEYS.prefix}*`, COUNT: 100 })) {
          for (const entryKey of keys) {
            if (entries.length >= 100) break;
            entries.push({ key: entryKey, gameId: entryKey.slice(CACHE_KEYS.prefix.length), ttlSeconds: await redis.ttl(entryKey) });
          }
        }
        entries.sort((a, b) => a.key.localeCompare(b.key));
        return { available: true, hits: Number(hits ?? 0), misses: Number(misses ?? 0), ttlSeconds: LEADERBOARD_TTL_SECONDS, entries };
      } catch (err) {
        logger.warn({ err }, 'Reading cache statistics failed');
        return { available: false };
      }
    },
  };
}
