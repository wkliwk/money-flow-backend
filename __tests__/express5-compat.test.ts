process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';

import request from 'supertest';
import type { Request, Response, NextFunction } from 'express';

// Behaviour pinned for the Express 4 -> 5 migration (issue #22).
describe('express 5 compatibility', () => {
  async function loadApp() {
    jest.resetModules();
    jest.doMock('@sentry/node', () => ({ init: jest.fn(), setupExpressErrorHandler: jest.fn() }));
    jest.doMock('../src/routes/expenses', () => {
      const { Router } = require('express');
      const router = Router();
      router.get('/async-boom', async () => {
        throw new Error('async boom');
      });
      router.get('/query', (req: Request, res: Response) => {
        res.json({ q: req.query.q ?? null, force: req.query.force === 'true' });
      });
      router.post('/body-type', (req: Request, res: Response) => {
        res.json({ type: typeof req.body, safe: (req.body.x ?? null) });
      });
      router.get('/:id', (req: Request, res: Response, _n: NextFunction) => {
        res.json({ id: req.params.id });
      });
      return { __esModule: true, default: router };
    });
    return (await import('../src/app')).default;
  }

  afterEach(() => jest.restoreAllMocks());

  it('routes a rejected async handler to the global error handler (500, generic body)', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = await loadApp();
    const res = await request(app).get('/api/expenses/async-boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  it('reads req.query and named params', async () => {
    const app = await loadApp();
    const res = await request(app).get('/api/expenses/query?q=abc&force=true');
    expect(res.body).toEqual({ q: 'abc', force: true });
    const p = await request(app).get('/api/expenses/xyz');
    expect(p.body).toEqual({ id: 'xyz' });
  });

  it('keeps req.body an object when a POST has no body (Express 4 behaviour)', async () => {
    const app = await loadApp();
    const res = await request(app).post('/api/expenses/body-type');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ type: 'object', safe: null });
  });

  it('returns 404 for unknown routes', async () => {
    const app = await loadApp();
    const res = await request(app).get('/nope');
    expect(res.status).toBe(404);
  });
});
