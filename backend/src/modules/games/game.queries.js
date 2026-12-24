import { AppError } from '../../lib/errors.js';

const LIVE = ['lobby', 'in_progress'];

/** Read-only views over games for dashboards and result pages. */
export function createGameQueries({ prisma }) {
  /** Host or seated player; anyone else is told the game does not exist. */
  async function assertCanView(user, gameId) {
    const game = await prisma.game.findUnique({
      where: { id: gameId },
      select: { id: true, hostId: true, status: true, joinCode: true, startedAt: true, endedAt: true, quiz: { select: { title: true } } },
    });
    if (!game) throw new AppError(404, 'GAME_NOT_FOUND', 'Game not found');
    if (game.hostId === user.id) return { game, playerId: null };
    const seat = await prisma.gamePlayer.findUnique({ where: { gameId_userId: { gameId, userId: user.id } }, select: { id: true } });
    if (!seat) throw new AppError(404, 'GAME_NOT_FOUND', 'Game not found');
    return { game, playerId: seat.id };
  }

  return {
    assertCanView,

    async hostOverview(hostId) {
      const [quizCount, publishedCount, gamesFinished, players, liveGames, recentGames] = await Promise.all([
        prisma.quiz.count({ where: { ownerId: hostId, archivedAt: null } }),
        prisma.quiz.count({ where: { ownerId: hostId, archivedAt: null, status: 'published' } }),
        prisma.game.count({ where: { hostId, status: 'finished' } }),
        prisma.gamePlayer.findMany({ where: { game: { hostId } }, distinct: ['userId'], select: { userId: true } }),
        prisma.game.findMany({
          where: { hostId, status: { in: LIVE } },
          orderBy: { createdAt: 'desc' },
          select: { id: true, joinCode: true, status: true, createdAt: true, quiz: { select: { title: true } }, _count: { select: { players: true } } },
        }),
        prisma.game.findMany({
          where: { hostId, status: { in: ['finished', 'cancelled'] } },
          orderBy: { endedAt: 'desc' },
          take: 10,
          select: {
            id: true,
            joinCode: true,
            status: true,
            endedAt: true,
            quiz: { select: { title: true } },
            _count: { select: { players: true } },
            results: { where: { rank: 1 }, select: { gamePlayer: { select: { nickname: true } } } },
          },
        }),
      ]);
      const summary = (game) => ({
        id: game.id,
        code: game.joinCode,
        status: game.status,
        quizTitle: game.quiz.title,
        playerCount: game._count.players,
      });
      return {
        stats: { quizCount, publishedCount, gamesFinished, uniquePlayers: players.length },
        liveGames: liveGames.map((game) => ({ ...summary(game), createdAt: game.createdAt.toISOString() })),
        recentGames: recentGames.map((game) => ({
          ...summary(game),
          endedAt: game.endedAt?.toISOString() ?? null,
          winners: game.results.map((r) => r.gamePlayer.nickname),
        })),
      };
    },

    async results(user, gameId) {
      const { game, playerId } = await assertCanView(user, gameId);
      if (game.status !== 'finished') {
        throw new AppError(409, 'GAME_NOT_FINISHED', 'Results are available once the game has finished');
      }
      const [results, questions, answers] = await Promise.all([
        prisma.gameResult.findMany({ where: { gameId }, orderBy: [{ rank: 'asc' }], include: { gamePlayer: { select: { nickname: true } } } }),
        prisma.question.findMany({
          where: { quiz: { games: { some: { id: gameId } } } },
          orderBy: { position: 'asc' },
          select: { id: true, text: true, points: true, answerOptions: { orderBy: { position: 'asc' }, select: { id: true, text: true, isCorrect: true } } },
        }),
        prisma.playerAnswer.findMany({
          where: { gamePlayer: { gameId } },
          select: { gamePlayerId: true, questionId: true, answerOptionId: true, isCorrect: true, pointsAwarded: true },
        }),
      ]);
      // The correct answers are revealed here, and only once the game has finished (checked above).
      const review = questions.map((question, i) => {
        const forQuestion = answers.filter((a) => a.questionId === question.id);
        const mine = playerId ? forQuestion.find((a) => a.gamePlayerId === playerId) : undefined;
        return {
          id: question.id,
          number: i + 1,
          text: question.text,
          points: question.points,
          correctOptionId: question.answerOptions.find((o) => o.isCorrect)?.id ?? null,
          options: question.answerOptions.map((o) => ({
            id: o.id,
            text: o.text,
            chosenCount: forQuestion.filter((a) => a.answerOptionId === o.id).length,
          })),
          timedOutCount: forQuestion.filter((a) => a.answerOptionId === null).length,
          // For a player: what they chose (null when time ran out) and the points it changed.
          // Absent when they never reached the question (the host ended the game first).
          mine: mine ? { optionId: mine.answerOptionId, isCorrect: mine.isCorrect, pointsAwarded: mine.pointsAwarded } : null,
        };
      });
      const questionCount = questions.length;
      return {
        game: {
          id: game.id,
          code: game.joinCode,
          quizTitle: game.quiz.title,
          startedAt: game.startedAt?.toISOString() ?? null,
          endedAt: game.endedAt?.toISOString() ?? null,
          questionCount,
          viewerIsHost: playerId === null,
        },
        results: results.map((r) => ({
          playerId: r.gamePlayerId,
          nickname: r.gamePlayer.nickname,
          rank: r.rank,
          score: r.finalScore,
          correctCount: r.correctCount,
          isMe: r.gamePlayerId === playerId,
        })),
        questions: review,
      };
    },

    /** Games the signed-in user played, newest first. */
    async myGames(userId) {
      const seats = await prisma.gamePlayer.findMany({
        where: { userId },
        orderBy: { joinedAt: 'desc' },
        take: 50,
        select: {
          id: true,
          nickname: true,
          score: true,
          joinedAt: true,
          result: { select: { rank: true, finalScore: true, correctCount: true } },
          game: { select: { id: true, joinCode: true, status: true, endedAt: true, quiz: { select: { title: true } }, _count: { select: { players: true } } } },
        },
      });
      return seats.map((seat) => ({
        gameId: seat.game.id,
        code: seat.game.joinCode,
        quizTitle: seat.game.quiz.title,
        status: seat.game.status,
        nickname: seat.nickname,
        playerCount: seat.game._count.players,
        joinedAt: seat.joinedAt.toISOString(),
        endedAt: seat.game.endedAt?.toISOString() ?? null,
        rank: seat.result?.rank ?? null,
        score: seat.result?.finalScore ?? seat.score,
        correctCount: seat.result?.correctCount ?? null,
      }));
    },
  };
}
