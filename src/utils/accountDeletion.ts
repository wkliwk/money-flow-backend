import { Schema, Collection } from 'mongoose';
import UserModel from '../models/User';
import ExpenseModel from '../models/Expense';
import TransactionTemplateModel from '../models/TransactionTemplate';
import RecurringExpenseModel from '../models/RecurringExpense';
import GoalModel from '../models/Goal';
import AccountModel from '../models/Account';
import NetWorthModel from '../models/NetWorth';
import { WeeklyPulseModel } from '../models/WeeklyPulse';
import AlertModel from '../models/Alert';
import ItemPriceModel from '../models/ItemPrice';
import FriendshipModel from '../models/Friendship';
import TagModel from '../models/Tag';
import ContactModel from '../models/Contact';
import { invalidateUserCache } from './userExists';

interface DeletableModel {
  modelName: string;
  schema: Schema;
  collection: Collection;
  deleteMany(filter: Record<string, unknown>): PromiseLike<unknown>;
}

interface UserDataEntry {
  model: DeletableModel;
  /** Schema fields that hold a user id; a document is removed if any of them matches. */
  fields: string[];
}

/**
 * Every model that stores user data. __tests__/account-deletion-coverage.test.ts fails when a
 * model with a user/owner field is neither listed here nor in NOT_DELETED_WITH_REASON.
 */
export const USER_DATA_MODELS: UserDataEntry[] = [
  { model: ExpenseModel, fields: ['owner'] },
  { model: TransactionTemplateModel, fields: ['owner'] },
  { model: TagModel, fields: ['owner'] },
  { model: RecurringExpenseModel, fields: ['userId'] },
  { model: GoalModel, fields: ['userId'] },
  { model: AccountModel, fields: ['userId'] },
  { model: NetWorthModel, fields: ['userId'] },
  { model: WeeklyPulseModel, fields: ['userId'] },
  { model: AlertModel, fields: ['userId'] },
  { model: ItemPriceModel, fields: ['userId'] },
  { model: ContactModel, fields: ['userId'] },
  { model: FriendshipModel, fields: ['requester', 'recipient'] },
];

/** Models with a user-like field that are intentionally kept on account deletion. */
export const NOT_DELETED_WITH_REASON: Record<string, string> = {};

/**
 * Delete all of a user's data, then the user document last, so a partial failure leaves the
 * account in place and the request can simply be retried.
 */
export const deleteAccountAndData = async (userId: string): Promise<void> => {
  await Promise.all(
    USER_DATA_MODELS.map(({ model, fields }) =>
      model.deleteMany(fields.length === 1 ? { [fields[0]]: userId } : { $or: fields.map((f) => ({ [f]: userId })) })
    )
  );
  await UserModel.findByIdAndDelete(userId);
  invalidateUserCache(userId);
};
