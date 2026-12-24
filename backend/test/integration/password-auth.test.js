import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from '../support/harness.js';

let h;
const CSRF = 'csrf-for-tests';
beforeAll(async () => {
  h = await startHarness({ configOverrides: { adminEmails: [] } });
});
afterAll(() => h.close());

const post = (path, body, cookie = '') =>
  request(h.app).post(path).set('Cookie', `csrf_token=${CSRF}; ${cookie}`).set('X-CSRF-Token', CSRF).send(body);
const freshEmail = () => `user-${randomUUID().slice(0, 8)}@${h.tag}.example.com`;
const cookieValue = (res, name) =>
  (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

async function register(overrides = {}) {
  const body = { displayName: 'Ada Lovelace', email: freshEmail(), password: 'correct horse battery', ...overrides };
  const res = await post('/auth/register', body);
  const user = await h.prisma.user.findFirst({ where: { email: body.email.toLowerCase() } });
  if (user) h.trackUser(user.id);
  return { res, body, user };
}

it('advertises password sign-in', async () => {
  expect((await request(h.app).get('/auth/providers')).body.data).toEqual({ google: false, password: true });
});

describe('registration', () => {
  it('creates a user with a hashed password and signs them in', async () => {
    const { res, body, user } = await register({ email: `Mixed.Case-${randomUUID().slice(0, 6)}@${h.tag}.example.com` });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ id: user.id, email: body.email.toLowerCase(), displayName: 'Ada Lovelace', avatarUrl: null, role: 'user' });
    expect(res.text).not.toContain('passwordHash');
    expect(user.passwordHash).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(user.passwordHash).not.toContain(body.password);

    const access = cookieValue(res, 'qb_session');
    expect(access).toBeTruthy();
    const me = await request(h.app).get('/auth/me').set('Cookie', `qb_session=${access}`).expect(200);
    expect(me.body.data.id).toBe(user.id);
  });

  it('never lets a registration choose its role', async () => {
    const { res, user } = await register({ role: 'admin' });
    expect(res.status).toBe(201);
    expect(user.role).toBe('user');
  });

  it('does not promote unverified emails listed in ADMIN_EMAILS', async () => {
    const listed = freshEmail();
    const strict = await startHarness({ configOverrides: { adminEmails: [listed] } });
    try {
      const res = await request(strict.app)
        .post('/auth/register')
        .set('Cookie', `csrf_token=${CSRF}`)
        .set('X-CSRF-Token', CSRF)
        .send({ displayName: 'Mallory', email: listed, password: 'correct horse battery' })
        .expect(201);
      expect(res.body.data.role).toBe('user');
      strict.trackUser(res.body.data.id);
    } finally {
      await strict.close();
    }
  });

  it('rejects a second account for the same email, ignoring case', async () => {
    const { body } = await register();
    const again = await post('/auth/register', { ...body, email: body.email.toUpperCase() }).expect(409);
    expect(again.body.error.code).toBe('EMAIL_TAKEN');
  });

  it.each([
    ['a short password', { password: 'short' }],
    ['a bad email', { email: 'not-an-email' }],
    ['a missing name', { displayName: '  ' }],
  ])('rejects %s', async (_, overrides) => {
    const { res } = await register(overrides);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('requires the CSRF header', async () => {
    await request(h.app).post('/auth/register').send({ displayName: 'A', email: freshEmail(), password: 'correct horse battery' }).expect(403);
  });
});

describe('password sign-in', () => {
  it('signs in with the right password and starts a fresh session', async () => {
    const { body, user } = await register();
    const res = await post('/auth/password-login', { email: body.email.toUpperCase(), password: body.password }).expect(200);
    expect(res.body.data.id).toBe(user.id);
    expect(cookieValue(res, 'qb_session')).toBeTruthy();
    expect(cookieValue(res, 'csrf_token')).not.toBe(CSRF);
    expect(await h.prisma.session.count({ where: { userId: user.id } })).toBe(2);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const { body } = await register();
    const wrong = await post('/auth/password-login', { email: body.email, password: 'wrong password!' }).expect(401);
    const unknown = await post('/auth/password-login', { email: freshEmail(), password: 'wrong password!' }).expect(401);
    expect(wrong.body.error).toMatchObject({ code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect' });
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
    expect(cookieValue(wrong, 'qb_session')).toBeUndefined();
  });

  it('cannot sign in to a Google account with a password', async () => {
    const google = await h.signIn({ name: 'Google user' });
    await post('/auth/password-login', { email: google.user.email, password: 'anything at all' }).expect(401);
  });

  it('locks an account for 15 minutes after five failures, even for the right password', async () => {
    const { body } = await register();
    for (let i = 0; i < 5; i += 1) await post('/auth/password-login', { email: body.email, password: `wrong-${i}-password` }).expect(401);
    const blocked = await post('/auth/password-login', { email: body.email, password: body.password }).expect(429);
    expect(blocked.body.error.code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('works with refresh rotation and logout like any session', async () => {
    const { body } = await register();
    const login = await post('/auth/password-login', { email: body.email, password: body.password }).expect(200);
    const cookie = `qb_session=${cookieValue(login, 'qb_session')}; qb_refresh=${cookieValue(login, 'qb_refresh')}`;
    await post('/auth/refresh', undefined, cookie).expect(204);
    await post('/auth/refresh', undefined, cookie).expect(401); // the old token was rotated: reuse
  });
});

it('promotes an account to admin from the server-side command', async () => {
  const { body, user } = await register();
  expect(await h.services.passwordService.promoteToAdmin(body.email.toUpperCase())).toBe(1);
  expect((await h.prisma.user.findUnique({ where: { id: user.id } })).role).toBe('admin');
  expect(await h.services.passwordService.promoteToAdmin(freshEmail())).toBe(0);
});
