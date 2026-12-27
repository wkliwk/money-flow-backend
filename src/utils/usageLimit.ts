import { Response } from 'express';
import UsageCounter from '../models/UsageCounter';

export type QuotaBucket =
  | 'statementScan'
  | 'receiptScan'
  | 'aiAssistant'
  | 'textParse'
  | 'weeklyPulse';

interface BucketConfig {
  envName: string;
  perHour: number;
  perDay: number;
}

// Defaults are generous guesses (no production traffic data); override with
// LIMIT_<ENVNAME>_PER_HOUR / LIMIT_<ENVNAME>_PER_DAY.
const BUCKETS: Record<QuotaBucket, BucketConfig> = {
  statementScan: { envName: 'STATEMENT_SCAN', perHour: 5, perDay: 10 },
  receiptScan: { envName: 'RECEIPT_SCAN', perHour: 10, perDay: 60 },
  aiAssistant: { envName: 'AI_ASSISTANT', perHour: 30, perDay: 100 },
  textParse: { envName: 'TEXT_PARSE', perHour: 60, perDay: 200 },
  weeklyPulse: { envName: 'WEEKLY_PULSE', perHour: 5, perDay: 20 },
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function readLimit(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : fallback;
}

export interface QuotaResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

async function hit(
  bucket: QuotaBucket,
  userId: string,
  windowMs: number,
  tag: string,
  limit: number,
  now: number
): Promise<QuotaResult> {
  const windowIndex = Math.floor(now / windowMs);
  const windowEnd = (windowIndex + 1) * windowMs;
  const doc = await UsageCounter.findOneAndUpdate(
    { _id: `${bucket}:${userId}:${tag}:${windowIndex}` },
    { $inc: { count: 1 }, $setOnInsert: { expireAt: new Date(windowEnd + HOUR_MS) } },
    { upsert: true, new: true }
  ).lean();
  const count = doc?.count ?? 1;
  return { allowed: count <= limit, retryAfterSeconds: Math.max(1, Math.ceil((windowEnd - now) / 1000)) };
}

/**
 * Atomically count one use of an expensive endpoint against the hourly and
 * daily caps of this user. State lives in MongoDB, so it survives restarts and
 * is shared across machines.
 */
export async function consumeQuota(bucket: QuotaBucket, userId: string, now = Date.now()): Promise<QuotaResult> {
  const cfg = BUCKETS[bucket];
  const perHour = readLimit(`LIMIT_${cfg.envName}_PER_HOUR`, cfg.perHour);
  const perDay = readLimit(`LIMIT_${cfg.envName}_PER_DAY`, cfg.perDay);

  const hour = await hit(bucket, userId, HOUR_MS, 'h', perHour, now);
  if (!hour.allowed) return hour;
  return hit(bucket, userId, DAY_MS, 'd', perDay, now);
}

/**
 * Route helper: returns true when the request may proceed. Otherwise it has
 * already answered (429 with Retry-After, or 503 if the counter store failed)
 * and the caller must return.
 */
export async function enforceQuota(res: Response, bucket: QuotaBucket, userId: string | undefined): Promise<boolean> {
  if (!userId) {
    res.status(401).json({ error: 'Not authorized' });
    return false;
  }
  try {
    const result = await consumeQuota(bucket, userId);
    if (result.allowed) return true;
    console.warn(`usage limit hit: bucket=${bucket} user=${userId}`);
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    res.status(429).json({ error: 'Usage limit reached for this feature. Please try again later.', retryAfterSeconds: result.retryAfterSeconds });
    return false;
  } catch (err) {
    console.error('usageLimit: counter store failed:', err);
    res.status(503).json({ error: 'Service temporarily unavailable' });
    return false;
  }
}
