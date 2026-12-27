process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';

jest.unmock('../src/utils/userExists');

import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import jwt from 'jsonwebtoken';
import app from '../src/app';
import UserModel from '../src/models/User';
import { clearUserExistsCache } from '../src/utils/userExists';

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
}, 30000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

afterEach(async () => {
  clearUserExistsCache();
  jest.restoreAllMocks();
  for (const col of Object.values(mongoose.connection.collections)) {
    await col.deleteMany({});
  }
});

const register = async (email: string) => {
  const res = await request(app).post('/auth/register').send({ email, password: 'password123' });
  return res.body.token as string;
};

describe('authenticate middleware checks the user still exists', () => {
  it('accepts a token for an existing user (and caches the lookup)', async () => {
    const token = await register('alive@example.com');
    const spy = jest.spyOn(UserModel, 'exists');
    for (let i = 0; i < 3; i++) {
      const res = await request(app).get('/api/expenses').set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(200);
    }
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('rejects a deleted user token with 401 immediately, even after it was cached', async () => {
    const token = await register('gone@example.com');
    const before = await request(app).get('/api/expenses').set('Authorization', `Bearer ${token}`);
    expect(before.status).toBe(200);

    const del = await request(app)
      .delete('/auth/account')
      .set('Authorization', `Bearer ${token}`)
      .send({ password: 'password123' });
    expect(del.status).toBe(200);

    for (const url of ['/api/expenses', '/api/tags', '/api/contacts', '/api/goals']) {
      const res = await request(app).get(url).set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(401);
    }
  });

  it('cannot recreate orphan data with a deleted user token', async () => {
    const token = await register('orphan@example.com');
    await request(app).delete('/auth/account').set('Authorization', `Bearer ${token}`).send({ password: 'password123' });
    const res = await request(app)
      .post('/api/tags')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'x' });
    expect(res.status).toBe(401);
  });

  it('rejects tokens for a well-formed id that has no user', async () => {
    const token = jwt.sign({ userId: new mongoose.Types.ObjectId().toString() }, 'test-secret');
    const res = await request(app).get('/api/expenses').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });

  it('rejects tokens whose userId is not an ObjectId', async () => {
    const token = jwt.sign({ userId: 'not-an-object-id' }, 'test-secret');
    const res = await request(app).get('/api/expenses').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });

  it('fails closed with 500 when the lookup errors', async () => {
    const token = await register('dberr@example.com');
    clearUserExistsCache();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(UserModel, 'exists').mockImplementation(() => {
      throw new Error('db down');
    });
    const res = await request(app).get('/api/expenses').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(500);
  });
});
