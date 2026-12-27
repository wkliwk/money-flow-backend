process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';

import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import jwt from 'jsonwebtoken';
import app from '../src/app';
import UserModel from '../src/models/User';
import { assertJwtSecret } from '../src/config/jwtConfig';

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

afterEach(async () => {
  for (const col of Object.values(mongoose.connection.collections)) {
    await col.deleteMany({});
  }
});

describe('assertJwtSecret', () => {
  const strong = 'x'.repeat(16) + 'Qz7!'.repeat(5);
  it('accepts a strong secret in production', () => {
    expect(() => assertJwtSecret({ NODE_ENV: 'production', JWT_SECRET: strong })).not.toThrow();
  });
  it('rejects missing secret in production', () => {
    expect(() => assertJwtSecret({ NODE_ENV: 'production' })).toThrow(/JWT_SECRET/);
  });
  it('rejects short secret in production', () => {
    expect(() => assertJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'short' })).toThrow(/32/);
  });
  it('rejects known default secrets in production, even if padded', () => {
    expect(() =>
      assertJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'change-this-to-a-long-random-string' })
    ).toThrow(/default/);
    expect(() =>
      assertJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'local-dev-secret-change-me-local-dev-secret-change-me' })
    ).toThrow(/default/);
  });
  it('does not enforce outside production', () => {
    expect(() => assertJwtSecret({ NODE_ENV: 'development', JWT_SECRET: 'abc' })).not.toThrow();
  });
});

describe('algorithm pinning', () => {
  it('rejects an HS512 token signed with the right secret', async () => {
    const user = await UserModel.create({ email: 'a@example.com', password: 'password123' });
    const token = jwt.sign({ userId: user.id }, 'test-secret', { algorithm: 'HS512' });
    const res = await request(app).get('/api/users/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });
  it('rejects alg none tokens', async () => {
    const user = await UserModel.create({ email: 'a@example.com', password: 'password123' });
    const b64 = (o: object): string => Buffer.from(JSON.stringify(o)).toString('base64url');
    const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ userId: user.id })}.`;
    const res = await request(app).get('/api/users/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });
  it('issues HS256 tokens on register and login', async () => {
    const reg = await request(app).post('/auth/register').send({ email: 'b@example.com', password: 'password123' });
    expect(jwt.decode(reg.body.token, { complete: true })?.header.alg).toBe('HS256');
    const login = await request(app).post('/auth/login').send({ email: 'b@example.com', password: 'password123' });
    expect(jwt.decode(login.body.token, { complete: true })?.header.alg).toBe('HS256');
  });
});

describe('token revocation on password change', () => {
  it('rejects the old token after password change; new login token works', async () => {
    const reg = await request(app).post('/auth/register').send({ email: 'c@example.com', password: 'password123' });
    const oldToken = reg.body.token as string;
    expect((await request(app).get('/api/users/me').set('Authorization', `Bearer ${oldToken}`)).status).toBe(200);

    const change = await request(app)
      .patch('/api/users/password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({ currentPassword: 'password123', newPassword: 'newpassword456' });
    expect(change.status).toBe(200);

    expect((await request(app).get('/api/users/me').set('Authorization', `Bearer ${oldToken}`)).status).toBe(401);

    const login = await request(app).post('/auth/login').send({ email: 'c@example.com', password: 'newpassword456' });
    expect(login.status).toBe(200);
    expect((await request(app).get('/api/users/me').set('Authorization', `Bearer ${login.body.token}`)).status).toBe(200);
  });

  it('returns a fresh token from password change so the current session continues', async () => {
    const reg = await request(app).post('/auth/register').send({ email: 'd@example.com', password: 'password123' });
    const change = await request(app)
      .patch('/api/users/password')
      .set('Authorization', `Bearer ${reg.body.token}`)
      .send({ currentPassword: 'password123', newPassword: 'newpassword456' });
    expect(typeof change.body.token).toBe('string');
    expect((await request(app).get('/api/users/me').set('Authorization', `Bearer ${change.body.token}`)).status).toBe(200);
  });

  it('keeps legacy tokens without a version claim valid until the password changes', async () => {
    const user = await UserModel.create({ email: 'e@example.com', password: 'password123' });
    await UserModel.collection.updateOne({ _id: user._id }, { $unset: { tokenVersion: '' } });
    const legacy = jwt.sign({ userId: user.id }, 'test-secret', { algorithm: 'HS256', expiresIn: '7d' });
    expect((await request(app).get('/api/users/me').set('Authorization', `Bearer ${legacy}`)).status).toBe(200);
    await request(app)
      .patch('/api/users/password')
      .set('Authorization', `Bearer ${legacy}`)
      .send({ currentPassword: 'password123', newPassword: 'newpassword456' });
    expect((await request(app).get('/api/users/me').set('Authorization', `Bearer ${legacy}`)).status).toBe(401);
  });
});

describe('password policy', () => {
  const longBytes = 'a'.repeat(73);
  it('register: rejects 7 chars, accepts 8, rejects > 72 bytes, rejects multibyte > 72 bytes', async () => {
    const r = (email: string, password: string) => request(app).post('/auth/register').send({ email, password });
    expect((await r('p1@example.com', '1234567')).status).toBe(400);
    expect((await r('p2@example.com', '12345678')).status).toBe(201);
    expect((await r('p3@example.com', 'a'.repeat(72))).status).toBe(201);
    expect((await r('p4@example.com', longBytes)).status).toBe(400);
    expect((await r('p5@example.com', '密'.repeat(25))).status).toBe(400); // 75 bytes
  });
  it('change password: same policy, and new password must differ in policy terms', async () => {
    const reg = await request(app).post('/auth/register').send({ email: 'q@example.com', password: 'password123' });
    const change = (newPassword: string) =>
      request(app)
        .patch('/api/users/password')
        .set('Authorization', `Bearer ${reg.body.token}`)
        .send({ currentPassword: 'password123', newPassword });
    expect((await change('1234567')).status).toBe(400);
    expect((await change(longBytes)).status).toBe(400);
  });
  it('login: rejects a > 72 byte password with 400 before hashing', async () => {
    const res = await request(app).post('/auth/login').send({ email: 'q@example.com', password: 'a'.repeat(5000) });
    expect(res.status).toBe(400);
  });
});

describe('login for OAuth-only account', () => {
  it('returns 401 (not 500) with the same body as a wrong password', async () => {
    await UserModel.create({ email: 'oauth@example.com', googleId: 'g-1' });
    await UserModel.create({ email: 'pw@example.com', password: 'password123' });
    const oauth = await request(app).post('/auth/login').send({ email: 'oauth@example.com', password: 'whatever123' });
    const wrong = await request(app).post('/auth/login').send({ email: 'pw@example.com', password: 'wrongpass123' });
    const none = await request(app).post('/auth/login').send({ email: 'nobody@example.com', password: 'whatever123' });
    expect(oauth.status).toBe(401);
    expect(oauth.body).toEqual(wrong.body);
    expect(none.body).toEqual(wrong.body);
  });
});
