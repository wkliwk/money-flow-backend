process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';

import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import jwt from 'jsonwebtoken';
import app from '../src/app';
import ExpenseModel from '../src/models/Expense';
import { csvSafe } from '../src/utils/csvSafe';
import { sanitizeText, sanitizeCategory } from '../src/utils/sanitizeText';

let mongod: MongoMemoryServer;
const token = jwt.sign({ userId: 'csv_inj_user' }, 'test-secret');
const auth = { Authorization: `Bearer ${token}` };

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
afterEach(async () => {
  await ExpenseModel.deleteMany({});
});

describe('csvSafe', () => {
  it.each(['=1+1', '+SUM(A1)', '-2+3', '@SUM(A1)', '\tcmd', '\rcmd', '=HYPERLINK("http://x","y")'])('prefixes %j', (v) => {
    expect(csvSafe(v)).toBe(`'${v}`);
  });
  it.each(['hello', '', 'a=b', '-5', '-12.50', '3.14', "'=already"])('leaves %j alone', (v) => {
    expect(csvSafe(v)).toBe(v);
  });
});

describe('sanitizeText', () => {
  it('strips control characters and bidi overrides', () => {
    expect(sanitizeText('a\u0000b\u0007c‮d\te\nf')).toBe('abcd e f');
  });
  it('keeps newlines in multiline mode', () => {
    expect(sanitizeText('a\r\nb\u0000', true)).toBe('a\nb');
  });
  it('removes angle brackets and quotes from categories', () => {
    expect(sanitizeCategory('<img src=x onerror=1>Food"')).toBe('img src=x onerror=1Food');
  });
});

describe('GET /api/export/csv formula injection', () => {
  it('prefixes formula cells in description, category and participants', async () => {
    await ExpenseModel.create({
      owner: 'csv_inj_user', description: '=HYPERLINK("http://x","y")', category: '@SUM(1)',
      type: 'expense', amount: 5, participants: ['+cmd|calc'],
    });
    const res = await request(app).get('/api/export/csv').set(auth);
    expect(res.status).toBe(200);
    expect(res.text).toContain(`"'=HYPERLINK(""http://x"",""y"")"`);
    expect(res.text).toContain(`'@SUM(1)`);
    expect(res.text).toContain(`'+cmd|calc`);
    expect(res.text).not.toMatch(/(^|,)=HYPERLINK/m);
  });

  it('keeps numeric amounts unquoted', async () => {
    await ExpenseModel.create({ owner: 'csv_inj_user', description: 'x', type: 'expense', amount: 5 });
    const res = await request(app).get('/api/export/csv').set(auth);
    expect(res.text.split('\n')[1]).toMatch(/,5,HKD,/);
  });
});

describe('POST /api/import/expenses validation + round trip', () => {
  const upload = (csv: string) =>
    request(app).post('/api/import/expenses').set(auth).attach('file', Buffer.from(csv), { filename: 'a.csv', contentType: 'text/csv' });

  it('imports a =HYPERLINK description and exports it neutralised', async () => {
    const csv = 'date,description,amount,category,type\n2024-03-01,"=HYPERLINK(""http://evil"",""x"")",10,Food,expense\n';
    const res = await upload(csv);
    expect(res.status).toBe(200);
    expect(res.body.imported).toBe(1);
    const exp = await request(app).get('/api/export/csv').set(auth);
    expect(exp.text).toContain(`'=HYPERLINK`);
    expect(exp.text).not.toMatch(/(^|,)"?=HYPERLINK/m);
  });

  it('maps unknown or hostile categories to Other and strips controls', async () => {
    const csv = 'date,description,amount,category,type\n2024-03-01,"a\u0007b",10,"<script>alert(1)</script>",expense\n2024-03-02,c,5,Food,expense\n';
    const res = await upload(csv);
    expect(res.body.imported).toBe(2);
    const rows = await ExpenseModel.find({ owner: 'csv_inj_user' }).sort({ date: 1 }).lean();
    expect(rows[0].category).toBe('Other');
    expect(rows[0].description).toBe('ab');
    expect(rows[1].category).toBe('Food');
  });

  it('accepts a category the user already uses (case-insensitive) with canonical casing', async () => {
    await ExpenseModel.create({ owner: 'csv_inj_user', description: 'seed', category: 'Pets', type: 'expense', amount: 1 });
    const res = await upload('date,description,amount,category\n2024-03-01,kibble,10,pets\n');
    expect(res.body.imported).toBe(1);
    const row = await ExpenseModel.findOne({ description: 'kibble' }).lean();
    expect(row?.category).toBe('Pets');
  });

  it('rejects rows with over-long description or notes', async () => {
    const long = 'x'.repeat(201);
    const res = await upload(`date,description,amount,notes\n2024-03-01,${long},10,\n2024-03-02,ok,10,${'n'.repeat(1001)}\n`);
    expect(res.body.imported).toBe(0);
    expect(res.body.errors).toHaveLength(2);
  });
});

describe('POST/PUT /api/expenses text field validation', () => {
  const base = { description: 'd', amount: 1, type: 'expense', category: 'Food' };

  it('rejects over-long category and description', async () => {
    const r1 = await request(app).post('/api/expenses').set(auth).send({ ...base, category: 'c'.repeat(51) });
    expect(r1.status).toBe(400);
    const r2 = await request(app).post('/api/expenses').set(auth).send({ ...base, description: 'd'.repeat(201) });
    expect(r2.status).toBe(400);
  });

  it('rejects non-string category', async () => {
    const r = await request(app).post('/api/expenses').set(auth).send({ ...base, category: { $ne: 1 } });
    expect(r.status).toBe(400);
  });

  it('strips control characters on create and update', async () => {
    const c = await request(app).post('/api/expenses').set(auth).send({ ...base, description: 'a\u0000b', category: 'Fo\u0007od<>' });
    expect(c.status).toBe(201);
    expect(c.body.description).toBe('ab');
    expect(c.body.category).toBe('Food');
    const u = await request(app).put(`/api/expenses/${c.body._id}`).set(auth).send({ ...base, description: 'x\u0001y' });
    expect(u.status).toBe(200);
    expect(u.body.description).toBe('xy');
  });
});
