import mongoose from 'mongoose';
import UserModel from '../models/User';

const TTL_MS = 30 * 1000;
const MAX_ENTRIES = 5000;

// Only positive results are cached; a deleted account is invalidated explicitly on this
// instance and stops being honoured by other instances within TTL_MS.
const cache = new Map<string, number>();

export const invalidateUserCache = (userId: string): void => {
  cache.delete(userId);
};

export const clearUserExistsCache = (): void => {
  cache.clear();
};

/** True if a user with this id exists. One indexed `_id` lookup, cached briefly. */
export const userExists = async (userId: string): Promise<boolean> => {
  if (!mongoose.isValidObjectId(userId) || typeof userId !== 'string') return false;

  const now = Date.now();
  const expires = cache.get(userId);
  if (expires !== undefined && expires > now) return true;

  const found = await UserModel.exists({ _id: userId });
  if (!found) {
    cache.delete(userId);
    return false;
  }
  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(userId, now + TTL_MS);
  return true;
};
