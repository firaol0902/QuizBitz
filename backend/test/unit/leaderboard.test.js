import { describe, expect, it, vi } from 'vitest';
import { createLeaderboardService, rankPlayers } from '../../src/modules/games/leaderboard.service.js';
import { scoreAnswer } from '../../src/modules/games/game.engine.js';

const players = [
  { id: 'a', nickname: 'Ada', score: 900 },
  { id: 'b', nickname: 'Bob', score: 1500 },
  { id: 'c', nickname: 'Cy', score: 900 },
  { id: 'd', nickname: 'Di', score: 0 },
];
const prisma = { gamePlayer: { findMany: vi.fn(async () => players) } };
const logger = { warn: vi.fn() };

describe('ranking', () => {
  it('uses competition ranking: ties share a rank and the next rank skips', () => {
    expect(rankPlayers(players).map((e) => [e.nickname, e.rank])).toEqual([
      ['Bob', 1],
      ['Ada', 2],
      ['Cy', 2],
      ['Di', 4],
    ]);
  });
});

describe('scoring', () => {
  it('gives exactly the question points for a right answer, whatever the speed', () => {
    expect(scoreAnswer({ correct: true, points: 30, currentScore: 0 })).toBe(30);
    expect(scoreAnswer({ correct: true, points: 1, currentScore: 500 })).toBe(1);
  });

  it('takes 10 points for a wrong or missing answer, never below a total of 0', () => {
    expect(scoreAnswer({ correct: false, points: 30, currentScore: 50 })).toBe(-10);
    expect(scoreAnswer({ correct: false, points: 30, currentScore: 10 })).toBe(-10);
    expect(scoreAnswer({ correct: false, points: 30, currentScore: 4 })).toBe(-4);
    expect(Object.is(scoreAnswer({ correct: false, points: 30, currentScore: 0 }), 0)).toBe(true);
  });
});

describe('Redis fallback', () => {
  it('serves from PostgreSQL and reports BYPASS when Redis is not connected', async () => {
    const redis = { isReady: false, get: vi.fn(), incr: vi.fn(), set: vi.fn() };
    const service = createLeaderboardService({ prisma, redis, logger });
    const { board, cache } = await service.get('game');
    expect(cache).toBe('BYPASS');
    expect(board[0].nickname).toBe('Bob');
    expect(redis.get).not.toHaveBeenCalled();
    expect(redis.incr).not.toHaveBeenCalled();
    expect(await service.stats()).toEqual({ available: false });
  });

  it('falls back when a Redis command fails, without counting a fake hit or miss', async () => {
    const redis = { isReady: true, get: vi.fn(async () => { throw new Error('ECONNRESET'); }), incr: vi.fn(), set: vi.fn() };
    const service = createLeaderboardService({ prisma, redis, logger });
    expect((await service.get('game')).cache).toBe('BYPASS');
    expect(redis.incr).not.toHaveBeenCalled();
  });
});
