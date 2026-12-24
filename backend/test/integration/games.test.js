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
  h = await startHarness();
  host = await h.signIn({ role: 'admin', name: 'Host' });
  ada = await h.signIn({ name: 'Ada' });
  bob = await h.signIn({ name: 'Bob' });
  // Two questions; the second uses the shortest limit so the timer test is quick.
  const body = quizBody(2);
  body.questions[1].timeLimitSeconds = 5;
  quizId = (await post(host, '/api/quizzes', body).expect(201)).body.data.id;
  await post(host, `/api/quizzes/${quizId}/publish`).expect(200);
}, 30_000);
afterAll(() => h.close());

describe('joining', () => {
  let code;
  beforeAll(async () => {
    ({ code } = (await post(host, '/api/games', { quizId }).expect(201)).body.data);
  });

  it('players cannot create games', async () => {
    await post(ada, '/api/games', { quizId }).expect(403);
  });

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

describe('a complete game', () => {
  it('runs from lobby to podium with server-side timing, scoring and persistence', async () => {
    const { gameId, code } = (await post(host, '/api/games', { quizId }).expect(201)).body.data;

    const hostSocket = h.socketFor(host);
    await connected(hostSocket);
    const watched = await emit(hostSocket, 'game:watch', { gameId });
    expect(watched).toMatchObject({ ok: true, role: 'host', state: { phase: 'lobby', code, players: [] } });

    // Strangers cannot watch or control the game.
    const stranger = await h.signIn({ name: 'Stranger' });
    const strangerSocket = h.socketFor(stranger);
    await connected(strangerSocket);
    expect((await emit(strangerSocket, 'game:watch', { gameId })).error.code).toBe('NOT_IN_GAME');
    expect((await emit(strangerSocket, 'host:advance', { gameId })).error.code).toBe('NOT_GAME_HOST');
    expect((await emit(hostSocket, 'host:advance', { gameId })).error.code).toBe('NO_PLAYERS');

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
    expect((await emit(sockets.Ada, 'host:advance', { gameId })).error.code).toBe('NOT_GAME_HOST');

    // Late joiners are refused once the game starts.
    const late = await h.signIn({ name: 'Late' });

    // Question 1: everyone gets the same question, without the answer.
    const q1Ada = nextState(sockets.Ada, (s) => s.phase === 'question');
    const q1Bob = nextState(sockets.Bob, (s) => s.phase === 'question');
    expect(await emit(hostSocket, 'host:advance', { gameId })).toEqual({ ok: true });
    const [adaQ1, bobQ1] = await Promise.all([q1Ada, q1Bob]);
    expect(adaQ1.question.id).toBe(bobQ1.question.id);
    expect(adaQ1.question).toMatchObject({ number: 1, total: 2, durationSeconds: 20 });
    expect(adaQ1.question.endsAt - adaQ1.serverTime).toBeGreaterThan(18_000);
    expect(JSON.stringify(adaQ1)).not.toMatch(/correct|isCorrect/i);
    expect((await post(late, '/api/games/join', { code, nickname: 'Late' })).body.error.code).toBe('GAME_ALREADY_STARTED');

    const [wrong, right] = adaQ1.question.options; // quizBody marks index 1 correct
    const otherQuestion = (await h.prisma.answerOption.findFirst({ where: { question: { quizId, position: 1 } } })).id;
    expect((await emit(sockets.Ada, 'game:answer', { gameId, optionId: otherQuestion })).error.code).toBe('INVALID_OPTION');
    expect((await emit(sockets.Ada, 'game:answer', { gameId, optionId: 'not-a-uuid' })).error.code).toBe('VALIDATION_ERROR');

    const counted = nextState(hostSocket, (s) => s.phase === 'question' && s.answeredCount === 1);
    expect(await emit(sockets.Ada, 'game:answer', { gameId, optionId: right.id })).toEqual({ ok: true });
    expect((await counted).answeredCount).toBe(1);
    // Duplicate answers are rejected, even with a different option.
    expect((await emit(sockets.Ada, 'game:answer', { gameId, optionId: wrong.id })).error.code).toBe('ALREADY_ANSWERED');

    // The last connected player's answer closes the question early and reveals it.
    const revealAda = nextState(sockets.Ada, (s) => s.phase === 'reveal');
    const revealBob = nextState(sockets.Bob, (s) => s.phase === 'reveal');
    await emit(sockets.Bob, 'game:answer', { gameId, optionId: wrong.id });
    const [adaReveal, bobReveal] = await Promise.all([revealAda, revealBob]);
    expect(adaReveal.correctOptionId).toBe(right.id);
    expect(adaReveal.answerCounts).toMatchObject({ [right.id]: 1, [wrong.id]: 1 });
    expect(adaReveal.myPoints).toBeGreaterThan(500);
    expect(adaReveal.myPoints).toBeLessThanOrEqual(1000);
    expect(adaReveal.myScore).toBe(adaReveal.myPoints);
    expect(bobReveal).toMatchObject({ myPoints: 0, myScore: 0, myAnswerId: wrong.id });
    expect((await emit(sockets.Ada, 'game:answer', { gameId, optionId: right.id })).error.code).toBe('QUESTION_CLOSED');

    // Answers and scores are in PostgreSQL.
    const answers = await h.prisma.playerAnswer.findMany({ where: { gamePlayer: { gameId } } });
    expect(answers).toHaveLength(2);
    const adaSeat = await h.prisma.gamePlayer.findFirst({ where: { gameId, userId: ada.user.id } });
    expect(adaSeat.score).toBe(adaReveal.myPoints);

    // The leaderboard endpoint is served from Redis after the reveal wrote it through.
    const board = await get(ada, `/api/games/${gameId}/leaderboard`).expect(200);
    expect(board.headers['x-cache']).toBe('HIT');
    expect(board.body.data[0]).toMatchObject({ nickname: 'Ada', rank: 1, score: adaReveal.myPoints });
    await h.redis.del(`leaderboard:${gameId}`);
    expect((await get(ada, `/api/games/${gameId}/leaderboard`)).headers['x-cache']).toBe('MISS');
    expect((await get(ada, `/api/games/${gameId}/leaderboard`)).headers['x-cache']).toBe('HIT');
    expect((await get(stranger, `/api/games/${gameId}/leaderboard`)).status).toBe(404);

    const standings = nextState(sockets.Bob, (s) => s.phase === 'leaderboard');
    await emit(hostSocket, 'host:advance', { gameId });
    expect((await standings).leaderboard.map((e) => e.nickname)).toEqual(['Ada', 'Bob']);

    // Question 2: nobody answers, and the server's timer closes it.
    const q2 = nextState(sockets.Ada, (s) => s.phase === 'question' && s.question.number === 2);
    await emit(hostSocket, 'host:advance', { gameId });
    expect((await q2).question.durationSeconds).toBe(5);
    const timedOut = await nextState(sockets.Ada, (s) => s.phase === 'reveal', 8000);
    expect(timedOut).toMatchObject({ myAnswerId: null, myPoints: 0 });

    // Reconnecting mid-game restores the current state.
    sockets.Bob.disconnect();
    const bobAgain = h.socketFor(bob);
    await connected(bobAgain);
    expect((await emit(bobAgain, 'game:watch', { gameId })).state).toMatchObject({ phase: 'reveal', me: { nickname: 'Bob' } });

    await emit(hostSocket, 'host:advance', { gameId });
    const podium = nextState(bobAgain, (s) => s.phase === 'podium');
    await emit(hostSocket, 'host:advance', { gameId });
    expect((await podium).leaderboard.map((e) => [e.nickname, e.rank])).toEqual([['Ada', 1], ['Bob', 2]]);

    // Final results are saved.
    const game = await h.prisma.game.findUnique({ where: { id: gameId }, include: { results: { orderBy: { rank: 'asc' } } } });
    expect(game.status).toBe('finished');
    expect(game.endedAt).not.toBeNull();
    expect(game.results.map((r) => [r.rank, r.correctCount])).toEqual([[1, 1], [2, 0]]);
    expect(game.results[0].finalScore).toBe(adaReveal.myPoints);
    expect((await emit(hostSocket, 'host:advance', { gameId })).error.code).toBe('GAME_OVER');

    const results = (await get(bob, `/api/games/${gameId}/results`).expect(200)).body.data;
    expect(results.results.map((r) => [r.nickname, r.isMe])).toEqual([['Ada', false], ['Bob', true]]);
    const history = (await get(ada, '/api/me/games').expect(200)).body.data.find((g) => g.gameId === gameId);
    expect(history).toMatchObject({ status: 'finished', rank: 1, correctCount: 1, quizTitle: 'Integration quiz' });

    const overview = (await get(host, '/api/host/overview').expect(200)).body.data;
    expect(overview.stats.gamesFinished).toBeGreaterThanOrEqual(1);
    expect(overview.recentGames.find((g) => g.id === gameId)).toMatchObject({ winners: ['Ada'], playerCount: 2 });
  }, 60_000);

  it('lets the host end a game early, telling every player', async () => {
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
