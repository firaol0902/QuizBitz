import { randomInt } from 'node:crypto';
import { AppError } from '../../lib/errors.js';

export const MAX_PLAYERS = 200;
const JOIN_CODE_ATTEMPTS = 20;
// How long a finished or cancelled game stays in memory so reconnecting screens still see it.
const RETAIN_ENDED_MS = 10 * 60 * 1000;
// Lobbies older than this are abandoned and are cancelled at startup, freeing their codes.
const STALE_LOBBY_MS = 12 * 60 * 60 * 1000;

export const rooms = Object.freeze({
  host: (gameId) => `game:${gameId}:host`,
  player: (gameId, playerId) => `game:${gameId}:player:${playerId}`,
});

const fail = (status, code, message) => new AppError(status, code, message);
const errors = {
  notFound: () => fail(404, 'GAME_NOT_FOUND', 'No game found with that code'),
  notHost: () => fail(403, 'NOT_GAME_HOST', 'Only the host can control this game'),
  notPlayer: () => fail(403, 'NOT_IN_GAME', 'Join this game first'),
  closed: () => fail(409, 'QUESTION_CLOSED', 'This question is no longer open'),
  duplicate: () => fail(409, 'ALREADY_ANSWERED', 'You already answered this question'),
  over: () => fail(409, 'GAME_OVER', 'This game has ended'),
};

/** 6 digits from the CSPRNG; leading zeros allowed. Uniqueness among live games is the DB's job. */
export function generateJoinCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/**
 * Points for a correct answer: half the question's points for being right, the other half
 * scaled by how much time was left. Wrong or missing answers score nothing.
 */
export function scoreAnswer({ correct, points, durationMs, remainingMs }) {
  if (!correct) return 0;
  const fraction = Math.min(1, Math.max(0, remainingMs / durationMs));
  return Math.round(points * (0.5 + 0.5 * fraction));
}

const isUniqueViolation = (err) => err?.code === 'P2002';

/**
 * The authoritative game engine. Game state lives in this process while a game runs and every
 * outcome is written to PostgreSQL: seats, each answer with its points, running scores, final
 * results. Clients only send intents (join, answer, advance); they never decide correctness,
 * timing or scores.
 *
 * One backend instance owns all live games. Running several instances would need a shared
 * Socket.IO adapter and game ownership, which this project does not need.
 */
export function createGameEngine({ prisma, quizService, leaderboard, logger, now = Date.now }) {
  /** @type {Map<string, any>} */
  const runtimes = new Map();
  let io = null;

  // ------------------------------------------------------------------ state shaping

  function liveQuestion(rt) {
    const q = rt.questions[rt.index];
    return {
      id: q.id,
      text: q.text,
      // Deliberately rebuilt field by field: the correct option id must never be in here.
      options: q.options.map((option) => ({ id: option.id, text: option.text })),
      number: rt.index + 1,
      total: rt.questions.length,
      endsAt: rt.endsAt,
      durationSeconds: q.timeLimitSeconds,
    };
  }

  /** What one viewer may see right now. Players only ever get their own answer and points. */
  function stateFor(rt, viewer) {
    const me = viewer.kind === 'player' ? rt.players.get(viewer.playerId) : null;
    const base = {
      gameId: rt.id,
      code: rt.code,
      quizTitle: rt.quizTitle,
      players: [...rt.players.values()].map((p) => ({ id: p.id, nickname: p.nickname, connected: p.sockets > 0 })),
      me: me ? { id: me.id, nickname: me.nickname } : null,
      myScore: me?.score ?? 0,
      serverTime: now(),
    };
    const mine = me ? rt.answers.get(me.id) : undefined;

    switch (rt.phase) {
      case 'lobby':
        return { ...base, phase: 'lobby' };
      case 'question':
      case 'closing':
        return {
          ...base,
          phase: 'question',
          question: liveQuestion(rt),
          answeredCount: rt.answers.size,
          myAnswerId: mine?.optionId ?? null,
        };
      case 'reveal':
        return {
          ...base,
          phase: 'reveal',
          question: liveQuestion(rt),
          correctOptionId: rt.questions[rt.index].correctOptionId,
          answerCounts: rt.answerCounts,
          myAnswerId: mine?.optionId ?? null,
          myPoints: mine?.points ?? 0,
        };
      case 'leaderboard':
        return { ...base, phase: 'leaderboard', leaderboard: rt.board, isFinalQuestion: rt.index === rt.questions.length - 1 };
      case 'podium':
        return { ...base, phase: 'podium', leaderboard: rt.board };
      case 'cancelled':
        return { ...base, phase: 'cancelled' };
      default:
        throw new Error(`Unknown phase ${rt.phase}`);
    }
  }

  function broadcast(rt) {
    if (!io) return;
    io.to(rooms.host(rt.id)).emit('game:state', stateFor(rt, { kind: 'host' }));
    for (const player of rt.players.values()) {
      if (player.sockets > 0) {
        io.to(rooms.player(rt.id, player.id)).emit('game:state', stateFor(rt, { kind: 'player', playerId: player.id }));
      }
    }
  }

  // ------------------------------------------------------------------ runtime lifecycle

  function buildRuntime(game, quiz, players) {
    return {
      id: game.id,
      code: game.joinCode,
      hostId: game.hostId,
      quizTitle: quiz.title,
      questions: quiz.questions.map((q) => ({
        id: q.id,
        text: q.text,
        timeLimitSeconds: q.timeLimitSeconds,
        points: q.points,
        options: q.answerOptions.map((o) => ({ id: o.id, text: o.text })),
        correctOptionId: q.answerOptions.find((o) => o.isCorrect)?.id,
      })),
      phase: 'lobby',
      index: -1,
      players: new Map(players.map((p) => [p.id, { id: p.id, userId: p.userId, nickname: p.nickname, score: p.score, sockets: 0 }])),
      answers: new Map(),
      answerCounts: {},
      pending: new Set(),
      board: [],
      endsAt: 0,
      timer: null,
      // Host actions and timer expiry run one at a time per game, so two quick clicks
      // can never skip a phase.
      queue: Promise.resolve(),
    };
  }

  function enqueue(rt, action) {
    const run = rt.queue.then(action);
    rt.queue = run.catch(() => {});
    return run;
  }

  /** Lobbies survive a restart (they have no timers); everything else is only ever in memory. */
  async function getRuntime(gameId) {
    const existing = runtimes.get(gameId);
    if (existing) return existing;
    const game = await prisma.game.findUnique({
      where: { id: gameId },
      include: {
        quiz: { include: { questions: { orderBy: { position: 'asc' }, include: { answerOptions: { orderBy: { position: 'asc' } } } } } },
        players: { orderBy: { joinedAt: 'asc' } },
      },
    });
    if (!game || game.status !== 'lobby') return null;
    // Another call may have loaded it while we waited for the database.
    if (runtimes.has(gameId)) return runtimes.get(gameId);
    const rt = buildRuntime(game, game.quiz, game.players);
    runtimes.set(gameId, rt);
    return rt;
  }

  function retireLater(rt) {
    clearTimeout(rt.timer);
    setTimeout(() => {
      if (runtimes.get(rt.id) === rt) runtimes.delete(rt.id);
    }, RETAIN_ENDED_MS).unref();
  }

  // ------------------------------------------------------------------ phase transitions

  async function openQuestion(rt, index) {
    const question = rt.questions[index];
    rt.index = index;
    rt.answers = new Map();
    rt.answerCounts = Object.fromEntries(question.options.map((o) => [o.id, 0]));
    rt.openedAt = now();
    rt.endsAt = rt.openedAt + question.timeLimitSeconds * 1000;
    rt.phase = 'question';
    await prisma.game.update({
      where: { id: rt.id },
      data: index === 0
        ? { status: 'in_progress', startedAt: new Date(rt.openedAt), currentQuestionIndex: 0 }
        : { currentQuestionIndex: index },
    });
    clearTimeout(rt.timer);
    rt.timer = setTimeout(() => {
      enqueue(rt, () => closeQuestion(rt)).catch((err) => logger.error({ err, gameId: rt.id }, 'Closing question failed'));
    }, rt.endsAt - now());
    rt.timer.unref?.();
    broadcast(rt);
  }

  /** Stops accepting answers, waits for in-flight writes, then adds this question's points. */
  async function closeQuestion(rt) {
    if (rt.phase !== 'question') return;
    rt.phase = 'closing';
    clearTimeout(rt.timer);
    await Promise.allSettled([...rt.pending]);

    const question = rt.questions[rt.index];
    await prisma.$executeRaw`
      UPDATE "GamePlayer" AS gp
      SET "score" = gp."score" + pa."pointsAwarded"
      FROM "PlayerAnswer" AS pa
      WHERE pa."gamePlayerId" = gp."id" AND pa."questionId" = ${question.id}::uuid AND gp."gameId" = ${rt.id}::uuid`;

    for (const [playerId, answer] of rt.answers) {
      rt.answerCounts[answer.optionId] = (rt.answerCounts[answer.optionId] ?? 0) + 1;
      const player = rt.players.get(playerId);
      if (player) player.score += answer.points;
    }
    rt.board = await leaderboard.refresh(rt.id);
    rt.phase = 'reveal';
    broadcast(rt);
  }

  async function finish(rt) {
    const board = await leaderboard.refresh(rt.id);
    const correct = await prisma.playerAnswer.groupBy({
      by: ['gamePlayerId'],
      where: { gamePlayer: { gameId: rt.id }, isCorrect: true },
      _count: { _all: true },
    });
    const correctBy = new Map(correct.map((row) => [row.gamePlayerId, row._count._all]));

    await prisma.$transaction([
      prisma.gameResult.createMany({
        data: board.map((entry) => ({
          gameId: rt.id,
          gamePlayerId: entry.playerId,
          rank: entry.rank,
          finalScore: entry.score,
          correctCount: correctBy.get(entry.playerId) ?? 0,
        })),
      }),
      prisma.game.update({ where: { id: rt.id }, data: { status: 'finished', endedAt: new Date() } }),
    ]);
    rt.board = board;
    rt.phase = 'podium';
    broadcast(rt);
    retireLater(rt);
  }

  async function runtimeForHost(user, gameId) {
    const rt = await getRuntime(gameId);
    if (!rt) throw errors.over();
    if (rt.hostId !== user.id) throw errors.notHost();
    return rt;
  }

  // ------------------------------------------------------------------ public API

  return {
    attach(server) {
      io = server;
    },

    /** Called once at startup: running games cannot resume without their in-memory timers. */
    async recoverOnStartup() {
      const endedAt = new Date();
      const interrupted = await prisma.game.updateMany({ where: { status: 'in_progress' }, data: { status: 'cancelled', endedAt } });
      const stale = await prisma.game.updateMany({
        where: { status: 'lobby', createdAt: { lt: new Date(now() - STALE_LOBBY_MS) } },
        data: { status: 'cancelled', endedAt },
      });
      if (interrupted.count + stale.count > 0) {
        logger.warn({ interrupted: interrupted.count, staleLobbies: stale.count }, 'Cancelled games left over from a previous run');
      }
    },

    async createGame(user, quizId) {
      const quiz = await quizService.getPlayable(user.id, quizId);
      for (let attempt = 0; attempt < JOIN_CODE_ATTEMPTS; attempt += 1) {
        try {
          const game = await prisma.game.create({ data: { quizId: quiz.id, hostId: user.id, joinCode: generateJoinCode() } });
          runtimes.set(game.id, buildRuntime(game, quiz, []));
          logger.info({ gameId: game.id, quizId }, 'Game created');
          return { gameId: game.id, code: game.joinCode };
        } catch (err) {
          // The partial unique index rejected a code that a live game already uses: draw again.
          if (!isUniqueViolation(err)) throw err;
        }
      }
      throw fail(503, 'NO_JOIN_CODE', 'Could not allocate a game code. Try again.');
    },

    async joinGame(user, { code, nickname }) {
      const game = await prisma.game.findFirst({
        where: { joinCode: code, status: { in: ['lobby', 'in_progress'] } },
        select: { id: true, hostId: true, status: true },
      });
      if (!game) throw errors.notFound();
      if (game.hostId === user.id) throw fail(409, 'HOST_CANNOT_PLAY', 'You are hosting this game, so you cannot join it as a player');

      const seat = await prisma.gamePlayer.findUnique({ where: { gameId_userId: { gameId: game.id, userId: user.id } } });
      if (seat) return { gameId: game.id, playerId: seat.id, nickname: seat.nickname };
      if (game.status !== 'lobby') throw fail(409, 'GAME_ALREADY_STARTED', 'This game has already started');

      const rt = await getRuntime(game.id);
      if (!rt || rt.phase !== 'lobby') throw fail(409, 'GAME_ALREADY_STARTED', 'This game has already started');
      if (rt.players.size >= MAX_PLAYERS) throw fail(409, 'GAME_FULL', 'This game is full');
      const taken = [...rt.players.values()].some((p) => p.nickname.toLowerCase() === nickname.toLowerCase());
      if (taken) throw fail(409, 'NICKNAME_TAKEN', 'Someone in this game already has that nickname');

      let created;
      try {
        created = await prisma.gamePlayer.create({ data: { gameId: game.id, userId: user.id, nickname } });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        const raced = await prisma.gamePlayer.findUnique({ where: { gameId_userId: { gameId: game.id, userId: user.id } } });
        if (raced) return { gameId: game.id, playerId: raced.id, nickname: raced.nickname };
        throw fail(409, 'NICKNAME_TAKEN', 'Someone in this game already has that nickname');
      }
      rt.players.set(created.id, { id: created.id, userId: user.id, nickname, score: 0, sockets: 0 });
      broadcast(rt);
      return { gameId: game.id, playerId: created.id, nickname };
    },

    /** Leaving is only possible in the lobby; mid-game a player simply stops answering. */
    async leaveGame(user, gameId) {
      const rt = await getRuntime(gameId);
      if (!rt || rt.phase !== 'lobby') throw fail(409, 'GAME_ALREADY_STARTED', 'You can only leave before the game starts');
      const player = [...rt.players.values()].find((p) => p.userId === user.id);
      if (!player) throw errors.notPlayer();
      await prisma.gamePlayer.delete({ where: { id: player.id } });
      rt.players.delete(player.id);
      io?.in(rooms.player(rt.id, player.id)).emit('game:left');
      io?.in(rooms.player(rt.id, player.id)).socketsLeave(rooms.player(rt.id, player.id));
      broadcast(rt);
    },

    /**
     * Subscribes a socket to a game after checking who it is. Returns the viewer's current state.
     * Finished and cancelled games that are no longer in memory are rebuilt from the database.
     */
    async watch(socket, gameId) {
      const user = socket.data.user;
      const game = await prisma.game.findUnique({ where: { id: gameId }, select: { id: true, hostId: true, status: true, joinCode: true, quiz: { select: { title: true } } } });
      if (!game) throw errors.notFound();

      let viewer;
      if (game.hostId === user.id) viewer = { kind: 'host' };
      else {
        const seat = await prisma.gamePlayer.findUnique({ where: { gameId_userId: { gameId, userId: user.id } } });
        if (!seat) throw errors.notPlayer();
        viewer = { kind: 'player', playerId: seat.id };
      }

      const rt = await getRuntime(gameId);
      if (!rt) return { role: viewer.kind, state: await this.endedState(game, viewer) };

      const watched = socket.data.games ?? (socket.data.games = new Map());
      if (!watched.has(gameId)) {
        watched.set(gameId, viewer);
        if (viewer.kind === 'host') socket.join(rooms.host(gameId));
        else {
          socket.join(rooms.player(gameId, viewer.playerId));
          const player = rt.players.get(viewer.playerId);
          if (player) {
            player.sockets += 1;
            if (player.sockets === 1) broadcast(rt);
          }
        }
      }
      return { role: viewer.kind, state: stateFor(rt, viewer) };
    },

    async endedState(game, viewer) {
      const base = { gameId: game.id, code: game.joinCode, quizTitle: game.quiz.title, players: [], me: null, myScore: 0, serverTime: now() };
      if (game.status !== 'finished') return { ...base, phase: 'cancelled' };
      const results = await prisma.gameResult.findMany({ where: { gameId: game.id }, orderBy: [{ rank: 'asc' }], include: { gamePlayer: true } });
      const board = results.map((r) => ({ playerId: r.gamePlayerId, nickname: r.gamePlayer.nickname, score: r.finalScore, rank: r.rank }));
      const mine = viewer.kind === 'player' ? results.find((r) => r.gamePlayerId === viewer.playerId) : undefined;
      return {
        ...base,
        players: board.map((e) => ({ id: e.playerId, nickname: e.nickname, connected: false })),
        me: mine ? { id: mine.gamePlayerId, nickname: mine.gamePlayer.nickname } : null,
        myScore: mine?.finalScore ?? 0,
        phase: 'podium',
        leaderboard: board,
      };
    },

    socketDisconnected(socket) {
      for (const [gameId, viewer] of socket.data.games ?? []) {
        if (viewer.kind !== 'player') continue;
        const rt = runtimes.get(gameId);
        const player = rt?.players.get(viewer.playerId);
        if (!player) continue;
        player.sockets = Math.max(0, player.sockets - 1);
        if (player.sockets === 0) broadcast(rt);
      }
    },

    async answer(user, gameId, optionId) {
      const rt = runtimes.get(gameId);
      if (!rt) throw errors.over();
      const player = [...rt.players.values()].find((p) => p.userId === user.id);
      if (!player) throw errors.notPlayer();
      const receivedAt = now();
      if (rt.phase !== 'question' || receivedAt > rt.endsAt) throw errors.closed();
      if (rt.answers.has(player.id)) throw errors.duplicate();

      const question = rt.questions[rt.index];
      if (!question.options.some((o) => o.id === optionId)) {
        throw fail(400, 'INVALID_OPTION', 'That is not an answer to the current question');
      }
      const correct = optionId === question.correctOptionId;
      const points = scoreAnswer({
        correct,
        points: question.points,
        durationMs: question.timeLimitSeconds * 1000,
        remainingMs: rt.endsAt - receivedAt,
      });

      // Reserved synchronously, so a second submit in the same tick is already a duplicate.
      rt.answers.set(player.id, { optionId, points });
      const write = prisma.playerAnswer.create({
        data: {
          gamePlayerId: player.id,
          questionId: question.id,
          answerOptionId: optionId,
          isCorrect: correct,
          pointsAwarded: points,
          responseTimeMs: receivedAt - rt.openedAt,
        },
      });
      rt.pending.add(write);
      try {
        await write;
      } catch (err) {
        // The unique constraint is the final guard against duplicates (for example two tabs).
        if (isUniqueViolation(err)) throw errors.duplicate();
        rt.answers.delete(player.id);
        throw err;
      } finally {
        rt.pending.delete(write);
      }

      broadcast(rt);
      const connected = [...rt.players.values()].filter((p) => p.sockets > 0);
      if (connected.length > 0 && connected.every((p) => rt.answers.has(p.id))) {
        enqueue(rt, () => closeQuestion(rt)).catch((err) => logger.error({ err, gameId }, 'Closing question failed'));
      }
    },

    /** Host moves the game on: start, reveal early, show standings, next question or podium. */
    async advance(user, gameId) {
      const rt = await runtimeForHost(user, gameId);
      return enqueue(rt, async () => {
        switch (rt.phase) {
          case 'lobby':
            if (rt.players.size === 0) throw fail(409, 'NO_PLAYERS', 'Wait for at least one player to join');
            return openQuestion(rt, 0);
          case 'question':
            return closeQuestion(rt);
          case 'reveal':
            rt.board = (await leaderboard.get(rt.id)).board;
            rt.phase = 'leaderboard';
            return broadcast(rt);
          case 'leaderboard':
            return rt.index === rt.questions.length - 1 ? finish(rt) : openQuestion(rt, rt.index + 1);
          case 'closing':
            return undefined;
          default:
            throw errors.over();
        }
      });
    },

    /** Host ends the game early. Answers stay recorded; no results are written. */
    async end(user, gameId) {
      const rt = await runtimeForHost(user, gameId);
      return enqueue(rt, async () => {
        if (rt.phase === 'podium' || rt.phase === 'cancelled') return;
        await prisma.game.update({ where: { id: rt.id }, data: { status: 'cancelled', endedAt: new Date() } });
        await leaderboard.invalidate(rt.id);
        rt.phase = 'cancelled';
        broadcast(rt);
        retireLater(rt);
      });
    },

    /** For tests and shutdown. */
    stopAll() {
      for (const rt of runtimes.values()) clearTimeout(rt.timer);
      runtimes.clear();
    },
  };
}
