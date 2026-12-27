process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';
process.env.GROQ_API_KEY = 'test-groq-key';

const mockAnthropicCreate = jest.fn();
const mockGroqCreate = jest.fn();
jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ messages: { create: mockAnthropicCreate } })),
}));
jest.mock('groq-sdk', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ chat: { completions: { create: mockGroqCreate } } })),
}));

import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import jwt from 'jsonwebtoken';
import app from '../src/app';
import ExpenseModel from '../src/models/Expense';
import UsageCounter from '../src/models/UsageCounter';
import { consumeQuota } from '../src/utils/usageLimit';

let mongod: MongoMemoryServer;
function newUser() {
  const id = new mongoose.Types.ObjectId().toString();
  return { id, auth: { Authorization: `Bearer ${jwt.sign({ userId: id }, 'test-secret')}` } };
}

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)]);

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await UsageCounter.init();
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(() => {
  mockAnthropicCreate.mockReset();
  mockGroqCreate.mockReset();
  mockGroqCreate.mockResolvedValue({ choices: [{ message: { content: 'ok' } }] });
  for (const k of Object.keys(process.env)) if (k.startsWith('LIMIT_')) delete process.env[k];
});

describe('consumeQuota store', () => {
  it('counts atomically in MongoDB and enforces the daily cap', async () => {
    process.env.LIMIT_TEXT_PARSE_PER_DAY = '3';
    const { id } = newUser();
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => consumeQuota('textParse', id)));
    expect(results.filter((r) => r.allowed)).toHaveLength(3);
    const doc = await UsageCounter.findOne({ _id: new RegExp(`^textParse:${id}:d:`) });
    expect(doc?.count).toBe(5);
    expect(doc?.expireAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('enforces the hourly cap and resets in the next hour window', async () => {
    process.env.LIMIT_TEXT_PARSE_PER_HOUR = '1';
    const { id } = newUser();
    const t0 = Date.UTC(2030, 0, 1, 10, 30);
    expect((await consumeQuota('textParse', id, t0)).allowed).toBe(true);
    const blocked = await consumeQuota('textParse', id, t0 + 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(30 * 60 - 1);
    expect((await consumeQuota('textParse', id, t0 + 31 * 60 * 1000)).allowed).toBe(true);
  });

  it('keeps users independent and ignores invalid env values', async () => {
    process.env.LIMIT_TEXT_PARSE_PER_DAY = 'abc';
    const a = newUser();
    const b = newUser();
    process.env.LIMIT_TEXT_PARSE_PER_HOUR = '1';
    expect((await consumeQuota('textParse', a.id)).allowed).toBe(true);
    expect((await consumeQuota('textParse', a.id)).allowed).toBe(false);
    expect((await consumeQuota('textParse', b.id)).allowed).toBe(true);
  });

  it('has a TTL index on expireAt', async () => {
    const idx = await UsageCounter.collection.indexes();
    expect(idx.some((i) => i.key.expireAt === 1 && i.expireAfterSeconds === 0)).toBe(true);
  });
});

describe('route limits return 429 with Retry-After', () => {
  it('POST /api/transactions/parse-text', async () => {
    process.env.LIMIT_TEXT_PARSE_PER_DAY = '2';
    const u = newUser();
    const call = () => request(app).post('/api/transactions/parse-text').set(u.auth).send({ text: 'coffee $5' });
    expect((await call()).status).not.toBe(429);
    expect((await call()).status).not.toBe(429);
    const res = await call();
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('POST /api/chat/money-assistant', async () => {
    process.env.LIMIT_AI_ASSISTANT_PER_DAY = '2';
    const u = newUser();
    const call = () => request(app).post('/api/chat/money-assistant').set(u.auth).send({ message: 'hi' });
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(200);
    const res = await call();
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    expect(mockGroqCreate).toHaveBeenCalledTimes(2);
  });

  it('POST /api/import/statement', async () => {
    process.env.LIMIT_STATEMENT_SCAN_PER_DAY = '1';
    mockAnthropicCreate.mockResolvedValue({ content: [{ type: 'text', text: '[]' }] });
    const u = newUser();
    const call = () => request(app).post('/api/import/statement').set(u.auth).attach('file', PNG, { filename: 'a.png', contentType: 'image/png' });
    expect((await call()).status).toBe(200);
    const res = await call();
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    expect(mockAnthropicCreate).toHaveBeenCalledTimes(1);
  });

  it('POST /api/receipts/scan (DB-backed, not process memory)', async () => {
    process.env.LIMIT_RECEIPT_SCAN_PER_HOUR = '2';
    const u = newUser();
    // Simulate a previous process having used the budget: state only exists in Mongo
    const hourIndex = Math.floor(Date.now() / 3600000);
    await UsageCounter.create({ _id: `receiptScan:${u.id}:h:${hourIndex}`, count: 2, expireAt: new Date(Date.now() + 7200000) });
    const res = await request(app).post('/api/receipts/scan').set(u.auth).attach('image', PNG, { filename: 'r.png', contentType: 'image/png' });
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    expect(mockAnthropicCreate).not.toHaveBeenCalled();
  });

  it('POST /api/insights/weekly-pulse/generate counts only real generations', async () => {
    process.env.LIMIT_WEEKLY_PULSE_PER_DAY = '1';
    mockAnthropicCreate.mockResolvedValue({ content: [{ type: 'text', text: 'narrative' }] });
    const u = newUser();
    const monday = new Date();
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    monday.setUTCHours(12, 0, 0, 0);
    await ExpenseModel.create([1, 2, 3].map((i) => ({ owner: u.id, type: 'expense', amount: 10 * i, category: 'Food', date: monday })));
    const gen = (q = '') => request(app).post(`/api/insights/weekly-pulse/generate${q}`).set(u.auth);
    expect((await gen()).body.generated).toBe(true);
    // cached read does not consume budget
    expect((await gen()).status).toBe(200);
    const res = await gen('?force=true');
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    expect(mockAnthropicCreate).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/import/expenses limits and batching', () => {
  const csvOf = (count: number, desc = 'row') =>
    ['date,description,amount,category,type', ...Array.from({ length: count }, (_, i) => `2024-03-01,${desc} ${i},${i + 1},Food,expense`)].join('\n');
  const upload = (auth: Record<string, string>, csv: string) =>
    request(app).post('/api/import/expenses').set(auth).attach('file', Buffer.from(csv), { filename: 'a.csv', contentType: 'text/csv' });

  it('rejects more than 5000 rows with 400', async () => {
    const u = newUser();
    const res = await upload(u.auth, csvOf(5001));
    expect(res.status).toBe(400);
    expect(res.body.error ?? res.body.message).toMatch(/5000/);
    expect(await ExpenseModel.countDocuments({ owner: u.id })).toBe(0);
  });

  it('looks up duplicates with one query per chunk, never per row', async () => {
    const u = newUser();
    const existsSpy = jest.spyOn(ExpenseModel, 'exists');
    const findSpy = jest.spyOn(ExpenseModel, 'find');
    const res = await upload(u.auth, csvOf(1200));
    expect(res.status).toBe(200);
    expect(res.body.imported).toBe(1200);
    expect(existsSpy).not.toHaveBeenCalled();
    expect(findSpy.mock.calls.length).toBeLessThanOrEqual(3);
    existsSpy.mockRestore();
    findSpy.mockRestore();
  });

  it('still skips rows that already exist (date, description, amount)', async () => {
    const u = newUser();
    await ExpenseModel.create({ owner: u.id, date: new Date('2024-03-01'), description: 'row 0', amount: 1, type: 'expense', category: 'Food' });
    const res = await upload(u.auth, csvOf(3));
    expect(res.body).toMatchObject({ imported: 2, skipped: 1 });
    expect(await ExpenseModel.countDocuments({ owner: u.id })).toBe(3);
  });
});

describe('POST /api/import/statement/apply validation', () => {
  const apply = (auth: Record<string, string>, transactions: unknown) =>
    request(app).post('/api/import/statement/apply').set(auth).send({ transactions });
  const ok = { date: '2024-03-01', description: 'Coffee', amount: 4.5, type: 'expense' };

  it('accepts valid rows', async () => {
    const u = newUser();
    const res = await apply(u.auth, [ok]);
    expect(res.status).toBe(200);
    expect(res.body.imported).toBe(1);
  });

  it.each([
    ['bad date', { ...ok, date: 'not-a-date' }],
    ['zero amount', { ...ok, amount: 0 }],
    ['negative amount', { ...ok, amount: -3 }],
    ['string amount', { ...ok, amount: '5' }],
    ['bad type', { ...ok, type: 'transfer' }],
    ['long description', { ...ok, description: 'x'.repeat(201) }],
    ['non-object row', 'oops'],
  ])('rejects %s with 400', async (_n, row) => {
    const u = newUser();
    const res = await apply(u.auth, [row]);
    expect(res.status).toBe(400);
    expect(await ExpenseModel.countDocuments({ owner: u.id })).toBe(0);
  });

  it('rejects more than 500 rows', async () => {
    const u = newUser();
    const res = await apply(u.auth, Array.from({ length: 501 }, () => ok));
    expect(res.status).toBe(400);
  });
});
