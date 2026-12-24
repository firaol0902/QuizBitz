import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from '../support/harness.js';

let h;
let admin;
let user;

beforeAll(async () => {
  h = await startHarness();
  admin = await h.signIn({ role: 'admin', name: 'Admin Person' });
  user = await h.signIn({ name: 'Searchable Zed' });
});
afterAll(() => h.close());

const as = (account) => ({
  get: (path) => request(h.app).get(path).set(account.headers),
  patch: (path, body) => request(h.app).patch(path).set(account.headers).send(body),
  del: (path) => request(h.app).delete(path).set(account.headers),
});

it('is admin-only for every route', async () => {
  for (const path of ['/api/admin/overview', '/api/admin/users', '/api/admin/sessions', '/api/admin/cache']) {
    expect((await as(user).get(path)).status).toBe(403);
    expect((await request(h.app).get(path)).status).toBe(401);
  }
  expect((await as(user).patch(`/api/admin/users/${user.user.id}/role`, { role: 'admin' })).status).toBe(403);
  expect((await h.prisma.user.findUnique({ where: { id: user.user.id } })).role).toBe('user');
});

describe('users', () => {
  it('searches by name or email and filters by role', async () => {
    const byName = (await as(admin).get('/api/admin/users?search=searchable zed').expect(200)).body.data;
    expect(byName.items.map((u) => u.id)).toEqual([user.user.id]);
    expect(byName.items[0]).toMatchObject({ role: 'user', activeSessions: 1 });
    expect(byName.items[0]).not.toHaveProperty('googleSub');

    const byEmail = (await as(admin).get(`/api/admin/users?search=${encodeURIComponent(user.user.email.toUpperCase())}`)).body.data;
    expect(byEmail.total).toBe(1);

    const admins = (await as(admin).get('/api/admin/users?role=admin&limit=100')).body.data;
    expect(admins.items.every((u) => u.role === 'admin')).toBe(true);
    expect((await as(admin).get('/api/admin/users?role=owner')).status).toBe(400);
  });

  it('changes roles, but never the acting admin\'s own', async () => {
    await as(admin).patch(`/api/admin/users/${user.user.id}/role`, { role: 'admin' }).expect(200);
    expect((await h.prisma.user.findUnique({ where: { id: user.user.id } })).role).toBe('admin');
    // Takes effect on the next request: roles are read from the database every time.
    await as(user).get('/api/admin/overview').expect(200);
    await as(admin).patch(`/api/admin/users/${user.user.id}/role`, { role: 'user' }).expect(200);
    await as(user).get('/api/admin/overview').expect(403);

    const self = await as(admin).patch(`/api/admin/users/${admin.user.id}/role`, { role: 'user' }).expect(403);
    expect(self.body.error.code).toBe('CANNOT_CHANGE_OWN_ROLE');
  });

  it('needs the CSRF header to change roles', async () => {
    await request(h.app).patch(`/api/admin/users/${user.user.id}/role`).set('Cookie', admin.cookie).send({ role: 'admin' }).expect(403);
  });
});

describe('sessions', () => {
  it('lists real sessions, marks the current one, and revokes others', async () => {
    const target = await h.signIn({ name: 'Target' });
    const sessions = (await as(admin).get(`/api/admin/sessions`).expect(200)).body.data;
    const mine = sessions.find((s) => s.id === admin.session.sessionId);
    expect(mine).toMatchObject({ isCurrent: true, device: 'Chrome on Windows', userName: 'Admin Person' });
    expect(sessions.find((s) => s.id === target.session.sessionId)).toMatchObject({ isCurrent: false });

    const filtered = (await as(admin).get(`/api/admin/sessions?userId=${target.user.id}`)).body.data;
    expect(filtered.map((s) => s.id)).toEqual([target.session.sessionId]);

    await as(admin).del(`/api/admin/sessions/${target.session.sessionId}`).expect(204);
    await request(h.app).get('/auth/me').set('Cookie', target.cookie).expect(401);
    expect((await as(admin).del(`/api/admin/sessions/${target.session.sessionId}`)).status).toBe(404);
    expect((await as(admin).get(`/api/admin/sessions?userId=${target.user.id}`)).body.data).toEqual([]);
  });

  it('refuses to revoke the current session', async () => {
    const res = await as(admin).del(`/api/admin/sessions/${admin.session.sessionId}`).expect(400);
    expect(res.body.error.code).toBe('USE_LOGOUT');
  });
});

describe('cache statistics', () => {
  it('reports real Redis counters and leaderboard keys', async () => {
    const before = (await as(admin).get('/api/admin/cache').expect(200)).body.data;
    expect(before).toMatchObject({ available: true, ttlSeconds: 3600 });

    const game = await h.prisma.game.create({
      data: {
        joinCode: '9' + String(Date.now()).slice(-5),
        host: { connect: { id: admin.user.id } },
        quiz: { create: { title: 'Cache quiz', owner: { connect: { id: admin.user.id } } } },
      },
    });
    await h.services.leaderboard.get(game.id); // miss, then stored
    await h.services.leaderboard.get(game.id); // hit

    const after = (await as(admin).get('/api/admin/cache')).body.data;
    expect(after.misses).toBe(before.misses + 1);
    expect(after.hits).toBe(before.hits + 1);
    const entry = after.entries.find((e) => e.key === `leaderboard:${game.id}`);
    expect(entry.ttlSeconds).toBeGreaterThan(3500);

    const overview = (await as(admin).get('/api/admin/overview')).body.data;
    expect(overview.users).toBeGreaterThanOrEqual(2);
    expect(overview.cacheHitRate).toBeGreaterThan(0);
    await h.redis.del(`leaderboard:${game.id}`);
  });
});
