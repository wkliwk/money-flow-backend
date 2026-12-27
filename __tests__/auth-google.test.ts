process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';

import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import app from '../src/app';
import UserModel from '../src/models/User';

jest.mock('google-auth-library', () => {
  const mockVerifyIdToken = jest.fn();
  return {
    OAuth2Client: jest.fn().mockImplementation(() => ({
      verifyIdToken: mockVerifyIdToken,
    })),
    __mockVerifyIdToken: mockVerifyIdToken,
  };
});

const { __mockVerifyIdToken: mockVerifyIdToken } =
  jest.requireMock('google-auth-library') as { __mockVerifyIdToken: jest.Mock };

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
  mockVerifyIdToken.mockReset();
});

const mockGooglePayload = (email: string, sub: string, verified: boolean | string | null = true) => {
  mockVerifyIdToken.mockResolvedValue({
    getPayload: () => ({ email, sub, email_verified: verified ?? undefined }),
  });
};

describe('POST /auth/google', () => {
  it('creates new user and returns token for new Google user', async () => {
    mockGooglePayload('google@example.com', 'google-uid-123');

    const res = await request(app)
      .post('/auth/google')
      .send({ idToken: 'valid-google-token' });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();

    const user = await UserModel.findOne({ email: 'google@example.com' });
    expect(user).toBeTruthy();
    expect(user!.googleId).toBe('google-uid-123');
    expect(user!.password).toBeUndefined();
  });

  it('returns token for existing Google user', async () => {
    await UserModel.create({
      email: 'existing@example.com',
      googleId: 'google-uid-456',
    });
    mockGooglePayload('existing@example.com', 'google-uid-456');

    const res = await request(app)
      .post('/auth/google')
      .send({ idToken: 'valid-google-token' });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
  });

  it('does NOT link Google to an unverified password account (pre-registration takeover)', async () => {
    await request(app)
      .post('/auth/register')
      .send({ email: 'victim@example.com', password: 'attackerpass' });

    mockGooglePayload('victim@example.com', 'victim-google-uid');

    const res = await request(app)
      .post('/auth/google')
      .send({ idToken: 'valid-google-token' });

    expect(res.status).toBe(409);
    expect(res.body.token).toBeUndefined();
    const user = await UserModel.findOne({ email: 'victim@example.com' });
    expect(user!.googleId).toBeUndefined();
  });

  it('does NOT link Google to a legacy password account without emailVerified field', async () => {
    await UserModel.collection.insertOne({ email: 'legacy@example.com', password: 'hash-placeholder' });
    mockGooglePayload('legacy@example.com', 'legacy-google-uid');

    const res = await request(app).post('/auth/google').send({ idToken: 't' });

    expect(res.status).toBe(409);
  });

  it('links Google to a password account whose email is verified', async () => {
    await UserModel.create({ email: 'verified@example.com', password: 'password123', emailVerified: true });
    mockGooglePayload('verified@example.com', 'verified-google-uid');

    const res = await request(app).post('/auth/google').send({ idToken: 't' });

    expect(res.status).toBe(200);
    const user = await UserModel.findOne({ email: 'verified@example.com' });
    expect(user!.googleId).toBe('verified-google-uid');
  });

  it('links Google to an existing OAuth-only account (no password)', async () => {
    await UserModel.create({ email: 'oauthonly@example.com', appleId: 'apple-1' });
    mockGooglePayload('oauthonly@example.com', 'google-for-oauthonly');

    const res = await request(app).post('/auth/google').send({ idToken: 't' });

    expect(res.status).toBe(200);
    const user = await UserModel.findOne({ email: 'oauthonly@example.com' });
    expect(user!.googleId).toBe('google-for-oauthonly');
  });

  it('rejects when email_verified is false with 403 and creates no user', async () => {
    mockGooglePayload('unverified@example.com', 'uid-unverified', false);

    const res = await request(app).post('/auth/google').send({ idToken: 't' });

    expect(res.status).toBe(403);
    expect(await UserModel.countDocuments({ email: 'unverified@example.com' })).toBe(0);
  });

  it('rejects when email_verified is missing with 403', async () => {
    mockGooglePayload('missing@example.com', 'uid-missing', null);

    const res = await request(app).post('/auth/google').send({ idToken: 't' });

    expect(res.status).toBe(403);
  });

  it('accepts email_verified as string "true"', async () => {
    mockGooglePayload('strtrue@example.com', 'uid-strtrue', 'true');

    const res = await request(app).post('/auth/google').send({ idToken: 't' });

    expect(res.status).toBe(200);
    const user = await UserModel.findOne({ email: 'strtrue@example.com' });
    expect(user!.emailVerified).toBe(true);
  });

  it('rejects missing idToken with 400', async () => {
    const res = await request(app).post('/auth/google').send({});
    expect(res.status).toBe(400);
  });

  it('rejects invalid Google token with 401', async () => {
    mockVerifyIdToken.mockRejectedValue(new Error('Invalid token'));

    const res = await request(app)
      .post('/auth/google')
      .send({ idToken: 'invalid-token' });

    expect(res.status).toBe(401);
  });

  it('rejects token with no email with 401', async () => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => ({ sub: 'no-email-user' }),
    });

    const res = await request(app)
      .post('/auth/google')
      .send({ idToken: 'token-no-email' });

    expect(res.status).toBe(401);
  });
});
