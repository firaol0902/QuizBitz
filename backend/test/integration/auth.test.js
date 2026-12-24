import { createHash, randomUUID } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleClient, GOOGLE } from '../../src/modules/auth/google.js';
import { startHarness } from '../support/harness.js';

const CLIENT_ID = 'test-client.apps.googleusercontent.com';

// A stand-in for Google: our own key pair signs ID tokens, and a fake token endpoint returns
// them. The real client code verifies signature, issuer, audience, expiry and nonce.
const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256', use: 'sig' }] });

let identity;
let tokenOverrides;
let lastTokenRequest;

async function fakeFetch(url, init) {
  expect(url).toBe(GOOGLE.tokenEndpoint);
  lastTokenRequest = Object.fromEntries(new URLSearchParams(init.body.toString()));
  if (tokenOverrides.fail) return Response.json({ error: 'invalid_grant' }, { status: 400 });
  const jwt = new SignJWT({ email: identity.email, email_verified: tokenOverrides.emailVerified ?? true, name: identity.name, nonce: tokenOverrides.nonce ?? pendingNonce })
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setSubject(identity.sub)
    .setIssuer(tokenOverrides.issuer ?? 'https://accounts.google.com')
    .setAudience(tokenOverrides.audience ?? CLIENT_ID)
    .setIssuedAt(tokenOverrides.issuedAt ?? Math.floor(Date.now() / 1000))
    .setExpirationTime(tokenOverrides.expiresAt ?? '5m');
  return Response.json({ id_token: await jwt.sign(privateKey), access_token: 'google-access-token' });
}

let pendingNonce;
let h;

beforeAll(async () => {
  const google = createGoogleClient({
    clientId: CLIENT_ID,
    clientSecret: 'test-secret',
    redirectUri: 'http://localhost:4000/auth/callback',
    fetchImpl: fakeFetch,
    jwks,
  });
  h = await startHarness({ google });
});
afterAll(() => h.close());

beforeEach(() => {
  identity = { sub: `${h.tag}-${randomUUID()}`, email: `ada-${randomUUID().slice(0, 6)}@example.com`, name: 'Ada Lovelace' };
  tokenOverrides = {};
  lastTokenRequest = undefined;
});

const cookieValue = (res, name) =>
  (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
const cookieLine = (res, name) => (res.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${name}=`));

/** Runs /auth/login and returns what the callback needs. */
async function startLogin(returnTo) {
  const res = await request(h.app).get('/auth/login').query(returnTo ? { returnTo } : {}).expect(303);
  const location = new URL(res.headers.location);
  pendingNonce = location.searchParams.get('nonce');
  return { location, state: location.searchParams.get('state'), oauthCookie: cookieValue(res, 'qb_oauth') };
}

async function completeLogin(returnTo) {
  const { state, oauthCookie, location } = await startLogin(returnTo);
  const res = await request(h.app)
    .get('/auth/callback')
    .query({ code: 'auth-code', state })
    .set('Cookie', `qb_oauth=${oauthCookie}`)
    .expect(303);
  const access = cookieValue(res, 'qb_session');
  const refresh = cookieValue(res, 'qb_refresh');
  const csrf = cookieValue(res, 'csrf_token');
  const user = await h.prisma.user.findUnique({ where: { googleSub: identity.sub } });
  if (user) h.trackUser(user.id);
  return { res, location, access, refresh, csrf, user, cookie: `qb_session=${access}; qb_refresh=${refresh}; csrf_token=${csrf}` };
}

describe('Google sign-in', () => {
  it('reports Google as available', async () => {
    const res = await request(h.app).get('/auth/providers').expect(200);
    expect(res.body).toEqual({ data: { google: true } });
  });

  it('starts the code flow with state, nonce and an S256 PKCE challenge', async () => {
    const { location, oauthCookie } = await startLogin();
    expect(location.origin + location.pathname).toBe(GOOGLE.authorizationEndpoint);
    expect(location.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(location.searchParams.get('response_type')).toBe('code');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('state')).toHaveLength(43);
    expect(location.searchParams.get('nonce')).toHaveLength(43);
    expect(oauthCookie).toBeTruthy();
    // The client secret and verifier never travel through the browser.
    expect(location.toString()).not.toContain('test-secret');
  });

  it('creates a user with the default role and a secure session on the first sign-in', async () => {
    const { res, location, access, refresh, csrf, user } = await completeLogin('/join?code=123456');
    const challenge = location.searchParams.get('code_challenge');

    expect(res.headers.location).toBe(`${h.config.frontendUrl}/join?code=123456`);
    expect(user).toMatchObject({ email: identity.email, displayName: 'Ada Lovelace', role: 'user' });
    expect(access && refresh && csrf).toBeTruthy();
    expect(cookieLine(res, 'qb_session')).toMatch(/HttpOnly/i);
    expect(cookieLine(res, 'qb_session')).toMatch(/SameSite=Lax/i);
    expect(cookieLine(res, 'qb_refresh')).toMatch(/Path=\/auth.*HttpOnly.*SameSite=Strict/i);
    expect(cookieLine(res, 'csrf_token')).not.toMatch(/HttpOnly/i);
    // PKCE: the verifier sent to the token endpoint matches the challenge from the login URL.
    expect(createHash('sha256').update(lastTokenRequest.code_verifier).digest('base64url')).toBe(challenge);
    expect(lastTokenRequest.client_secret).toBe('test-secret');

    // Only hashes are stored.
    const session = await h.prisma.session.findFirst({ where: { userId: user.id } });
    expect(session.tokenHash).not.toBe(access);
    expect(session.tokenHash).toHaveLength(64);
  });

  it('signs an existing user into the same account and updates the profile', async () => {
    const first = await completeLogin();
    identity.name = 'Ada King';
    const second = await completeLogin();
    expect(second.user.id).toBe(first.user.id);
    expect(second.user.displayName).toBe('Ada King');
    expect(await h.prisma.user.count({ where: { googleSub: identity.sub } })).toBe(1);
  });

  describe('accounts created before Google-only sign-in', () => {
    const legacyUser = async (overrides = {}) => {
      const user = await h.prisma.user.create({
        data: { email: identity.email, displayName: 'Legacy Ada', role: 'user', ...overrides },
      });
      h.trackUser(user.id);
      return user;
    };

    it('links the one unlinked account with the same verified email, keeping its data', async () => {
      const legacy = await legacyUser({ role: 'admin' });
      const quiz = await h.prisma.quiz.create({ data: { ownerId: legacy.id, title: 'Kept quiz' } });
      identity.email = identity.email.toUpperCase();
      const { user } = await completeLogin();
      expect(user.id).toBe(legacy.id);
      expect(user.googleSub).toBe(identity.sub);
      expect(user.role).toBe('admin');
      expect(await h.prisma.quiz.findUnique({ where: { id: quiz.id } })).toMatchObject({ ownerId: legacy.id });
    });

    it('never links when Google has not verified the email', async () => {
      const legacy = await legacyUser();
      tokenOverrides.emailVerified = false;
      const { res } = await startLogin().then(async ({ state, oauthCookie }) => ({
        res: await request(h.app).get('/auth/callback').query({ code: 'c', state }).set('Cookie', `qb_oauth=${oauthCookie}`).expect(303),
      }));
      expect(res.headers.location).toBe(`${h.config.frontendUrl}/login?error=email_not_verified`);
      expect((await h.prisma.user.findUnique({ where: { id: legacy.id } })).googleSub).toBeNull();
    });

    it('never takes over an account already linked to another Google identity', async () => {
      const other = await legacyUser({ googleSub: `${h.tag}-other-${randomUUID()}` });
      const { user } = await completeLogin();
      expect(user.id).not.toBe(other.id);
      expect((await h.prisma.user.findUnique({ where: { id: other.id } })).googleSub).toBe(other.googleSub);
    });

    it('creates a new account instead of guessing when several unlinked accounts share the email', async () => {
      const [a, b] = [await legacyUser(), await legacyUser()];
      const { user } = await completeLogin();
      expect([a.id, b.id]).not.toContain(user.id);
      expect(user.role).toBe('user');
    });

    it('links only once when two first sign-ins race', async () => {
      const legacy = await legacyUser();
      const verified = { ...identity, emailVerified: true };
      const results = await Promise.all([h.services.userService.upsertGoogleUser(verified), h.services.userService.upsertGoogleUser(verified)]);
      expect(results.map((u) => u.id)).toEqual([legacy.id, legacy.id]);
      expect(await h.prisma.user.count({ where: { googleSub: identity.sub } })).toBe(1);
    });

    it('refuses an identity without a verified email at the service level too', async () => {
      await expect(h.services.userService.upsertGoogleUser({ ...identity })).rejects.toThrow('verified email');
    });
  });

  it('never makes anyone an admin at sign-in: that only comes from taking the Hosting class', async () => {
    const { user } = await completeLogin();
    expect(user.role).toBe('user');
    const again = await completeLogin();
    expect(again.user.role).toBe('user');
  });

  it.each([
    ['a mismatched state', (s) => ({ state: `${s}x` })],
    ['a missing state', () => ({ state: undefined })],
  ])('rejects %s (login CSRF)', async (_, query) => {
    const { state, oauthCookie } = await startLogin();
    const res = await request(h.app)
      .get('/auth/callback')
      .query({ code: 'auth-code', ...query(state) })
      .set('Cookie', `qb_oauth=${oauthCookie}`)
      .expect(303);
    expect(res.headers.location).toBe(`${h.config.frontendUrl}/login?error=invalid_state`);
    expect(cookieValue(res, 'qb_session')).toBeUndefined();
    expect(lastTokenRequest).toBeUndefined();
  });

  it('rejects a callback without the transaction cookie', async () => {
    const { state } = await startLogin();
    const res = await request(h.app).get('/auth/callback').query({ code: 'c', state }).expect(303);
    expect(res.headers.location).toContain('error=invalid_state');
  });

  it('rejects a tampered transaction cookie', async () => {
    const { state, oauthCookie } = await startLogin();
    const [body] = oauthCookie.split('.');
    const res = await request(h.app)
      .get('/auth/callback')
      .query({ code: 'c', state })
      .set('Cookie', `qb_oauth=${body}.forged`)
      .expect(303);
    expect(res.headers.location).toContain('error=invalid_state');
  });

  it('handles a cancelled sign-in', async () => {
    const res = await request(h.app).get('/auth/callback').query({ error: 'access_denied' }).expect(303);
    expect(res.headers.location).toBe(`${h.config.frontendUrl}/login?error=cancelled`);
  });

  it.each([
    ['a wrong nonce (replayed token)', { nonce: 'other-nonce' }],
    ['a wrong audience', { audience: 'someone-else' }],
    ['a wrong issuer', { issuer: 'https://evil.example.com' }],
    ['an expired token', { issuedAt: Math.floor(Date.now() / 1000) - 3600, expiresAt: Math.floor(Date.now() / 1000) - 600 }],
    ['an unverified email', { emailVerified: false }],
    ['a failed code exchange', { fail: true }],
  ])('refuses %s and creates no user', async (_, overrides) => {
    tokenOverrides = overrides;
    const { res, user } = await completeLogin();
    expect(res.headers.location).toMatch(/\/login\?error=(failed|email_not_verified)$/);
    expect(cookieValue(res, 'qb_session')).toBeUndefined();
    expect(user).toBeNull();
  });

  it('refuses a token signed by another key', async () => {
    const other = await generateKeyPair('RS256');
    const google = createGoogleClient({ clientId: CLIENT_ID, clientSecret: 's', redirectUri: 'x', jwks, fetchImpl: fakeFetch });
    const forged = await new SignJWT({ nonce: 'n', email: 'x@example.com', email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'test' })
      .setSubject('x')
      .setIssuer('https://accounts.google.com')
      .setAudience(CLIENT_ID)
      .setExpirationTime('5m')
      .sign(other.privateKey);
    await expect(google.verifyIdToken(forged, 'n')).rejects.toMatchObject({ code: 'INVALID_ID_TOKEN' });
  });

  it('never redirects off-site after sign-in', async () => {
    for (const returnTo of ['//evil.test/x', 'https://evil.test', '/\\evil.test']) {
      const { res } = await completeLogin(returnTo);
      expect(res.headers.location).toBe(`${h.config.frontendUrl}/`);
    }
  });
});

describe('session and profile', () => {
  it('returns the safe profile only', async () => {
    const { cookie, user } = await completeLogin();
    const res = await request(h.app).get('/auth/me').set('Cookie', cookie).expect(200);
    expect(res.body.data).toEqual({ id: user.id, email: user.email, displayName: 'Ada Lovelace', avatarUrl: null, role: 'user' });
    expect(res.text).not.toMatch(/googleSub|tokenHash|sessionSecret/);
  });

  it('requires a session', async () => {
    const res = await request(h.app).get('/auth/me').expect(401);
    expect(res.body.error.code).toBe('AUTH_REQUIRED');
  });

  it('reports an expired access token as refreshable', async () => {
    const { cookie, user } = await completeLogin();
    await h.prisma.session.updateMany({ where: { userId: user.id }, data: { accessExpiresAt: new Date(Date.now() - 1000) } });
    const res = await request(h.app).get('/auth/me').set('Cookie', cookie).expect(401);
    expect(res.body.error.code).toBe('SESSION_EXPIRED');
  });

  it('rejects a session past its absolute expiry', async () => {
    const { cookie, user } = await completeLogin();
    await h.prisma.session.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() + 1), createdAt: new Date(Date.now() - 1000) } });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const res = await request(h.app).get('/auth/me').set('Cookie', cookie).expect(401);
    expect(res.body.error.code).toBe('AUTH_REQUIRED');
  });
});

describe('refresh-token rotation', () => {
  const refresh = (login, refreshToken = login.refresh) =>
    request(h.app)
      .post('/auth/refresh')
      .set('Cookie', `qb_refresh=${refreshToken}; csrf_token=${login.csrf}`)
      .set('X-CSRF-Token', login.csrf);

  it('requires the CSRF header', async () => {
    const login = await completeLogin();
    const res = await request(h.app).post('/auth/refresh').set('Cookie', `qb_refresh=${login.refresh}; csrf_token=${login.csrf}`).expect(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('rotates both tokens and invalidates the old access token', async () => {
    const login = await completeLogin();
    const res = await refresh(login).expect(204);
    const access = cookieValue(res, 'qb_session');
    const newRefresh = cookieValue(res, 'qb_refresh');
    expect(access).toBeTruthy();
    expect(newRefresh).not.toBe(login.refresh);

    await request(h.app).get('/auth/me').set('Cookie', `qb_session=${login.access}`).expect(401);
    await request(h.app).get('/auth/me').set('Cookie', `qb_session=${access}`).expect(200);

    const tokens = await h.prisma.refreshToken.findMany({ where: { session: { userId: login.user.id } }, orderBy: { createdAt: 'asc' } });
    expect(tokens).toHaveLength(2);
    expect(tokens[0].usedAt).not.toBeNull();
    expect(tokens[0].replacedById).toBe(tokens[1].id);
  });

  it('detects reuse of a rotated token and revokes the whole family', async () => {
    const login = await completeLogin();
    const rotated = await refresh(login).expect(204);
    const current = cookieValue(rotated, 'qb_refresh');

    const reuse = await refresh(login).expect(401);
    expect(reuse.body.error.code).toBe('REFRESH_FAILED');
    // The legitimate holder's newer token is revoked too.
    await refresh(login, current).expect(401);
    const session = await h.prisma.session.findFirst({ where: { userId: login.user.id } });
    expect(session.revokedAt).not.toBeNull();
  });

  it('lets exactly one of two concurrent refreshes win', async () => {
    const login = await completeLogin();
    const results = await Promise.all([
      h.services.sessionService.rotate(login.refresh),
      h.services.sessionService.rotate(login.refresh),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['reused', 'rotated']);
  });

  it('rejects unknown and expired refresh tokens', async () => {
    const login = await completeLogin();
    await refresh(login, 'not-a-real-token').expect(401);
    await h.prisma.refreshToken.updateMany({ where: { session: { userId: login.user.id } }, data: { expiresAt: new Date(Date.now() - 1) } });
    await refresh(login).expect(401);
  });
});

describe('logout', () => {
  it('revokes the session server-side and clears the cookies', async () => {
    const login = await completeLogin();
    const res = await request(h.app).post('/auth/logout').set('Cookie', login.cookie).set('X-CSRF-Token', login.csrf).expect(204);
    expect(cookieLine(res, 'qb_session')).toMatch(/Expires=Thu, 01 Jan 1970/);
    await request(h.app).get('/auth/me').set('Cookie', login.cookie).expect(401);
    await request(h.app)
      .post('/auth/refresh')
      .set('Cookie', login.cookie)
      .set('X-CSRF-Token', login.csrf)
      .expect(401);
  });

  it('requires the CSRF header', async () => {
    const login = await completeLogin();
    await request(h.app).post('/auth/logout').set('Cookie', login.cookie).expect(403);
    await request(h.app).get('/auth/me').set('Cookie', login.cookie).expect(200);
  });
});

describe('without Google configured', () => {
  let bare;
  beforeAll(async () => {
    bare = await startHarness({ google: null });
  });
  afterAll(() => bare.close());

  it('reports sign-in as unavailable and refuses to start it', async () => {
    expect((await request(bare.app).get('/auth/providers')).body).toEqual({ data: { google: false } });
    const res = await request(bare.app).get('/auth/login').expect(503);
    expect(res.body.error.code).toBe('GOOGLE_NOT_CONFIGURED');
  });
});
