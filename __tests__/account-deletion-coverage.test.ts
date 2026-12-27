process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';

import fs from 'fs';
import path from 'path';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import app from '../src/app';
import { USER_DATA_MODELS, NOT_DELETED_WITH_REASON } from '../src/utils/accountDeletion';

// Load every model file so the registry below sees all of them, not just those imported by routes.
const modelsDir = path.join(__dirname, '..', 'src', 'models');
for (const file of fs.readdirSync(modelsDir).filter((f) => f.endsWith('.ts'))) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require(path.join(modelsDir, file));
}

const USER_FIELD = /(^|_)(user|owner|requester|recipient|createdBy|author)(id)?$/i;

const userFieldsOf = (model: { schema: mongoose.Schema }): string[] =>
  Object.keys(model.schema.paths).filter((p) => USER_FIELD.test(p));

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
}, 30000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('account deletion covers every user-keyed model', () => {
  const modelsWithUserFields = mongoose
    .modelNames()
    .map((name) => mongoose.model(name))
    .filter((m) => userFieldsOf(m).length > 0);

  it('finds the user-keyed models (sanity)', () => {
    const names = modelsWithUserFields.map((m) => m.modelName);
    expect(names).toEqual(expect.arrayContaining(['Expense', 'Tag', 'Contact', 'Friendship']));
  });

  it.each(modelsWithUserFields.map((m) => [m.modelName, m] as const))(
    '%s is deleted with the account or allow-listed with a reason',
    (name, model) => {
      const entry = USER_DATA_MODELS.find((e) => e.model.modelName === name);
      const reason = NOT_DELETED_WITH_REASON[name];
      expect(entry || reason).toBeTruthy();
      if (reason) expect(reason.trim().length).toBeGreaterThan(10);
      if (entry) {
        // every user-ish field of the schema must be part of the deletion filter
        expect([...entry.fields].sort()).toEqual(expect.arrayContaining(userFieldsOf(model).sort()));
      }
    }
  );

  it('removes documents referencing the user from every covered collection and keeps other users data', async () => {
    const reg = await request(app)
      .post('/auth/register')
      .send({ email: 'coverage@example.com', password: 'password123' });
    expect(reg.status).toBe(201);
    const token = reg.body.token as string;
    const userId = (JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString()) as { userId: string }).userId;
    const otherId = new mongoose.Types.ObjectId().toString();

    for (const { model, fields } of USER_DATA_MODELS) {
      for (const field of fields) {
        await model.collection.insertOne({ [field]: userId });
        await model.collection.insertOne({ [field]: otherId });
      }
    }

    const res = await request(app)
      .delete('/auth/account')
      .set('Authorization', `Bearer ${token}`)
      .send({ password: 'password123' });
    expect(res.status).toBe(200);

    for (const { model, fields } of USER_DATA_MODELS) {
      const mine = await model.collection.countDocuments({ $or: fields.map((f) => ({ [f]: userId })) });
      const theirs = await model.collection.countDocuments({ $or: fields.map((f) => ({ [f]: otherId })) });
      expect({ model: model.modelName, mine }).toEqual({ model: model.modelName, mine: 0 });
      expect(theirs).toBe(fields.length);
    }
  });
});
