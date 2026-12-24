import { randomInt } from 'node:crypto';
import { AppError } from '../../lib/errors.js';
import { rankPlayers } from './leaderboard.service.js';

export const MAX_PLAYERS = 200;
/** What a wrong or missing answer costs; a total never goes below 0. */
export const WRONG_PENALTY = 10;
/** How long a player sees "Correct +10" / "Wrong -10" before their next question opens. */
export const FEEDBACK_MS = 2000;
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
  notStarted: () => fail(409, 'GAME_NOT_STARTED', 'The host has not started the game yet'),
  closed: () => fail(409, 'QUESTION_CLOSED', 'This question is no longer open'),
  duplicate: () => fail(409, 'ALREADY_ANSWERED', 'You already answered this question'),
  alreadyHosting: () =>
    fail(409, 'ALREADY_HOSTING', 'You are the host. End your open room before you open another; to play, sign out to give up the Hosting class.'),
  alreadyPlaying: () =>
    fail(409, 'ALREADY_PLAYING', 'You are a player in an open game. Leave it or wait for it to end before you host or join another.'),
  over: () => fail(409, 'GAME_OVER', 'This game has ended'),
};

/** 6 digits from the CSPRNG; leading zeros allowed. Uniqueness among live games is the DB's job. */
export function generateJoinCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/**
 * The change to a player's score for one question: the question's points when correct;
 * otherwise minus WRONG_PENALTY, but never taking the total below 0. Speed does not matter.
 */
export function scoreAnswer({ correct, points, currentScore }) {
  if (correct) return points;
  // `0 -` rather than unary minus, so a player at 0 loses 0 (not -0).
  return 0 - Math.min(WRONG_PENALTY, Math.max(0, currentScore));
}

const isUniqueViolation = (err) => err?.code === 'P2002';

/**
 * The authoritative game engine for self-paced games. After the host starts a game, each player
 * moves through the questions alone: every question has its own timer per player, a short
 * right/wrong feedback, then the next question opens automatically. The game finishes when every
 * player has done every question, or when the host ends it (keeping the scores so far).
 *
 * Game state lives in this process while a game runs; every outcome is written to PostgreSQL:
 * seats, each answer with the points it changed, running scores, final results. Clients only
 * send intents (join, answer, start, end); they never decide correctness, timing or scores, and
 * players never see which option is correct until the results.
 *
 * One backend instance owns all live games. Running several instances would need a shared
 * Socket.IO adapter and game ownership, which this project does not need.
 */
export function createGameEngine({ prisma, quizService, leaderboard, logger, now = Date.now, feedbackMs = FEEDBACK_MS }) {
  /** @type {Map<string, any>} */
  const runtimes = new Map();
  let io = null;

  // ------------------------------------------------------------------ state shaping

  /** A question as a player sees it. Rebuilt field by field: the correct option is never in it. */
  function playerQuestion(rt, player) {
    const q = rt.questions[player.index];
    return {
      id: q.id,
      text: q.text,
      options: q.options.map((option) => ({ id: option.id, text: option.text })),
      number: player.index + 1,
      total: rt.questions.length,
      points: q.points,
      endsAt: player.endsAt,
      durationSeconds: q.timeLimitSeconds,
    };
  }

  /** Every question with its answer and live counts. Only ever sent to the game's host. */
  function hostQuestions(rt) {
    return rt.questions.map((q, i) => {
      const stats = rt.stats.get(q.id);
      return {
        id: q.id,
        number: i + 1,
        text: q.text,
        points: q.points,
        durationSeconds: q.timeLimitSeconds,
        correctOptionId: q.correctOptionId,
        options: q.options.map((o) => ({ id: o.id, text: o.text, count: stats.counts[o.id] ?? 0 })),
        answered: stats.answered,
        correct: stats.correct,
        timedOut: stats.timedOut,
      };
    });
  }

  const finishedCount = (rt) => [...rt.players.values()].filter((p) => p.stage === 'done').length;

  function hostProgress(rt) {
    const board = new Map(rankPlayers([...rt.players.values()]).map((entry) => [entry.playerId, entry.rank]));
    return [...rt.players.values()].map((p) => ({
      id: p.id,
      nickname: p.nickname,
      connected: p.sockets > 0,
      score: p.score,
      rank: board.get(p.id),
      // How many questions this player has completed (answered or timed out).
      completed: p.stage === 'done' ? rt.questions.length : Math.max(0, p.index + (p.stage === 'feedback' ? 1 : 0)),
      finished: p.stage === 'done',
    }));
  }

  /** What one viewer may see right now. Players only ever get their own answers and points. */
  function stateFor(rt, viewer) {
    const me = viewer.kind === 'player' ? rt.players.get(viewer.playerId) : null;
    const base = {
      gameId: rt.id,
      code: rt.code,
      quizTitle: rt.quizTitle,
      questionCount: rt.questions.length,
      players: [...rt.players.values()].map((p) => ({ id: p.id, nickname: p.nickname, connected: p.sockets > 0 })),
      me: me ? { id: me.id, nickname: me.nickname } : null,
      myScore: me?.score ?? 0,
      serverTime: now(),
    };

    if (rt.phase === 'lobby') return { ...base, phase: 'lobby' };
    if (rt.phase === 'cancelled') return { ...base, phase: 'cancelled' };
    if (rt.phase === 'podium') {
      return { ...base, phase: 'podium', leaderboard: rt.board, ...(viewer.kind === 'host' ? { questions: hostQuestions(rt) } : {}) };
    }

    // Running (or finishing: answers are closed while results are written).
    if (viewer.kind === 'host') {
      return {
        ...base,
        phase: 'running',
        progress: hostProgress(rt),
        leaderboard: rankPlayers([...rt.players.values()]),
        questions: hostQuestions(rt),
        finishedCount: finishedCount(rt),
      };
    }
    if (!me) return { ...base, phase: 'cancelled' };
    switch (me.stage) {
      case 'question':
      case 'scoring':
        return { ...base, phase: 'question', question: playerQuestion(rt, me), submitted: me.stage === 'scoring' };
      case 'feedback':
        return {
          ...base,
          phase: 'feedback',
          // Right or wrong and the points, but never which option was correct.
          result: me.feedback.result,
          pointsDelta: me.feedback.delta,
          number: me.index + 1,
          total: rt.questions.length,
          nextAt: me.feedback.nextAt,
        };
      case 'done':
        return { ...base, phase: 'finished', finishedCount: finishedCount(rt), playerCount: rt.players.size };
      default:
        throw new Error(`Unknown player stage ${me.stage}`);
    }
  }

  function emitTo(rt, player) {
    if (!io || player.sockets === 0) return;
    io.to(rooms.player(rt.id, player.id)).emit('game:state', stateFor(rt, { kind: 'player', playerId: player.id }));
  }

  function emitHost(rt) {
    io?.to(rooms.host(rt.id)).emit('game:state', stateFor(rt, { kind: 'host' }));
  }

  function broadcast(rt) {
    emitHost(rt);
    for (const player of rt.players.values()) emitTo(rt, player);
  }

  // ------------------------------------------------------------------ runtime lifecycle

  function newPlayer(p) {
    return { id: p.id, userId: p.userId, nickname: p.nickname, score: p.score, sockets: 0, index: -1, stage: 'waiting', timer: null };
  }

  function buildRuntime(game, quiz, players) {
    const questions = quiz.questions.map((q) => ({
      id: q.id,
      text: q.text,
      timeLimitSeconds: q.timeLimitSeconds,
      points: q.points,
      options: q.answerOptions.map((o) => ({ id: o.id, text: o.text })),
      correctOptionId: q.answerOptions.find((o) => o.isCorrect)?.id,
    }));
    return {
      id: game.id,
      code: game.joinCode,
      hostId: game.hostId,
      quizTitle: quiz.title,
      questions,
      phase: 'lobby',
      players: new Map(players.map((p) => [p.id, newPlayer(p)])),
      stats: new Map(questions.map((q) => [q.id, { answered: 0, correct: 0, timedOut: 0, counts: {} }])),
      pending: new Set(),
      board: [],
      // Leaderboard cache refreshes run one after another, so an older ranking never overwrites
      // a newer one in Redis.
      boardRefresh: Promise.resolve(),
      // Start, end and finish run one at a time per game.
      queue: Promise.resolve(),
    };
  }

  function enqueue(rt, action) {
    const run = rt.queue.then(action);
    rt.queue = run.catch(() => {});
    return run;
  }

  /** Lobbies survive a restart (they have no timers); running games are only ever in memory. */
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

  function stopTimers(rt) {
    for (const player of rt.players.values()) clearTimeout(player.timer);
  }

  function retireLater(rt) {
    stopTimers(rt);
    setTimeout(() => {
      if (runtimes.get(rt.id) === rt) runtimes.delete(rt.id);
    }, RETAIN_ENDED_MS).unref();
  }

  function refreshBoard(rt) {
    rt.boardRefresh = rt.boardRefresh
      .then(() => leaderboard.refresh(rt.id))
      .catch((err) => logger.warn({ err, gameId: rt.id }, 'Leaderboard refresh failed'));
    return rt.boardRefresh;
  }

  // ------------------------------------------------------------------ per-player progress

  function openQuestion(rt, player, index) {
    const question = rt.questions[index];
    player.index = index;
    player.stage = 'question';
    player.openedAt = now();
    player.endsAt = player.openedAt + question.timeLimitSeconds * 1000;
    clearTimeout(player.timer);
    player.timer = setTimeout(() => {
      timeOut(rt, player, index).catch((err) => logger.error({ err, gameId: rt.id }, 'Timing out a question failed'));
    }, player.endsAt - now());
    player.timer.unref?.();
  }

  /**
   * Records one answered or timed-out question and the score change, in one transaction. The
   * caller has already moved the player out of 'question' synchronously, so a second submit,
   * or the timer firing at the same moment, cannot record the same question twice.
   */
  async function record(rt, player, { question, optionId, correct, responseTimeMs }) {
    const delta = scoreAnswer({ correct, points: question.points, currentScore: player.score });
    const write = prisma.$transaction([
      prisma.playerAnswer.create({
        data: {
          gamePlayerId: player.id,
          questionId: question.id,
          answerOptionId: optionId,
          isCorrect: correct,
          pointsAwarded: delta,
          responseTimeMs,
        },
      }),
      prisma.gamePlayer.update({ where: { id: player.id }, data: { score: { increment: delta } } }),
    ]);
    rt.pending.add(write);
    try {
      await write;
    } finally {
      rt.pending.delete(write);
    }

    player.score += delta;
    const stats = rt.stats.get(question.id);
    if (optionId) {
      stats.answered += 1;
      stats.counts[optionId] = (stats.counts[optionId] ?? 0) + 1;
      if (correct) stats.correct += 1;
    } else {
      stats.timedOut += 1;
    }
    refreshBoard(rt);

    // The host may have ended the game while this was being written; the score still counts.
    if (rt.phase !== 'running') return;
    player.stage = 'feedback';
    player.feedback = { result: optionId ? (correct ? 'correct' : 'wrong') : 'timeout', delta, nextAt: now() + feedbackMs };
    clearTimeout(player.timer);
    player.timer = setTimeout(() => moveOn(rt, player), feedbackMs);
    player.timer.unref?.();
    emitTo(rt, player);
    emitHost(rt);
  }

  async function timeOut(rt, player, index) {
    if (rt.phase !== 'running' || player.stage !== 'question' || player.index !== index) return;
    player.stage = 'scoring';
    const question = rt.questions[index];
    try {
      await record(rt, player, { question, optionId: null, correct: false, responseTimeMs: question.timeLimitSeconds * 1000 });
    } catch (err) {
      if (rt.phase !== 'running') return;
      if (isUniqueViolation(err)) {
        // Already recorded elsewhere: move on without counting it twice.
        player.stage = 'feedback';
        player.feedback = { result: 'timeout', delta: 0, nextAt: now() };
        moveOn(rt, player);
        return;
      }
      // The database could not record it (for example a brief outage). Try again shortly, so
      // the player is never stuck and the game can still finish on its own.
      logger.warn({ err, gameId: rt.id }, 'Recording a timed-out question failed; retrying');
      player.stage = 'question';
      player.timer = setTimeout(() => {
        timeOut(rt, player, index).catch((e) => logger.error({ err: e, gameId: rt.id }, 'Timing out a question failed'));
      }, 1000);
      player.timer.unref?.();
    }
  }

  function moveOn(rt, player) {
    if (rt.phase !== 'running' || player.stage !== 'feedback') return;
    if (player.index + 1 < rt.questions.length) {
      openQuestion(rt, player, player.index + 1);
      emitTo(rt, player);
      emitHost(rt);
      return;
    }
    player.stage = 'done';
    // Everyone waiting sees the finished count change.
    broadcast(rt);
    if ([...rt.players.values()].every((p) => p.stage === 'done')) {
      enqueue(rt, () => finish(rt)).catch((err) => logger.error({ err, gameId: rt.id }, 'Finishing the game failed'));
    }
  }

  /** Writes the final results. Used when everyone has finished and when the host ends early. */
  async function finish(rt) {
    if (rt.phase !== 'running') return;
    rt.phase = 'finishing';
    stopTimers(rt);
    await Promise.allSettled([...rt.pending]);
    await rt.boardRefresh;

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

  /**
   * Runs `action` in a transaction holding a per-user advisory lock, so two simultaneous
   * "host" or "join" requests from the same account cannot both pass the checks in openRole.
   */
  function asOnlyRole(userId, action) {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`;
      return action(tx);
    });
  }

  /**
   * What this user is busy with: hosting an open game ('host'), holding the Hosting class without
   * an open game ('slot'), or playing in an open game ('player').
   */
  async function openRole(tx, userId) {
    const open = { in: ['lobby', 'in_progress'] };
    const hosting = await tx.game.findFirst({ where: { hostId: userId, status: open }, select: { id: true } });
    if (hosting) return { kind: 'host', gameId: hosting.id };
    if (await tx.hostSlot.findUnique({ where: { userId }, select: { id: true } })) return { kind: 'slot', gameId: null };
    const seat = await tx.gamePlayer.findFirst({ where: { userId, game: { status: open } }, select: { gameId: true } });
    return seat ? { kind: 'player', gameId: seat.gameId } : null;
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

    /** Any signed-in user may host, one open game at a time, and never while playing in one. */
    async createGame(user, quizId) {
      const quiz = await quizService.getPlayable(user.id, quizId);
      for (let attempt = 0; attempt < JOIN_CODE_ATTEMPTS; attempt += 1) {
        try {
          const game = await asOnlyRole(user.id, async (tx) => {
            const busy = await openRole(tx, user.id);
            if (busy?.kind === 'host') throw errors.alreadyHosting();
            if (busy?.kind === 'player') throw errors.alreadyPlaying();
            return tx.game.create({ data: { quizId: quiz.id, hostId: user.id, joinCode: generateJoinCode() } });
          });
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

    /** Joining is only possible in the lobby; once the host starts, the code admits no one new. */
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
        created = await asOnlyRole(user.id, async (tx) => {
          const busy = await openRole(tx, user.id);
          // The host, with or without an open room, never plays.
          if (busy?.kind === 'host' || busy?.kind === 'slot') throw errors.alreadyHosting();
          if (busy?.kind === 'player') throw errors.alreadyPlaying();
          return tx.gamePlayer.create({ data: { gameId: game.id, userId: user.id, nickname } });
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        const raced = await prisma.gamePlayer.findUnique({ where: { gameId_userId: { gameId: game.id, userId: user.id } } });
        if (raced) return { gameId: game.id, playerId: raced.id, nickname: raced.nickname };
        throw fail(409, 'NICKNAME_TAKEN', 'Someone in this game already has that nickname');
      }
      // The host may have started while the seat was being written: the seat exists, but the
      // player is not part of the running game.
      if (rt.phase !== 'lobby') {
        await prisma.gamePlayer.delete({ where: { id: created.id } });
        throw fail(409, 'GAME_ALREADY_STARTED', 'This game has already started');
      }
      rt.players.set(created.id, newPlayer({ ...created, score: 0 }));
      broadcast(rt);
      return { gameId: game.id, playerId: created.id, nickname };
    },

    /** Leaving is only possible in the lobby; mid-game a player's remaining questions time out. */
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
            if (player.sockets === 1) emitHost(rt);
          }
        }
      }
      return { role: viewer.kind, state: stateFor(rt, viewer) };
    },

    async endedState(game, viewer) {
      const base = { gameId: game.id, code: game.joinCode, quizTitle: game.quiz.title, questionCount: 0, players: [], me: null, myScore: 0, serverTime: now() };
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
        if (player.sockets === 0) emitHost(rt);
      }
    },

    /**
     * A player's answer to their current question. `questionId` must name it, so an answer sent
     * just as that question timed out can never be counted for the next one.
     */
    async answer(user, gameId, questionId, optionId) {
      const rt = runtimes.get(gameId);
      if (!rt) throw errors.over();
      const player = [...rt.players.values()].find((p) => p.userId === user.id);
      if (!player) throw errors.notPlayer();
      if (rt.phase === 'lobby') throw errors.notStarted();
      if (rt.phase !== 'running') throw errors.over();

      const question = rt.questions[player.index];
      const receivedAt = now();
      if (!question || question.id !== questionId) {
        // The player has moved past it (or never reached it).
        const earlier = rt.questions.findIndex((q) => q.id === questionId);
        throw earlier !== -1 && earlier < player.index ? errors.duplicate() : errors.closed();
      }
      if (player.stage !== 'question') throw errors.duplicate();
      if (receivedAt > player.endsAt) throw errors.closed();
      if (!question.options.some((o) => o.id === optionId)) {
        throw fail(400, 'INVALID_OPTION', 'That is not an answer to the current question');
      }

      // Reserved synchronously, so a second submit, or the timer, is too late from here on.
      player.stage = 'scoring';
      clearTimeout(player.timer);
      try {
        await record(rt, player, {
          question,
          optionId,
          correct: optionId === question.correctOptionId,
          responseTimeMs: receivedAt - player.openedAt,
        });
      } catch (err) {
        // The unique constraint is the final guard against duplicates (for example two tabs).
        if (isUniqueViolation(err)) throw errors.duplicate();
        // Nothing was recorded: let the player try again while time remains.
        if (rt.phase === 'running' && player.stage === 'scoring' && player.index === rt.questions.indexOf(question)) {
          player.stage = 'question';
          player.timer = setTimeout(() => {
            timeOut(rt, player, player.index).catch((e) => logger.error({ err: e, gameId }, 'Timing out a question failed'));
          }, Math.max(0, player.endsAt - now()));
          player.timer.unref?.();
        }
        throw err;
      }
    },

    /** Host starts the game: every player's first question opens now. */
    async start(user, gameId) {
      const rt = await runtimeForHost(user, gameId);
      return enqueue(rt, async () => {
        if (rt.phase === 'podium' || rt.phase === 'cancelled' || rt.phase === 'finishing') throw errors.over();
        if (rt.phase !== 'lobby') throw fail(409, 'GAME_ALREADY_STARTED', 'This game has already started');
        if (rt.players.size === 0) throw fail(409, 'NO_PLAYERS', 'Wait for at least one player to join');
        await prisma.game.update({ where: { id: rt.id }, data: { status: 'in_progress', startedAt: new Date(now()) } });
        rt.phase = 'running';
        for (const player of rt.players.values()) openQuestion(rt, player, 0);
        await refreshBoard(rt);
        broadcast(rt);
        logger.info({ gameId, players: rt.players.size }, 'Game started');
      });
    },

    /**
     * Host ends the game. A running game finishes now with the scores so far (results are
     * written); a game still in the lobby is cancelled, since nothing was played.
     */
    async end(user, gameId) {
      const rt = await runtimeForHost(user, gameId);
      return enqueue(rt, async () => {
        if (rt.phase === 'running') return finish(rt);
        if (rt.phase !== 'lobby') return undefined;
        await prisma.game.update({ where: { id: rt.id }, data: { status: 'cancelled', endedAt: new Date() } });
        await leaderboard.invalidate(rt.id);
        rt.phase = 'cancelled';
        broadcast(rt);
        retireLater(rt);
        return undefined;
      });
    },

    /** For tests and shutdown. */
    stopAll() {
      for (const rt of runtimes.values()) stopTimers(rt);
      runtimes.clear();
    },
  };
}
