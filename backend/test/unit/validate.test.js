import express from 'express';
import pino from 'pino';
import { pinoHttp } from 'pino-http';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from '../../src/lib/errors.js';
import { sendData } from '../../src/lib/http.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { validate } from '../../src/middleware/validate.js';

// A minimal app, so the middleware is tested without any real route depending on it yet.
function buildApp() {
  const app = express();
  app.use(pinoHttp({ logger: pino({ level: 'silent' }) }));
  app.use(express.json());
  app.post(
    '/items/:id',
    validate({
      params: z.object({ id: z.uuid() }),
      query: z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) }),
      body: z.object({ name: z.string().trim().min(1).max(20) }),
    }),
    (req, res) => sendData(res, req.valid, 201),
  );
  app.get('/boom', () => {
    throw new Error('connection string postgres://secret@db');
  });
  app.get('/teapot', () => {
    throw new AppError(409, 'CONFLICT', 'Already exists');
  });
  app.use(errorHandler);
  return app;
}

const ID = '7d3f4c8e-2b1a-4c5d-9e6f-0a1b2c3d4e5f';

describe('validate middleware', () => {
  it('passes parsed, coerced and stripped values to the handler', async () => {
    const res = await request(buildApp())
      .post(`/items/${ID}?limit=5`)
      .send({ name: '  quiz  ', role: 'admin' })
      .expect(201);
    expect(res.body).toEqual({
      data: { params: { id: ID }, query: { limit: 5 }, body: { name: 'quiz' } },
    });
  });

  it('reports every invalid field with a 400', async () => {
    const res = await request(buildApp())
      .post('/items/not-a-uuid?limit=500')
      .send({ name: '' })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => `${d.location}.${d.path}`)).toEqual([
      'params.id',
      'query.limit',
      'body.name',
    ]);
  });

  it('rejects a missing body', async () => {
    const res = await request(buildApp()).post(`/items/${ID}`).expect(400);
    expect(res.body.error.details).toEqual([
      expect.objectContaining({ location: 'body', path: 'name' }),
    ]);
  });
});

describe('error handler', () => {
  it('hides unexpected errors behind a generic 500', async () => {
    const res = await request(buildApp()).get('/boom').expect(500);
    expect(res.body.error).toMatchObject({ code: 'INTERNAL_ERROR', message: 'Something went wrong' });
    expect(res.text).not.toContain('secret');
  });

  it('returns AppError status, code and message', async () => {
    const res = await request(buildApp()).get('/teapot').expect(409);
    expect(res.body.error).toMatchObject({ code: 'CONFLICT', message: 'Already exists' });
    expect(res.body.error).not.toHaveProperty('details');
  });
});
