import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '../../src/lib/prisma.js';
import { config } from '../support/integrationEnv.js';

// Runs against the developer's own database locally, so it only creates rows tagged with a
// per-run id and deletes exactly those afterwards. It never truncates tables.
const prisma = createPrismaClient(config);
const run = randomUUID().slice(0, 8);
const userIds = [];

async function makeUser(label) {
  const user = await prisma.user.create({
    data: { googleSub: `test-${run}-${label}`, email: `${label}-${run}@test.invalid`, displayName: label },
  });
  userIds.push(user.id);
  return user;
}

// Codes are unique among active games, so each test draws its own random code.
const joinCode = () => String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');

let host;
let player;
let quiz;
let question;
let correct;
let wrong;

beforeAll(async () => {
  host = await makeUser('host');
  player = await makeUser('player');
  quiz = await prisma.quiz.create({
    data: {
      ownerId: host.id,
      title: 'Integration quiz',
      questions: {
        create: [
          {
            position: 0,
            text: 'Two plus two?',
            answerOptions: {
              create: [
                { position: 0, text: '4', isCorrect: true },
                { position: 1, text: '5' },
              ],
            },
          },
          { position: 1, text: 'Second question' },
        ],
      },
    },
    include: { questions: { include: { answerOptions: true }, orderBy: { position: 'asc' } } },
  });
  question = quiz.questions[0];
  [correct, wrong] = question.answerOptions.sort((a, b) => a.position - b.position);
});

afterAll(async () => {
  // Order matters: games and quizzes restrict deletion of their users.
  await prisma.game.deleteMany({ where: { hostId: { in: userIds } } });
  await prisma.quiz.deleteMany({ where: { ownerId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

async function startGame(code = joinCode()) {
  const game = await prisma.game.create({ data: { quizId: quiz.id, hostId: host.id, joinCode: code } });
  const seat = await prisma.gamePlayer.create({
    data: { gameId: game.id, userId: player.id, nickname: 'Ada' },
  });
  return { game, seat };
}

function answer(seat, overrides = {}) {
  return prisma.playerAnswer.create({
    data: {
      gamePlayerId: seat.id,
      questionId: question.id,
      answerOptionId: correct.id,
      isCorrect: true,
      pointsAwarded: 900,
      responseTimeMs: 1200,
      ...overrides,
    },
  });
}

describe('users', () => {
  it('defaults to the user role with UUID ids and timestamps', () => {
    expect(host.role).toBe('user');
    expect(host.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(host.createdAt).toBeInstanceOf(Date);
    expect(host.updatedAt).toBeInstanceOf(Date);
  });

  it('rejects a second account for the same Google identity', async () => {
    await expect(
      prisma.user.create({ data: { googleSub: host.googleSub, email: 'x@test.invalid', displayName: 'x' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('cascades session and refresh-token deletion with the user', async () => {
    const temp = await makeUser('temp');
    const expiresAt = new Date(Date.now() + 60_000);
    const session = await prisma.session.create({
      data: {
        userId: temp.id,
        tokenHash: 'a'.repeat(56) + run,
        accessExpiresAt: expiresAt,
        expiresAt,
        refreshTokens: { create: { tokenHash: 'b'.repeat(56) + run, expiresAt } },
      },
    });
    await prisma.user.delete({ where: { id: temp.id } });
    expect(await prisma.session.findUnique({ where: { id: session.id } })).toBeNull();
    expect(await prisma.refreshToken.count({ where: { sessionId: session.id } })).toBe(0);
  });

  it('rejects a session that expires before it starts', async () => {
    await expect(
      prisma.session.create({
        data: { userId: host.id, tokenHash: 'c'.repeat(56) + run, accessExpiresAt: new Date(0), expiresAt: new Date(0) },
      }),
    ).rejects.toThrow(/Session_expiresAt_check/);
  });
});

describe('quiz content', () => {
  it('allows only one correct option per question', async () => {
    await expect(
      prisma.answerOption.create({
        data: { questionId: question.id, position: 2, text: 'Four', isCorrect: true },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('rejects duplicate question positions in a quiz', async () => {
    await expect(
      prisma.question.create({ data: { quizId: quiz.id, position: 0, text: 'Duplicate' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it.each([4, 121])('rejects a %i second time limit', async (timeLimitSeconds) => {
    await expect(
      prisma.question.create({
        data: { quizId: quiz.id, position: 50 + timeLimitSeconds, text: 'Bad', timeLimitSeconds },
      }),
    ).rejects.toThrow(/Question_timeLimitSeconds_check/);
  });

  it.each([0, 101])('rejects a question worth %i points', async (points) => {
    await expect(
      prisma.question.create({
        data: { quizId: quiz.id, position: 300 + points, text: 'Bad', timeLimitSeconds: 20, points },
      }),
    ).rejects.toThrow(/Question_points_check/);
  });
});

describe('games', () => {
  // '12345 ' is what a five-digit code becomes in the CHAR(6) column; '1234567' overflows it.
  it.each(['12345 ', 'abcdef', '1234567'])('rejects join code %j', async (code) => {
    await expect(
      prisma.game.create({ data: { quizId: quiz.id, hostId: host.id, joinCode: code } }),
    ).rejects.toThrow();
  });

  it('keeps join codes unique among active games but reusable once a game ends', async () => {
    const code = joinCode();
    const { game } = await startGame(code);
    await expect(startGame(code)).rejects.toMatchObject({ code: 'P2002' });

    await prisma.game.update({ where: { id: game.id }, data: { status: 'finished' } });
    await expect(startGame(code)).resolves.toBeTruthy();
  });

  it('gives a user only one seat per game', async () => {
    const { game } = await startGame();
    await expect(
      prisma.gamePlayer.create({ data: { gameId: game.id, userId: player.id, nickname: 'Other' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('records one answer per player per question, even under concurrent submits', async () => {
    const { seat } = await startGame();
    const results = await Promise.allSettled([answer(seat), answer(seat), answer(seat)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')[0].reason).toMatchObject({ code: 'P2002' });
  });

  it('rejects an answer option that belongs to a different question', async () => {
    const { seat } = await startGame();
    const otherQuestion = quiz.questions[1];
    await expect(
      prisma.playerAnswer.create({
        data: {
          gamePlayerId: seat.id,
          questionId: otherQuestion.id,
          answerOptionId: wrong.id,
          isCorrect: false,
          pointsAwarded: 0,
          responseTimeMs: 10,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  // A wrong or missing answer costs at most 10 points (never taking a score below zero).
  it('accepts the largest penalty and rejects anything below it', async () => {
    const { seat } = await startGame();
    await expect(answer(seat, { isCorrect: false, pointsAwarded: -10 })).resolves.toMatchObject({ pointsAwarded: -10 });
    const { seat: other } = await startGame();
    await expect(answer(other, { isCorrect: false, pointsAwarded: -11 })).rejects.toThrow(/pointsAwarded_check/);
  });

  it('records a question that ran out of time without an option', async () => {
    const { seat } = await startGame();
    await expect(answer(seat, { answerOptionId: null, isCorrect: false, pointsAwarded: 0 })).resolves.toMatchObject({
      answerOptionId: null,
    });
  });

  it('rejects a result for a player from another game', async () => {
    const { seat } = await startGame();
    const { game: otherGame } = await startGame();
    await expect(
      prisma.gameResult.create({
        data: { gameId: otherGame.id, gamePlayerId: seat.id, rank: 1, finalScore: 0, correctCount: 0 },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('deletes players, answers and results with their game', async () => {
    const { game, seat } = await startGame();
    await answer(seat);
    await prisma.gameResult.create({
      data: { gameId: game.id, gamePlayerId: seat.id, rank: 1, finalScore: 900, correctCount: 1 },
    });
    await prisma.game.delete({ where: { id: game.id } });
    expect(await prisma.gamePlayer.count({ where: { gameId: game.id } })).toBe(0);
    expect(await prisma.playerAnswer.count({ where: { gamePlayerId: seat.id } })).toBe(0);
    expect(await prisma.gameResult.count({ where: { gameId: game.id } })).toBe(0);
  });
});
