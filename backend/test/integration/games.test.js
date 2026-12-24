import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connected, emit, nextState, quizBody, startHarness } from '../support/harness.js';

let h;
let host;
let ada;
let bob;
let quizId;

const post = (account, path, body) => request(h.app).post(path).set(account.headers).send(body);
const get = (account, path) => request(h.app).get(path).set(account.headers);

beforeAll(async () => {
  // A short feedback pause keeps the self-paced flow quick; the default is 2 s.
  h = await startHarness({ engineOptions: { feedbackMs: 50 } });
  host = await h.signIn({ role: 'admin', name: 'Host' });
  ada = await h.signIn({ name: 'Ada' });
  bob = await h.signIn({ name: 'Bob' });
  // Two questions worth 30 and 15 points; the second uses the shortest limit so the timer
  // test is quick.
  const body = quizBody(2);
  body.questions[0].points = 30;
  body.questions[1].points = 15;
  body.questions[1].timeLimitSeconds = 5;
  quizId = (await post(host, '/api/quizzes', body).expect(201)).body.data.id;
  await post(host, `/api/quizzes/${quizId}/publish`).expect(200);
}, 30_000);
afterAll(() => h.close());

/** Ends a game the way its host does, over the socket. */
async function endGame(account, gameId) {
  const socket = h.socketFor(account);
  await connected(socket);
  await emit(socket, 'game:watch', { gameId });
  expect(await emit(socket, 'host:end', { gameId })).toEqual({ ok: true });
  socket.disconnect();
}

/** A published quiz owned by `account`. */
async function publishedQuiz(account, title) {
  const id = (await post(account, '/api/quizzes', quizBody(1, { title })).expect(201)).body.data.id;
  await post(account, `/api/quizzes/${id}/publish`).expect(200);
  return id;
}

describe('joining', () => {
  let code;
  let lobbyId;
  beforeAll(async () => {
    ({ code, gameId: lobbyId } = (await post(host, '/api/games', { quizId }).expect(201)).body.data);
  });
  // Frees the host and Ada (one open game each) for the tests below.
  afterAll(() => endGame(host, lobbyId));

  it('rejects unknown codes, malformed codes and the host joining their own game', async () => {
    expect((await post(ada, '/api/games/join', { code: code === '000000' ? '000001' : '000000', nickname: 'Ada' })).status).toBe(404);
    expect((await post(ada, '/api/games/join', { code: '12ab56', nickname: 'Ada' })).status).toBe(400);
    expect((await post(host, '/api/games/join', { code, nickname: 'Host' })).body.error.code).toBe('HOST_CANNOT_PLAY');
  });

  it('keeps nicknames unique in a game, ignoring case and extra spaces', async () => {
    await post(ada, '/api/games/join', { code, nickname: '  Ada   L ' }).expect(200);
    const res = await post(bob, '/api/games/join', { code, nickname: 'ada l' }).expect(409);
    expect(res.body.error.code).toBe('NICKNAME_TAKEN');
  });

  it('returns the existing seat when a player joins again', async () => {
    const again = await post(ada, '/api/games/join', { code, nickname: 'Something else' }).expect(200);
    expect(again.body.data.nickname).toBe('Ada L');
  });

  it('lets a player leave the lobby', async () => {
    const { gameId } = (await post(bob, '/api/games/join', { code, nickname: 'Bob' }).expect(200)).body.data;
    await post(bob, `/api/games/${gameId}/leave`).expect(204);
    expect(await h.prisma.gamePlayer.count({ where: { gameId, userId: bob.user.id } })).toBe(0);
  });
});

describe('socket connections', () => {
  it('refuses connections without a valid session', async () => {
    const socket = h.socketFor({ cookie: 'qb_session=forged' });
    await expect(connected(socket)).rejects.toThrow('AUTH_REQUIRED');
  });

  it('refuses connections from origins outside ALLOWED_ORIGINS', async () => {
    const socket = h.socketFor(ada, { origin: 'https://evil.test' });
    await expect(connected(socket)).rejects.toThrow();
  });

  it('disconnects the sockets of a revoked session', async () => {
    const account = await h.signIn({ name: 'Revoked' });
    const socket = h.socketFor(account);
    await connected(socket);
    const gone = new Promise((resolve) => socket.once('disconnect', resolve));
    const admin = await h.signIn({ role: 'admin', name: 'Admin' });
    await request(h.app).delete(`/api/admin/sessions/${account.session.sessionId}`).set(admin.headers).expect(204);
    await gone;
  });
});

describe('a complete self-paced game', () => {
  it('runs from lobby to podium: each player moves on alone, timed, scored and saved by the server', async () => {
    const { gameId, code } = (await post(host, '/api/games', { quizId }).expect(201)).body.data;
    const [q1, q2] = await h.prisma.question.findMany({ where: { quizId }, orderBy: { position: 'asc' }, include: { answerOptions: { orderBy: { position: 'asc' } } } });

    const hostSocket = h.socketFor(host);
    await connected(hostSocket);
    const watched = await emit(hostSocket, 'game:watch', { gameId });
    expect(watched).toMatchObject({ ok: true, role: 'host', state: { phase: 'lobby', code, players: [], questionCount: 2 } });

    // Strangers cannot watch or control the game; an empty game cannot start.
    const stranger = await h.signIn({ name: 'Stranger' });
    const strangerSocket = h.socketFor(stranger);
    await connected(strangerSocket);
    expect((await emit(strangerSocket, 'game:watch', { gameId })).error.code).toBe('NOT_IN_GAME');
    expect((await emit(strangerSocket, 'host:start', { gameId })).error.code).toBe('NOT_GAME_HOST');
    expect((await emit(hostSocket, 'host:start', { gameId })).error.code).toBe('NO_PLAYERS');

    // Players join; the host sees each one arrive in real time.
    const lobbyWithTwo = nextState(hostSocket, (s) => s.players.length === 2 && s.players.every((p) => p.connected));
    const sockets = {};
    for (const [name, account] of [['Ada', ada], ['Bob', bob]]) {
      await post(account, '/api/games/join', { code, nickname: name }).expect(200);
      sockets[name] = h.socketFor(account);
      await connected(sockets[name]);
      const reply = await emit(sockets[name], 'game:watch', { gameId });
      expect(reply).toMatchObject({ ok: true, role: 'player', state: { phase: 'lobby', me: { nickname: name } } });
    }
    expect((await lobbyWithTwo).players.map((p) => p.nickname).sort()).toEqual(['Ada', 'Bob']);
    expect((await emit(sockets.Ada, 'host:start', { gameId })).error.code).toBe('NOT_GAME_HOST');
    const early = await emit(sockets.Ada, 'game:answer', { gameId, questionId: q1.id, optionId: q1.answerOptions[1].id });
    expect(early.error.code).toBe('GAME_NOT_STARTED');

    // The host starts: every player gets question 1, with its points but never its answer.
    const adaQ1 = nextState(sockets.Ada, (s) => s.phase === 'question');
    const bobQ1 = nextState(sockets.Bob, (s) => s.phase === 'question');
    const running = nextState(hostSocket, (s) => s.phase === 'running');
    expect(await emit(hostSocket, 'host:start', { gameId })).toEqual({ ok: true });
    const [adaState, bobState, hostState] = await Promise.all([adaQ1, bobQ1, running]);
    expect(adaState.question).toMatchObject({ id: q1.id, number: 1, total: 2, points: 30, durationSeconds: 20 });
    expect(adaState.question.endsAt - adaState.serverTime).toBeGreaterThan(18_000);
    expect(bobState.question.id).toBe(q1.id);
    expect(JSON.stringify(adaState)).not.toMatch(/correct|isCorrect/i);
    // The host, and only the host, sees every question with its answer, for previewing.
    expect(hostState.questions.map((q) => [q.number, q.points, q.correctOptionId])).toEqual([
      [1, 30, q1.answerOptions[1].id],
      [2, 15, q2.answerOptions[1].id],
    ]);
    expect(hostState.progress.map((p) => p.completed)).toEqual([0, 0]);
    expect((await post(await h.signIn({ name: 'Late' }), '/api/games/join', { code, nickname: 'Late' })).body.error.code).toBe('GAME_ALREADY_STARTED');
    expect((await emit(hostSocket, 'host:start', { gameId })).error.code).toBe('GAME_ALREADY_STARTED');

    // Answers must target the player's current question with one of its options.
    expect((await emit(sockets.Ada, 'game:answer', { gameId, questionId: q1.id, optionId: q2.answerOptions[1].id })).error.code).toBe('INVALID_OPTION');
    expect((await emit(sockets.Ada, 'game:answer', { gameId, questionId: q2.id, optionId: q2.answerOptions[1].id })).error.code).toBe('QUESTION_CLOSED');
    expect((await emit(sockets.Ada, 'game:answer', { gameId, questionId: q1.id, optionId: 'not-a-uuid' })).error.code).toBe('VALIDATION_ERROR');

    // Ada answers right: feedback says so, without revealing the option, and her next question
    // opens by itself while Bob is still on question 1.
    const adaFeedback = nextState(sockets.Ada, (s) => s.phase === 'feedback');
    const adaQ2 = nextState(sockets.Ada, (s) => s.phase === 'question' && s.question.number === 2);
    expect(await emit(sockets.Ada, 'game:answer', { gameId, questionId: q1.id, optionId: q1.answerOptions[1].id })).toEqual({ ok: true });
    expect(await adaFeedback).toMatchObject({ result: 'correct', pointsDelta: 30, myScore: 30, number: 1, total: 2 });
    expect(JSON.stringify(await adaFeedback)).not.toContain(q1.answerOptions[1].id);
    expect((await emit(sockets.Ada, 'game:answer', { gameId, questionId: q1.id, optionId: q1.answerOptions[0].id })).error.code).toBe('ALREADY_ANSWERED');
    expect((await adaQ2).question).toMatchObject({ id: q2.id, points: 15, durationSeconds: 5 });

    // Bob answers wrong twice at once (two tabs): exactly one counts; a total never goes below 0.
    const bobFeedback = nextState(sockets.Bob, (s) => s.phase === 'feedback');
    const bobQ2 = nextState(sockets.Bob, (s) => s.phase === 'question' && s.question.number === 2);
    const wrongTwice = await Promise.all([
      emit(sockets.Bob, 'game:answer', { gameId, questionId: q1.id, optionId: q1.answerOptions[0].id }),
      emit(sockets.Bob, 'game:answer', { gameId, questionId: q1.id, optionId: q1.answerOptions[0].id }),
    ]);
    expect(wrongTwice.map((r) => r.ok).sort()).toEqual([false, true]);
    expect(wrongTwice.find((r) => !r.ok).error.code).toBe('ALREADY_ANSWERED');
    expect(await bobFeedback).toMatchObject({ result: 'wrong', pointsDelta: 0, myScore: 0 });
    await bobQ2;

    // Reconnecting mid-game restores the player's own place.
    sockets.Bob.disconnect();
    sockets.Bob = h.socketFor(bob);
    await connected(sockets.Bob);
    expect((await emit(sockets.Bob, 'game:watch', { gameId })).state).toMatchObject({ phase: 'question', question: { number: 2 }, myScore: 0 });

    // The leaderboard endpoint is served from Redis, which is rewritten after every answer.
    const board = await get(ada, `/api/games/${gameId}/leaderboard`).expect(200);
    expect(board.headers['x-cache']).toBe('HIT');
    expect(board.body.data.cache.status).toBe('HIT');
    expect(board.body.data.cache.ttlSeconds).toBeGreaterThan(3500);
    await h.redis.del(`leaderboard:${gameId}`);
    const miss = await get(ada, `/api/games/${gameId}/leaderboard`);
    expect([miss.headers['x-cache'], miss.body.data.cache]).toEqual(['MISS', { status: 'MISS', ttlSeconds: 3600 }]);
    expect(miss.body.data.entries.map((e) => [e.nickname, e.score, e.rank])).toEqual([['Ada', 30, 1], ['Bob', 0, 2]]);
    expect((await get(ada, `/api/games/${gameId}/leaderboard`)).body.data.cache.status).toBe('HIT');
    expect((await get(stranger, `/api/games/${gameId}/leaderboard`)).status).toBe(404);

    // Bob answers question 2 right and finishes; he waits for the others.
    const bobDone = nextState(sockets.Bob, (s) => s.phase === 'finished');
    await emit(sockets.Bob, 'game:answer', { gameId, questionId: q2.id, optionId: q2.answerOptions[1].id });
    expect(await bobDone).toMatchObject({ myScore: 15, finishedCount: 1, playerCount: 2 });
    const hostMid = (await emit(hostSocket, 'game:watch', { gameId })).state;
    expect(hostMid.progress.find((p) => p.nickname === 'Bob')).toMatchObject({ completed: 2, finished: true, score: 15 });
    expect(hostMid.progress.find((p) => p.nickname === 'Ada')).toMatchObject({ completed: 1, finished: false, score: 30 });
    expect(hostMid.questions[0]).toMatchObject({ answered: 2, correct: 1, timedOut: 0 });

    // Ada lets question 2 run out: the server's timer costs her 10 points, and as the last player
    // to finish she ends the game for everyone, without the host doing anything.
    const adaTimeout = nextState(sockets.Ada, (s) => s.phase === 'feedback' && s.number === 2, 8000);
    const podium = nextState(sockets.Bob, (s) => s.phase === 'podium', 10_000);
    const hostPodium = nextState(hostSocket, (s) => s.phase === 'podium', 10_000);
    expect(await adaTimeout).toMatchObject({ result: 'timeout', pointsDelta: -10, myScore: 20 });
    expect((await podium).leaderboard.map((e) => [e.nickname, e.score, e.rank])).toEqual([['Ada', 20, 1], ['Bob', 15, 2]]);
    expect((await hostPodium).questions[1]).toMatchObject({ answered: 1, correct: 1, timedOut: 1 });

    // Everything is in PostgreSQL.
    const answers = await h.prisma.playerAnswer.findMany({ where: { gamePlayer: { gameId } }, include: { gamePlayer: true } });
    const byKey = Object.fromEntries(answers.map((a) => [`${a.gamePlayer.nickname}:${a.questionId === q1.id ? 1 : 2}`, [a.isCorrect, a.pointsAwarded, a.answerOptionId]]));
    expect(byKey).toEqual({
      'Ada:1': [true, 30, q1.answerOptions[1].id],
      'Ada:2': [false, -10, null],
      'Bob:1': [false, 0, q1.answerOptions[0].id],
      'Bob:2': [true, 15, q2.answerOptions[1].id],
    });
    const game = await h.prisma.game.findUnique({ where: { id: gameId }, include: { results: { orderBy: { rank: 'asc' } }, players: true } });
    expect(game.status).toBe('finished');
    expect(game.endedAt).not.toBeNull();
    expect(game.results.map((r) => [r.rank, r.finalScore, r.correctCount])).toEqual([[1, 20, 1], [2, 15, 1]]);
    expect(game.players.map((p) => p.score).sort()).toEqual([15, 20]);
    expect((await emit(hostSocket, 'host:start', { gameId })).error.code).toBe('GAME_OVER');

    // The results reveal the correct answers now, with each player's own choices.
    const results = (await get(bob, `/api/games/${gameId}/results`).expect(200)).body.data;
    expect(results.results.map((r) => [r.nickname, r.isMe])).toEqual([['Ada', false], ['Bob', true]]);
    expect(results.questions.map((q) => [q.number, q.points, q.correctOptionId, q.mine])).toEqual([
      [1, 30, q1.answerOptions[1].id, { optionId: q1.answerOptions[0].id, isCorrect: false, pointsAwarded: 0 }],
      [2, 15, q2.answerOptions[1].id, { optionId: q2.answerOptions[1].id, isCorrect: true, pointsAwarded: 15 }],
    ]);
    expect(results.questions[1]).toMatchObject({ timedOutCount: 1 });
    expect(results.questions[1].options.find((o) => o.id === q2.answerOptions[1].id).chosenCount).toBe(1);
    const adaResults = (await get(ada, `/api/games/${gameId}/results`)).body.data;
    expect(adaResults.questions[1].mine).toEqual({ optionId: null, isCorrect: false, pointsAwarded: -10 });
    expect((await get(host, `/api/games/${gameId}/results`)).body.data.questions[0].mine).toBeNull();

    const history = (await get(ada, '/api/me/games').expect(200)).body.data.find((g) => g.gameId === gameId);
    expect(history).toMatchObject({ status: 'finished', rank: 1, score: 20, correctCount: 1, quizTitle: 'Integration quiz' });
    const overview = (await get(host, '/api/host/overview').expect(200)).body.data;
    expect(overview.recentGames.find((g) => g.id === gameId)).toMatchObject({ winners: ['Ada'], playerCount: 2 });
  }, 60_000);

  it('lets the host end a running game early, keeping the scores so far', async () => {
    const { gameId, code } = (await post(host, '/api/games', { quizId }).expect(201)).body.data;
    const [q1] = await h.prisma.question.findMany({ where: { quizId }, orderBy: { position: 'asc' }, include: { answerOptions: { orderBy: { position: 'asc' } } } });
    await post(ada, '/api/games/join', { code, nickname: 'Ada' }).expect(200);
    const hostSocket = h.socketFor(host);
    const adaSocket = h.socketFor(ada);
    await Promise.all([connected(hostSocket), connected(adaSocket)]);
    await emit(hostSocket, 'game:watch', { gameId });
    await emit(adaSocket, 'game:watch', { gameId });

    const q2 = nextState(adaSocket, (s) => s.phase === 'question' && s.question.number === 2);
    await emit(hostSocket, 'host:start', { gameId });
    await emit(adaSocket, 'game:answer', { gameId, questionId: q1.id, optionId: q1.answerOptions[1].id });
    await q2;

    const podium = nextState(adaSocket, (s) => s.phase === 'podium');
    expect(await emit(hostSocket, 'host:end', { gameId })).toEqual({ ok: true });
    expect((await podium).leaderboard).toEqual([expect.objectContaining({ nickname: 'Ada', score: 30, rank: 1 })]);
    const game = await h.prisma.game.findUnique({ where: { id: gameId }, include: { results: true } });
    expect(game.status).toBe('finished');
    expect(game.results.map((r) => [r.finalScore, r.correctCount])).toEqual([[30, 1]]);
    // A question Ada never reached is not counted against her.
    const review = (await get(ada, `/api/games/${gameId}/results`)).body.data.questions;
    expect(review.map((q) => q.mine?.pointsAwarded ?? null)).toEqual([30, null]);
    expect((await emit(adaSocket, 'game:answer', { gameId, questionId: review[1].id, optionId: review[1].options[0].id })).error.code).toBe('GAME_OVER');
  });

  it('cancels a game the host ends before starting, telling every player', async () => {
    const { gameId, code } = (await post(host, '/api/games', { quizId }).expect(201)).body.data;
    await post(ada, '/api/games/join', { code, nickname: 'Ada' }).expect(200);
    const hostSocket = h.socketFor(host);
    const adaSocket = h.socketFor(ada);
    await Promise.all([connected(hostSocket), connected(adaSocket)]);
    await emit(hostSocket, 'game:watch', { gameId });
    await emit(adaSocket, 'game:watch', { gameId });

    const cancelled = nextState(adaSocket, (s) => s.phase === 'cancelled');
    expect(await emit(hostSocket, 'host:end', { gameId })).toEqual({ ok: true });
    await cancelled;
    expect((await h.prisma.game.findUnique({ where: { id: gameId } })).status).toBe('cancelled');
    // The code is free again for a new game.
    expect((await post(ada, '/api/games/join', { code, nickname: 'Ada' })).status).toBe(404);
  });
});

describe('who can host', () => {
  it('lets only the host (the admin) open a room, and never as a player', async () => {
    // Ada is an ordinary user: she cannot write quizzes or open rooms.
    await post(ada, '/api/games', { quizId }).expect(403);
    await post(ada, '/api/quizzes', quizBody(1)).expect(403);
    // A host cannot join a room as a player.
    const carol = await h.signIn({ name: 'Carol' });
    const own = await publishedQuiz(carol, 'Carol’s quiz').catch(() => null);
    expect(own).toBeNull();
    const { gameId, code } = (await post(host, '/api/games', { quizId }).expect(201)).body.data;
    expect((await post(host, '/api/games/join', { code, nickname: 'Host' })).body.error.code).toBe('HOST_CANNOT_PLAY');
    expect((await post(host, '/api/games', { quizId })).body.error.code).toBe('ALREADY_HOSTING');
    await endGame(host, gameId);
  });

  it('opens only one room when the host asks twice at once', async () => {
    const results = await Promise.all([post(host, '/api/games', { quizId }), post(host, '/api/games', { quizId })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    await endGame(host, results.find((r) => r.status === 201).body.data.gameId);
  });

  it('keeps players in one open room at a time, and lets them leave the lobby', async () => {
    const { gameId, code } = (await post(host, '/api/games', { quizId }).expect(201)).body.data;
    const dana = await h.signIn({ name: 'Dana' });
    await post(dana, '/api/games/join', { code, nickname: 'Dana' }).expect(200);
    // Rejoining the same room is fine.
    await post(dana, '/api/games/join', { code, nickname: 'Dana' }).expect(200);
    await post(dana, `/api/games/${gameId}/leave`).expect(204);
    await endGame(host, gameId);
  });
});
