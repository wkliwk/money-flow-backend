process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.APPLE_CLIENT_ID = 'test-apple-client-id';

import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import app from '../src/app';
import UserModel from '../src/models/User';

jest.mock('apple-signin-auth', () => ({
  verifyIdToken: jest.fn(),
}));

import appleSignin from 'apple-signin-auth';
const mockVerify = appleSignin.verifyIdToken as jest.Mock;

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
  mockVerify.mockReset();
});

describe('POST /auth/apple', () => {
  it('creates new user and returns token for new Apple user', async () => {
    mockVerify.mockResolvedValue({
      email: 'apple@example.com',
      email_verified: 'true',
      sub: 'apple-uid-123',
    });

    const res = await request(app)
      .post('/auth/apple')
      .send({ idToken: 'valid-apple-token' });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();

    const user = await UserModel.findOne({ email: 'apple@example.com' });
    expect(user).toBeTruthy();
    expect(user!.appleId).toBe('apple-uid-123');
    expect(user!.password).toBeUndefined();
  });

  it('returns token for existing Apple user', async () => {
    await UserModel.create({
      email: 'existing@example.com',
      appleId: 'apple-uid-456',
    });
    mockVerify.mockResolvedValue({
      email: 'existing@example.com',
      email_verified: true,
      sub: 'apple-uid-456',
    });

    const res = await request(app)
      .post('/auth/apple')
      .send({ idToken: 'valid-apple-token' });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
  });

  it('does NOT link Apple to an unverified password account (pre-registration takeover)', async () => {
    await request(app)
      .post('/auth/register')
      .send({ email: 'victim@example.com', password: 'attackerpass' });

    mockVerify.mockResolvedValue({
      email: 'victim@example.com',
      email_verified: 'true',
      sub: 'victim-apple-uid',
    });

    const res = await request(app).post('/auth/apple').send({ idToken: 't' });

    expect(res.status).toBe(409);
    expect(res.body.token).toBeUndefined();
    const user = await UserModel.findOne({ email: 'victim@example.com' });
    expect(user!.appleId).toBeUndefined();
  });

  it('links Apple to a password account whose email is verified', async () => {
    await UserModel.create({ email: 'verified@example.com', password: 'password123', emailVerified: true });
    mockVerify.mockResolvedValue({ email: 'verified@example.com', email_verified: true, sub: 'apple-v' });

    const res = await request(app).post('/auth/apple').send({ idToken: 't' });

    expect(res.status).toBe(200);
    const user = await UserModel.findOne({ email: 'verified@example.com' });
    expect(user!.appleId).toBe('apple-v');
  });

  it('rejects when email_verified is false with 403 and creates no user', async () => {
    mockVerify.mockResolvedValue({ email: 'unv@example.com', email_verified: 'false', sub: 'apple-unv' });

    const res = await request(app).post('/auth/apple').send({ idToken: 't' });

    expect(res.status).toBe(403);
    expect(await UserModel.countDocuments({ email: 'unv@example.com' })).toBe(0);
  });

  it('rejects when email_verified is missing with 403', async () => {
    mockVerify.mockResolvedValue({ email: 'nov@example.com', sub: 'apple-nov' });

    const res = await request(app).post('/auth/apple').send({ idToken: 't' });

    expect(res.status).toBe(403);
  });

  it('handles Apple relay email addresses', async () => {
    mockVerify.mockResolvedValue({
      email: 'abcdef@privaterelay.appleid.com',
      email_verified: 'true',
      is_private_email: 'true',
      sub: 'apple-uid-relay',
    });

    const res = await request(app)
      .post('/auth/apple')
      .send({ idToken: 'valid-apple-token' });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();

    const user = await UserModel.findOne({ email: 'abcdef@privaterelay.appleid.com' });
    expect(user).toBeTruthy();
    expect(user!.appleId).toBe('apple-uid-relay');
  });

  it('rejects missing idToken with 400', async () => {
    const res = await request(app).post('/auth/apple').send({});
    expect(res.status).toBe(400);
  });

  it('rejects invalid Apple token with 401', async () => {
    mockVerify.mockRejectedValue(new Error('Invalid token'));

    const res = await request(app)
      .post('/auth/apple')
      .send({ idToken: 'invalid-token' });

    expect(res.status).toBe(401);
  });

  it('rejects token with no email with 401', async () => {
    mockVerify.mockResolvedValue({ sub: 'no-email-user' });

    const res = await request(app)
      .post('/auth/apple')
      .send({ idToken: 'token-no-email' });

    expect(res.status).toBe(401);
  });
});
