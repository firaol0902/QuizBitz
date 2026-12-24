import { describe, expect, it } from 'vitest';
import { EXAMPLE_SESSION_SECRET, loadConfig } from '../../src/config/env.js';

const valid = {
  FRONTEND_URL: 'http://localhost:5173',
  BACKEND_URL: 'http://localhost:4000',
  ALLOWED_ORIGINS: 'http://localhost:5173',
  SESSION_SECRET: 'a'.repeat(64),
  DATABASE_URL: 'postgresql://user:hunter2@localhost:5442/db',
  REDIS_URL: 'redis://localhost:6389',
};

const production = {
  ...valid,
  NODE_ENV: 'production',
  FRONTEND_URL: 'https://quiz.example.com',
  BACKEND_URL: 'https://api.quiz.example.com',
  ALLOWED_ORIGINS: 'https://quiz.example.com',
  GOOGLE_CLIENT_ID: 'client-id.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'client-secret',
};

describe('loadConfig', () => {
  it('applies defaults and parses a list of origins', () => {
    const config = loadConfig({ ...valid, ALLOWED_ORIGINS: 'http://localhost:5173, https://b.test' });
    expect(config).toMatchObject({
      nodeEnv: 'development',
      isProduction: false,
      port: 4000,
      frontendUrl: 'http://localhost:5173',
      backendUrl: 'http://localhost:4000',
      allowedOrigins: ['http://localhost:5173', 'https://b.test'],
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('accepts a valid production configuration', () => {
    expect(loadConfig(production)).toMatchObject({ isProduction: true });
  });

  it.each(['*', '', 'https://a.test/', 'https://a.test/path', 'https://*.a.test/', 'null'])(
    'rejects %j as an allowed origin',
    (origin) => {
      expect(() => loadConfig({ ...valid, ALLOWED_ORIGINS: origin })).toThrow(/ALLOWED_ORIGINS/);
    },
  );

  it('requires the frontend to be an allowed origin', () => {
    expect(() => loadConfig({ ...valid, ALLOWED_ORIGINS: 'https://other.test' })).toThrow(
      /ALLOWED_ORIGINS: must include FRONTEND_URL/,
    );
  });

  it.each(['FRONTEND_URL', 'BACKEND_URL'])('rejects a URL with a path for %s', (key) => {
    expect(() => loadConfig({ ...valid, [key]: 'http://localhost:4000/api' })).toThrow(key);
  });

  it.each([
    ['FRONTEND_URL', { FRONTEND_URL: 'http://quiz.example.com', ALLOWED_ORIGINS: 'http://quiz.example.com' }],
    ['BACKEND_URL', { BACKEND_URL: 'http://api.quiz.example.com' }],
    ['ALLOWED_ORIGINS', { ALLOWED_ORIGINS: 'https://quiz.example.com,http://other.test' }],
  ])('requires https for %s in production', (key, override) => {
    expect(() => loadConfig({ ...production, ...override })).toThrow(new RegExp(`${key}: must`));
  });

  it('rejects a short session secret', () => {
    expect(() => loadConfig({ ...valid, SESSION_SECRET: 'short' })).toThrow(/SESSION_SECRET/);
  });

  it('rejects the example session secret in production only', () => {
    expect(() => loadConfig({ ...valid, SESSION_SECRET: EXAMPLE_SESSION_SECRET })).not.toThrow();
    expect(() => loadConfig({ ...production, SESSION_SECRET: EXAMPLE_SESSION_SECRET })).toThrow(
      /SESSION_SECRET: must not be the placeholder/,
    );
  });

  it('treats empty Google variables as unset and reports sign-in as unconfigured', () => {
    expect(loadConfig({ ...valid, GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: ' ' }).google).toBeNull();
  });

  it('requires the Google client id and secret together', () => {
    expect(() => loadConfig({ ...valid, GOOGLE_CLIENT_ID: 'id' })).toThrow(/set together/);
    expect(loadConfig({ ...valid, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' }).google).toEqual({
      clientId: 'id',
      clientSecret: 'secret',
    });
  });

  it('requires Google sign-in in production', () => {
    const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, ...withoutGoogle } = production;
    expect(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET).toBeTruthy();
    expect(() => loadConfig(withoutGoogle)).toThrow(/GOOGLE_CLIENT_ID: is required in production/);
  });

  it('normalises ADMIN_EMAILS and rejects invalid entries', () => {
    expect(loadConfig({ ...valid, ADMIN_EMAILS: ' Host@Example.com , b@example.com,' }).adminEmails).toEqual([
      'host@example.com',
      'b@example.com',
    ]);
    expect(loadConfig(valid).adminEmails).toEqual([]);
    expect(() => loadConfig({ ...valid, ADMIN_EMAILS: 'not-an-email' })).toThrow(/ADMIN_EMAILS/);
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => loadConfig({ ...valid, NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });

  it('names every missing variable', () => {
    expect(() => loadConfig({})).toThrow(
      /FRONTEND_URL[\s\S]*BACKEND_URL[\s\S]*ALLOWED_ORIGINS[\s\S]*SESSION_SECRET[\s\S]*DATABASE_URL[\s\S]*REDIS_URL/,
    );
  });

  it('does not leak secret values in errors', () => {
    let message;
    try {
      loadConfig({
        ...valid,
        DATABASE_URL: 'mysql://user:hunter2@localhost/db',
        SESSION_SECRET: 'too-short-secret',
      });
    } catch (err) {
      message = err.message;
    }
    expect(message).toMatch(/DATABASE_URL[\s\S]*SESSION_SECRET|SESSION_SECRET[\s\S]*DATABASE_URL/);
    expect(message).not.toContain('hunter2');
    expect(message).not.toContain('too-short-secret');
  });
});
