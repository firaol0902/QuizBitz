import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connected, quizBody, startHarness } from '../support/harness.js';

// Short enough to test the idle rule in real time.
const IDLE_MS = 1000;

let h;
const post = (account, path, body) => request(h.app).post(path).set(account.headers).send(body);
const get = (account, path) => request(h.app).get(path).set(account.headers);
const roleOf = async (account) => (await h.prisma.user.findUnique({ where: { id: account.user.id } })).role;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
  h = await startHarness({ hostOptions: { idleMs: IDLE_MS } });
  // These tests share the development database. The Hosting class is one row for the whole app,
  // so they cannot run while a real account holds it.
  const slot = await h.prisma.hostSlot.findUnique({ where: { id: 1 }, include: { user: true } });
  if (slot) {
    throw new Error(`The Hosting class is held by ${slot.user.email} in this database. Sign that account out, then run the tests again.`);
  }
});
// Frees the slot between tests (deleting the test users at the end would also do it).
afterEach(() => h.prisma.hostSlot.deleteMany({ where: { user: { email: { endsWith: `@${h.tag}.invalid` } } } }));
afterAll(() => h.close());

describe('the Hosting class', () => {
  it('is free at first; the first user to take it becomes the only admin', async () => {
    const ada = await h.signIn({ name: 'Ada' });
    const bob = await h.signIn({ name: 'Bob' });
    expect((await get(ada, '/api/host/status').expect(200)).body.data).toEqual({ taken: false, hostName: null, isMe: false });

    expect((await post(ada, '/api/host/claim').expect(200)).body.data).toEqual({ taken: true, hostName: 'Ada', isMe: true });
    expect(await roleOf(ada)).toBe('admin');
    // Takes effect on Ada's next request: she can now write quizzes and use the admin panel.
    await post(ada, '/api/quizzes', quizBody(1)).expect(201);
    await get(ada, '/api/admin/overview').expect(200);

    // Everyone else sees it in use and can only join games.
    expect((await get(bob, '/api/host/status')).body.data).toEqual({ taken: true, hostName: 'Ada', isMe: false });
    const refused = await post(bob, '/api/host/claim').expect(409);
    expect(refused.body.error.code).toBe('HOST_TAKEN');
    expect(await roleOf(bob)).toBe('user');
    await get(bob, '/api/quizzes').expect(403);
    await get(bob, '/api/admin/overview').expect(403);

    // Taking it again is harmless for the holder.
    await post(ada, '/api/host/claim').expect(200);
  });

  it('admits exactly one host when two users press at the same moment', async () => {
    const [a, b] = [await h.signIn({ name: 'A' }), await h.signIn({ name: 'B' })];
    const results = await Promise.all([post(a, '/api/host/claim'), post(b, '/api/host/claim')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect([await roleOf(a), await roleOf(b)].sort()).toEqual(['admin', 'user']);
    expect(await h.prisma.hostSlot.count()).toBe(1);
  });

  it('needs sign-in and the CSRF header', async () => {
    await request(h.app).get('/api/host/status').expect(401);
    const ada = await h.signIn({ name: 'Ada' });
    await request(h.app).post('/api/host/claim').set('Cookie', ada.cookie).expect(403);
  });

  it('cannot be taken by someone playing in an open game, and its holder cannot join as a player', async () => {
    const host = await h.signIn({ name: 'Host' });
    const player = await h.signIn({ name: 'Player' });
    await post(host, '/api/host/claim').expect(200);
    const quizId = (await post(host, '/api/quizzes', quizBody(1)).expect(201)).body.data.id;
    await post(host, `/api/quizzes/${quizId}/publish`).expect(200);
    const { code } = (await post(host, '/api/games', { quizId }).expect(201)).body.data;

    await post(player, '/api/games/join', { code, nickname: 'Player' }).expect(200);
    expect((await post(host, '/api/games/join', { code, nickname: 'Host' })).body.error.code).toBe('HOST_CANNOT_PLAY');

    // A player in an open room cannot take the Hosting class...
    expect((await post(player, '/api/host/claim')).body.error.code).toBe('HOST_TAKEN');
    // ...and once the host signs out, the room closes and the player is free to take it.
    await post(host, '/auth/logout').expect(204);
    await post(player, '/api/host/claim').expect(200);
  });

  it('is freed when its holder signs out: role back to user, open room closed, free for the next person', async () => {
    const ada = await h.signIn({ name: 'Ada' });
    const bob = await h.signIn({ name: 'Bob' });
    await post(ada, '/api/host/claim').expect(200);
    const quizId = (await post(ada, '/api/quizzes', quizBody(1)).expect(201)).body.data.id;
    await post(ada, `/api/quizzes/${quizId}/publish`).expect(200);
    const { gameId } = (await post(ada, '/api/games', { quizId }).expect(201)).body.data;

    await post(ada, '/auth/logout').expect(204);
    expect(await roleOf(ada)).toBe('user');
    expect(await h.prisma.hostSlot.count({ where: { userId: ada.user.id } })).toBe(0);
    expect((await h.prisma.game.findUnique({ where: { id: gameId } })).status).toBe('cancelled');
    // Her quizzes stay hers for the next time she hosts.
    expect(await h.prisma.quiz.count({ where: { ownerId: ada.user.id } })).toBe(1);

    expect((await get(bob, '/api/host/status')).body.data.taken).toBe(false);
    await post(bob, '/api/host/claim').expect(200);
  });

  it('is freed after the host has been idle, signing the host out', async () => {
    const ada = await h.signIn({ name: 'Ada' });
    await post(ada, '/api/host/claim').expect(200);
    await sleep(IDLE_MS + 100);
    await h.services.hostService.sweep();

    expect(await h.prisma.hostSlot.count({ where: { userId: ada.user.id } })).toBe(0);
    expect(await roleOf(ada)).toBe('user');
    // The idle host's sign-in has ended.
    await get(ada, '/auth/me').expect(401);
  });

  it('is not freed while the host keeps a live connection open', async () => {
    const ada = await h.signIn({ name: 'Ada' });
    await post(ada, '/api/host/claim').expect(200);
    const socket = h.socketFor(ada);
    await connected(socket);
    await sleep(IDLE_MS + 100);
    await h.services.hostService.sweep();
    expect(await roleOf(ada)).toBe('admin');

    // Once the connection is gone and the idle time passes, it is freed.
    socket.disconnect();
    await sleep(IDLE_MS + 100);
    await h.services.hostService.sweep();
    expect(await roleOf(ada)).toBe('user');
  });

  it('is freed by an idle check even when nobody runs the sweep: the next status request does it', async () => {
    const ada = await h.signIn({ name: 'Ada' });
    const bob = await h.signIn({ name: 'Bob' });
    await post(ada, '/api/host/claim').expect(200);
    await sleep(IDLE_MS + 100);
    expect((await get(bob, '/api/host/status')).body.data.taken).toBe(false);
  });
});
