import mongoose from 'mongoose';
import UserModel from '../models/User';

/**
 * Returns false only when the user exists and its tokenVersion differs from the
 * token's `tv` claim. Tokens issued before this feature have no `tv` (treated as 0),
 * and users without the field are treated as 0, so they stay valid until a bump.
 * A missing user is not rejected here; deleted-user handling is separate.
 */
export const isTokenVersionCurrent = async (userId: string, tv: number | undefined): Promise<boolean> => {
  if (!mongoose.isValidObjectId(userId)) return true;
  const user = await UserModel.findById(userId).select('tokenVersion').lean();
  if (!user) return true;
  return (user.tokenVersion ?? 0) === (tv ?? 0);
};
