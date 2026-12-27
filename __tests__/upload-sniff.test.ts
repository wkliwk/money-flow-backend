process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.ANTHROPIC_API_KEY = 'test-api-key';

import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import jwt from 'jsonwebtoken';
import app from '../src/app';
import { sniffFileType } from '../src/utils/sniffFileType';

const mockCreate = jest.fn();
jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ messages: { create: mockCreate } })),
}));

// Tiny fixtures built from their magic bytes
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0'), Buffer.alloc(16)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)]);
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(16)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x1a, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(16)]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
function heic(brand: string): Buffer {
  const b = Buffer.alloc(24);
  b.writeUInt32BE(24, 0);
  b.write('ftyp', 4, 'latin1');
  b.write(brand, 8, 'latin1');
  b.write('mif1', 16, 'latin1');
  return b;
}
const HTML = Buffer.from('<html><script>alert(1)</script></html>');

const token = jwt.sign({ userId: 'sniff_user_1' }, 'test-secret');
const aiOk = { content: [{ type: 'text', text: '{"amount":10,"description":"x","merchant":"m","date":"2024-01-01","category":"Other","currency":"HKD"}' }] };

let mongod: MongoMemoryServer;
beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(() => {
  mockCreate.mockReset();
});

describe('sniffFileType', () => {
  it.each([
    ['jpeg', JPEG, 'image/jpeg'],
    ['png', PNG, 'image/png'],
    ['gif', GIF, 'image/gif'],
    ['webp', WEBP, 'image/webp'],
    ['pdf', PDF, 'application/pdf'],
    ['heic', heic('heic'), 'image/heic'],
    ['heix', heic('heix'), 'image/heic'],
    ['heif (mif1)', heic('mif1'), 'image/heif'],
  ])('detects %s', (_n, buf, mime) => {
    expect(sniffFileType(buf)?.mime).toBe(mime);
  });

  it('returns null for html, empty and unknown ftyp brands', () => {
    expect(sniffFileType(HTML)).toBeNull();
    expect(sniffFileType(Buffer.alloc(0))).toBeNull();
    expect(sniffFileType(heic('avif'))).toBeNull();
  });
});

describe('POST /api/receipts/scan type sniffing', () => {
  const scan = (buf: Buffer, filename: string, contentType: string) =>
    request(app).post('/api/receipts/scan').set('Authorization', `Bearer ${token}`).attach('image', buf, { filename, contentType });

  it('rejects HTML named .png with image/png MIME (415) and never calls Anthropic', async () => {
    const res = await scan(HTML, 'x.png', 'image/png');
    expect(res.status).toBe(415);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('rejects a text file renamed .jpg (415)', async () => {
    const res = await scan(Buffer.from('just notes'), 'a.jpg', 'image/jpeg');
    expect(res.status).toBe(415);
  });

  it('sends the sniffed type for a PNG named .jpg with a lying image/jpeg MIME', async () => {
    mockCreate.mockResolvedValue(aiOk);
    const res = await scan(PNG, 'receipt.jpg', 'image/jpeg');
    expect(res.status).toBe(200);
    const source = mockCreate.mock.calls[0][0].messages[0].content[0].source;
    expect(source.media_type).toBe('image/png');
  });

  it('sends image/jpeg for a real JPEG even if the client claims image/png', async () => {
    mockCreate.mockResolvedValue(aiOk);
    const res = await scan(JPEG, 'r.png', 'image/png');
    expect(res.status).toBe(200);
    expect(mockCreate.mock.calls[0][0].messages[0].content[0].source.media_type).toBe('image/jpeg');
  });

  it('rejects HEIC explicitly with 415 and does not mislabel it as JPEG', async () => {
    const res = await scan(heic('heic'), 'IMG_1.HEIC', 'image/heic');
    expect(res.status).toBe(415);
    expect(res.body.error).toMatch(/HEIC/i);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('rejects a PDF on the receipts route (415)', async () => {
    const res = await scan(PDF, 'r.pdf', 'application/pdf');
    expect(res.status).toBe(415);
  });

  it('rejects an image larger than the 5 MB image limit', async () => {
    const big = Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]);
    const res = await scan(big, 'big.jpg', 'image/jpeg');
    expect([400, 413]).toContain(res.status);
    expect(mockCreate).not.toHaveBeenCalled();
  });
});

describe('POST /api/import/statement type sniffing', () => {
  const stmt = (buf: Buffer, filename: string, contentType: string) =>
    request(app).post('/api/import/statement').set('Authorization', `Bearer ${token}`).attach('file', buf, { filename, contentType });
  const txns = { content: [{ type: 'text', text: '[{"date":"2024-01-01","description":"A","amount":1,"type":"expense"}]' }] };

  it('rejects HTML named .pdf with application/pdf MIME (415)', async () => {
    const res = await stmt(HTML, 'x.pdf', 'application/pdf');
    expect(res.status).toBe(415);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('ignores an arbitrary client MIME: PNG bytes with MIME text/evil are sent as image/png', async () => {
    mockCreate.mockResolvedValue(txns);
    const res = await stmt(PNG, 'a.png', 'text/evil');
    expect(res.status).toBe(200);
    expect(mockCreate.mock.calls[0][0].messages[0].content[0].source.media_type).toBe('image/png');
  });

  it('sends a PDF as application/pdf document', async () => {
    mockCreate.mockResolvedValue(txns);
    const res = await stmt(PDF, 'a.bin', 'application/octet-stream');
    expect(res.status).toBe(200);
    const block = mockCreate.mock.calls[0][0].messages[0].content[0];
    expect(block.type).toBe('document');
    expect(block.source.media_type).toBe('application/pdf');
  });

  it('rejects HEIC explicitly (415)', async () => {
    const res = await stmt(heic('heic'), 'a.heic', 'image/heic');
    expect(res.status).toBe(415);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('does not leak internal error text on scan failure', async () => {
    mockCreate.mockRejectedValue(new Error('secret internal detail'));
    const res = await stmt(PNG, 'a.png', 'image/png');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/secret internal/);
  });
});

describe('POST /api/import/expenses content check', () => {
  const imp = (buf: Buffer, filename: string, contentType: string) =>
    request(app).post('/api/import/expenses').set('Authorization', `Bearer ${token}`).attach('file', buf, { filename, contentType });

  it('rejects a PNG named .csv (415)', async () => {
    const res = await imp(PNG, 'x.csv', 'text/csv');
    expect(res.status).toBe(415);
  });

  it('rejects binary with NUL bytes named .csv (415)', async () => {
    const res = await imp(Buffer.from([0x64, 0x61, 0x74, 0x65, 0x00, 0x01, 0x02]), 'x.csv', 'text/csv');
    expect(res.status).toBe(415);
  });

  it('does not return parser internals on malformed CSV', async () => {
    const res = await imp(Buffer.from('a,b\n"unterminated,1\n'), 'x.csv', 'text/csv');
    expect(res.status).toBe(400);
    expect(res.body.detail).toBeUndefined();
  });
});
