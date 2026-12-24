import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { quizBody, startHarness } from '../support/harness.js';

let h;
let host;
let otherHost;
let player;

beforeAll(async () => {
  h = await startHarness();
  host = await h.signIn({ role: 'admin', name: 'Host' });
  otherHost = await h.signIn({ role: 'admin', name: 'Other host' });
  player = await h.signIn({ role: 'user', name: 'Player' });
});
afterAll(() => h.close());

const api = (account) => ({
  get: (path) => request(h.app).get(path).set(account.headers),
  post: (path, body) => request(h.app).post(path).set(account.headers).send(body),
  put: (path, body) => request(h.app).put(path).set(account.headers).send(body),
  del: (path) => request(h.app).delete(path).set(account.headers),
});

describe('access control', () => {
  it('requires sign-in', async () => {
    await request(h.app).get('/api/quizzes').expect(401);
  });

  it('is for the host (the admin) only', async () => {
    const res = await api(player).get('/api/quizzes').expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    await api(player).post('/api/quizzes', quizBody()).expect(403);
  });

  it('rejects state changes without the CSRF header', async () => {
    const res = await request(h.app).post('/api/quizzes').set('Cookie', host.cookie).send(quizBody()).expect(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('rejects a CSRF header that does not match the cookie', async () => {
    await request(h.app).post('/api/quizzes').set('Cookie', host.cookie).set('X-CSRF-Token', 'guess').send(quizBody()).expect(403);
  });
});

describe('authoring', () => {
  it('saves an incomplete draft and refuses to publish it, naming each problem', async () => {
    const draft = {
      title: 'Half done',
      questions: [{ text: '', timeLimitSeconds: 20, options: [{ text: 'a' }, { text: 'A' }, { text: '' }, { text: 'd' }], correctIndex: null }],
    };
    const created = await api(host).post('/api/quizzes', draft).expect(201);
    expect(created.body.data).toMatchObject({ title: 'Half done', status: 'draft', description: '' });

    const res = await api(host).post(`/api/quizzes/${created.body.data.id}/publish`).expect(422);
    expect(res.body.error.code).toBe('QUIZ_INCOMPLETE');
    expect(res.body.error.details.map((d) => d.path)).toEqual([
      'questions.0.text',
      'questions.0.options.1',
      'questions.0.options.2',
      'questions.0.correctIndex',
    ]);
  });

  it('creates, publishes, lists and reads a complete quiz with one correct answer', async () => {
    const created = await api(host).post('/api/quizzes', quizBody(3)).expect(201);
    const { id, questions } = created.body.data;
    expect(questions).toHaveLength(3);
    expect(questions[0].options).toHaveLength(4);
    expect(questions[0].correctIndex).toBe(1);

    const options = await h.prisma.answerOption.findMany({ where: { questionId: questions[0].id } });
    expect(options.filter((o) => o.isCorrect)).toHaveLength(1);

    expect((await api(host).post(`/api/quizzes/${id}/publish`).expect(200)).body.data.status).toBe('published');
    const list = await api(host).get('/api/quizzes').expect(200);
    expect(list.body.data.find((q) => q.id === id)).toMatchObject({ status: 'published', questionCount: 3, gameCount: 0 });
  });

  it.each([
    ['three options', (b) => ({ ...b, questions: [{ ...b.questions[0], options: b.questions[0].options.slice(0, 3) }] })],
    ['five options', (b) => ({ ...b, questions: [{ ...b.questions[0], options: [...b.questions[0].options, { text: 'e' }] }] })],
    ['a correct index out of range', (b) => ({ ...b, questions: [{ ...b.questions[0], correctIndex: 4 }] })],
    ['an unsupported duration', (b) => ({ ...b, questions: [{ ...b.questions[0], timeLimitSeconds: 7 }] })],
    ['0 points', (b) => ({ ...b, questions: [{ ...b.questions[0], points: 0 }] })],
    ['more than 100 points', (b) => ({ ...b, questions: [{ ...b.questions[0], points: 101 }] })],
    ['fractional points', (b) => ({ ...b, questions: [{ ...b.questions[0], points: 2.5 }] })],
    ['a missing title', (b) => ({ ...b, title: '   ' })],
  ])('rejects %s', async (_, mutate) => {
    const res = await api(host).post('/api/quizzes', mutate(quizBody(1))).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('stores the points the author sets per question, 10 when none is given', async () => {
    const body = quizBody(3);
    body.questions[0].points = 1;
    body.questions[1].points = 100;
    delete body.questions[2].points;
    const created = (await api(host).post('/api/quizzes', body).expect(201)).body.data;
    expect(created.questions.map((q) => q.points)).toEqual([1, 100, 10]);

    const edited = { ...body, questions: created.questions.map((q, i) => ({ ...body.questions[i], id: q.id, points: 25 + i })) };
    const updated = (await api(host).put(`/api/quizzes/${created.id}`, edited).expect(200)).body.data;
    expect(updated.questions.map((q) => q.points)).toEqual([25, 26, 27]);
    expect((await api(host).get(`/api/quizzes/${created.id}`).expect(200)).body.data.questions.map((q) => q.points)).toEqual([25, 26, 27]);
  });

  it('ignores fields a client must not set', async () => {
    const res = await api(host)
      .post('/api/quizzes', { ...quizBody(1), status: 'published', ownerId: otherHost.user.id })
      .expect(201);
    const quiz = await h.prisma.quiz.findUnique({ where: { id: res.body.data.id } });
    expect(quiz).toMatchObject({ status: 'draft', ownerId: host.user.id });
  });

  it('edits in place: keeps question ids, reorders, adds, removes and moves the correct answer', async () => {
    const { id, questions } = (await api(host).post('/api/quizzes', quizBody(3)).expect(201)).body.data;
    const [q1, q2] = questions;
    const body = {
      title: 'Renamed',
      description: 'New description',
      questions: [
        { id: q2.id, text: 'Second, now first', timeLimitSeconds: 30, options: q2.options.map((o) => ({ text: o.text })), correctIndex: 3 },
        { id: q1.id, text: q1.text, timeLimitSeconds: 10, options: q1.options.map((o) => ({ text: o.text })), correctIndex: 0 },
        { text: 'Brand new', timeLimitSeconds: 20, options: [{ text: 'w' }, { text: 'x' }, { text: 'y' }, { text: 'z' }], correctIndex: 2 },
      ],
    };
    const updated = (await api(host).put(`/api/quizzes/${id}`, body).expect(200)).body.data;
    expect(updated.title).toBe('Renamed');
    expect(updated.questions.map((q) => q.text)).toEqual(['Second, now first', q1.text, 'Brand new']);
    expect(updated.questions[0].id).toBe(q2.id);
    expect(updated.questions[1].id).toBe(q1.id);
    expect(updated.questions.map((q) => q.correctIndex)).toEqual([3, 0, 2]);
    expect(updated.questions[0].options[0].id).toBe(q2.options[0].id);
    expect(await h.prisma.question.count({ where: { quizId: id } })).toBe(3);
  });

  it('keeps a published quiz complete', async () => {
    const { id } = (await api(host).post('/api/quizzes', quizBody(1)).expect(201)).body.data;
    await api(host).post(`/api/quizzes/${id}/publish`).expect(200);
    const res = await api(host).put(`/api/quizzes/${id}`, { ...quizBody(1), questions: [] }).expect(422);
    expect(res.body.error.code).toBe('QUIZ_INCOMPLETE');
    expect((await api(host).post(`/api/quizzes/${id}/unpublish`).expect(200)).body.data.status).toBe('draft');
    await api(host).put(`/api/quizzes/${id}`, { ...quizBody(1), questions: [] }).expect(200);
  });
});

describe('ownership', () => {
  it("hides one host's quizzes from another", async () => {
    const { id } = (await api(host).post('/api/quizzes', quizBody(1)).expect(201)).body.data;
    for (const res of [
      await api(otherHost).get(`/api/quizzes/${id}`),
      await api(otherHost).put(`/api/quizzes/${id}`, quizBody(1)),
      await api(otherHost).post(`/api/quizzes/${id}/publish`),
      await api(otherHost).del(`/api/quizzes/${id}`),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('QUIZ_NOT_FOUND');
    }
    const list = await api(otherHost).get('/api/quizzes').expect(200);
    expect(list.body.data.some((q) => q.id === id)).toBe(false);
    expect(await h.prisma.quiz.findUnique({ where: { id } })).toMatchObject({ title: 'Integration quiz' });
  });
});

describe('deleting and games', () => {
  it('deletes a quiz that was never played', async () => {
    const { id } = (await api(host).post('/api/quizzes', quizBody(1)).expect(201)).body.data;
    expect((await api(host).del(`/api/quizzes/${id}`).expect(200)).body.data).toEqual({ archived: false });
    expect(await h.prisma.quiz.findUnique({ where: { id } })).toBeNull();
  });

  it('only hosts published quizzes, locks them while live, and archives instead of deleting history', async () => {
    const { id } = (await api(host).post('/api/quizzes', quizBody(1)).expect(201)).body.data;
    const draftGame = await api(host).post('/api/games', { quizId: id }).expect(409);
    expect(draftGame.body.error.code).toBe('QUIZ_NOT_PUBLISHED');

    await api(host).post(`/api/quizzes/${id}/publish`).expect(200);
    const game = (await api(host).post('/api/games', { quizId: id }).expect(201)).body.data;
    expect(game.code).toMatch(/^\d{6}$/);

    expect((await api(host).put(`/api/quizzes/${id}`, quizBody(1))).body.error.code).toBe('QUIZ_IN_PLAY');
    expect((await api(host).del(`/api/quizzes/${id}`)).body.error.code).toBe('QUIZ_IN_PLAY');
    expect((await api(otherHost).post('/api/games', { quizId: id })).status).toBe(404);

    await h.prisma.game.update({ where: { id: game.gameId }, data: { status: 'finished' } });
    expect((await api(host).del(`/api/quizzes/${id}`).expect(200)).body.data).toEqual({ archived: true });
    expect((await api(host).get('/api/quizzes')).body.data.some((q) => q.id === id)).toBe(false);
    expect(await h.prisma.game.findUnique({ where: { id: game.gameId } })).not.toBeNull();
  });
});
