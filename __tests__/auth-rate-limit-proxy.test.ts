process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.ENABLE_RATE_LIMIT = 'true';
process.env.TRUST_PROXY = '1';

import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import app from '../src/app';

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
}, 30000);

afterAll(async () => {
  delete process.env.ENABLE_RATE_LIMIT;
  delete process.env.TRUST_PROXY;
  await mongoose.disconnect();
  await mongod.stop();
});

const badLogin = (xff: string, email: string) =>
  request(app)
    .post('/auth/login')
    .set('X-Forwarded-For', xff)
    .send({ email, password: 'wrong-password' });

describe('login rate limit behind a proxy (TRUST_PROXY=1)', () => {
  it('keeps separate buckets for different client IPs', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await badLogin('1.1.1.1', `ip-a-${i}@example.com`);
      expect(res.status).toBe(401);
    }
    const blocked = await badLogin('1.1.1.1', 'ip-a-extra@example.com');
    expect(blocked.status).toBe(429);

    const other = await badLogin('2.2.2.2', 'ip-b@example.com');
    expect(other.status).toBe(401);
  });

  it('cannot rotate the bucket by spoofing the leftmost X-Forwarded-For entry', async () => {
    // The trusted proxy appends the real client IP on the right; 3.3.3.3 is that entry.
    for (let i = 0; i < 10; i++) {
      const res = await badLogin(`10.0.0.${i}, 3.3.3.3`, `spoof-${i}@example.com`);
      expect(res.status).toBe(401);
    }
    const blocked = await badLogin('10.9.9.9, 3.3.3.3', 'spoof-extra@example.com');
    expect(blocked.status).toBe(429);
  });

  it('throttles failed logins per email even when the client IP changes', async () => {
    const email = 'victim@example.com';
    for (let i = 0; i < 10; i++) {
      const res = await badLogin(`5.5.5.${i}`, email);
      expect(res.status).toBe(401);
    }
    const blocked = await badLogin('5.5.5.200', email);
    expect(blocked.status).toBe(429);

    const otherAccount = await badLogin('5.5.5.201', 'someone-else@example.com');
    expect(otherAccount.status).toBe(401);
  });

  it('normalises the email so case variants share the per-email bucket', async () => {
    for (let i = 0; i < 10; i++) {
      await badLogin(`6.6.6.${i}`, i % 2 ? 'Case.Target@Example.com' : 'case.target@example.com');
    }
    const blocked = await badLogin('6.6.6.100', 'CASE.TARGET@example.com');
    expect(blocked.status).toBe(429);
  });
});
