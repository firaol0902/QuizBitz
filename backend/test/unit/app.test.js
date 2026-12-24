import pino from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

const ORIGIN = 'http://localhost:5173';
const up = async () => 'ok';

// Only health, CORS and error handling are under test here; no request reaches a service.
const stubServices = {
  sessionService: { authenticate: async () => ({ status: 'invalid' }) },
  realtime: { disconnectSession() {} },
  google: null,
};

function buildApp(healthChecks = { database: up, redis: up }) {
  return createApp({
    config: { allowedOrigins: [ORIGIN], isProduction: false, frontendUrl: ORIGIN, sessionSecret: 'x'.repeat(32) },
    logger: pino({ level: 'silent' }),
    healthChecks,
    services: stubServices,
  });
}

describe('health endpoints', () => {
  it.each(['/health', '/health/ready', '/api/health', '/api/health/ready'])(
    'GET %s reports ready when every dependency is up',
    async (path) => {
      const res = await request(buildApp()).get(path).expect(200);
      expect(res.body).toEqual({ data: { status: 'ok', checks: { database: 'up', redis: 'up' } } });
      expect(res.headers['cache-control']).toBe('no-store');
    },
  );

  it('returns 503 without leaking the cause when a dependency fails', async () => {
    const down = async () => {
      throw new Error('password authentication failed');
    };
    const res = await request(buildApp({ database: down, redis: up }))
      .get('/health')
      .expect(503);
    expect(res.body.data).toEqual({ status: 'unavailable', checks: { database: 'down', redis: 'up' } });
    expect(res.text).not.toContain('password');
  });

  it('reports a hanging dependency as down', async () => {
    const hang = () => new Promise(() => {});
    const res = await request(buildApp({ database: up, redis: hang }))
      .get('/api/health/ready')
      .expect(503);
    expect(res.body.data.checks.redis).toBe('down');
  });

  it('stays live when dependencies are down', async () => {
    const down = () => Promise.reject(new Error('down'));
    const res = await request(buildApp({ database: down, redis: down }))
      .get('/health/live')
      .expect(200);
    expect(res.body).toEqual({ data: { status: 'ok' } });
  });
});

describe('API root', () => {
  it('GET /api answers with the JSON envelope', async () => {
    const res = await request(buildApp()).get('/api').expect(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({ data: { name: 'QuizBlitz API' } });
  });
});

describe('CORS', () => {
  it('allows the configured origin with credentials', async () => {
    const res = await request(buildApp())
      .get('/api/health/live')
      .set('Origin', ORIGIN)
      .expect(200);
    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it.each(['https://evil.test', 'null', 'http://localhost:5173.evil.test'])(
    'rejects origin %s',
    async (origin) => {
      const res = await request(buildApp())
        .get('/api/health/live')
        .set('Origin', origin)
        .expect(403);
      expect(res.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
      expect(res.headers).not.toHaveProperty('access-control-allow-origin');
    },
  );

  it('rejects preflight requests from unknown origins', async () => {
    await request(buildApp())
      .options('/api/health/live')
      .set('Origin', 'https://evil.test')
      .set('Access-Control-Request-Method', 'POST')
      .expect(403);
  });
});

describe('error handling and headers', () => {
  it('returns a consistent 404 with a request id', async () => {
    const res = await request(buildApp()).get('/api/nope').expect(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND' });
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('returns 400 for malformed JSON', async () => {
    const res = await request(buildApp())
      .post('/api/nope')
      .set('Content-Type', 'application/json')
      .send('{bad')
      .expect(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('returns 413 for oversized bodies', async () => {
    const res = await request(buildApp())
      .post('/api/nope')
      .send({ text: 'x'.repeat(101 * 1024) })
      .expect(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('sets security headers and hides the framework', async () => {
    const res = await request(buildApp()).get('/api/health/live');
    expect(res.headers['content-security-policy']).toContain("script-src 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers).not.toHaveProperty('x-powered-by');
  });
});
