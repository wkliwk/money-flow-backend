process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';

import fs from 'fs';
import path from 'path';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import jwt from 'jsonwebtoken';
import app from '../src/app';

let mongod: MongoMemoryServer;
const token = jwt.sign({ userId: 'user_hardening' }, 'test-secret');

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
}, 30000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('security headers', () => {
  it('sends helmet headers on /health', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('/debug-sentry', () => {
  const original = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = original;
    delete process.env.JOBS_API_KEY;
    jest.restoreAllMocks();
  });

  it('returns 404 in production', async () => {
    process.env.NODE_ENV = 'production';
    const res = await request(app).get('/debug-sentry');
    expect(res.status).toBe(404);
  });

  it('returns 404 in production even with the jobs API key', async () => {
    process.env.NODE_ENV = 'production';
    process.env.JOBS_API_KEY = 'jobs-key';
    const res = await request(app).get('/debug-sentry').set('X-Api-Key', 'jobs-key');
    expect(res.status).toBe(404);
  });

  it('is not reachable without the jobs API key outside production', async () => {
    process.env.JOBS_API_KEY = 'jobs-key';
    expect((await request(app).get('/debug-sentry')).status).toBe(404);
    expect((await request(app).get('/debug-sentry').set('X-Api-Key', 'wrong-key')).status).toBe(404);
  });

  it('returns 404 when no jobs API key is configured', async () => {
    delete process.env.JOBS_API_KEY;
    expect((await request(app).get('/debug-sentry')).status).toBe(404);
  });

  it('throws (500) outside production with the correct jobs API key', async () => {
    process.env.JOBS_API_KEY = 'jobs-key';
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await request(app).get('/debug-sentry').set('X-Api-Key', 'jobs-key');
    expect(res.status).toBe(500);
  });
});

describe('export query validation', () => {
  const get = (url: string) =>
    request(app).get(url).set('Authorization', `Bearer ${token}`);

  it.each([
    '/api/export/csv?category[$ne]=x',
    '/api/export/csv?type[$ne]=x',
    '/api/export/csv?q[$regex]=.*',
    '/api/export/pdf?category[]=a&category[]=b',
    '/api/export/csv?from=not-a-date',
    '/api/export/csv?to=2020-13-45',
    '/api/export/csv?type=bogus',
    '/api/export/csv?minAmount=abc',
    '/api/export/csv?paymentMethod[$ne]=x',
    `/api/export/csv?q=${'a'.repeat(300)}`,
  ])('rejects %s with 400', async (url) => {
    const res = await get(url);
    expect(res.status).toBe(400);
  });

  it('still accepts valid filters', async () => {
    const res = await get(
      '/api/export/csv?from=2024-01-01&to=2024-12-31&type=expense&category=Food&q=lunch&minAmount=1&maxAmount=50.5'
    );
    expect(res.status).toBe(200);
  });
});

describe('container and compose hardening', () => {
  const root = path.join(__dirname, '..');
  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');

  it('production stage runs as non-root', () => {
    const prod = dockerfile.split(/^FROM .* AS prod$/m)[1];
    expect(prod).toMatch(/^USER node$/m);
  });

  it('binds mongo to loopback only', () => {
    expect(compose).toMatch(/127\.0\.0\.1:27017:27017/);
    expect(compose).not.toMatch(/^\s*- "27017:27017"/m);
  });
});
