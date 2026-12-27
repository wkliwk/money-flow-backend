import mongoose, { Document } from 'mongoose';
import bcrypt from 'bcryptjs';

export interface IBudget {
  category: string;
  limit: number;
  alert_threshold?: number;
  enable_alerts?: boolean;
}

export type ThemePreference = 'light' | 'dark' | 'system';

export interface IPushNotificationPrefs {
  budgetAlerts: boolean;
  weeklySummary: boolean;
  unusualSpending: boolean;
}

export interface IUser extends Document {
  email: string;
  password?: string;
  googleId?: string;
  appleId?: string;
  emailVerified?: boolean;
  budgets: IBudget[];
  telegramChatId?: string;
  weeklyDigestEnabled: boolean;
  themePreference: ThemePreference;
  baseCurrency: string;
  expoPushToken?: string;
  pushNotificationPrefs: IPushNotificationPrefs;
  // Track which budget alert thresholds have already fired this month
  // Key: "<category>_<threshold>" e.g. "Food_75", "Food_100"
  budgetAlertsSentThisMonth: string[];
  createdAt: Date;
  comparePassword(candidate: string): Promise<boolean>;
}

const UserSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, minlength: 6 },
    googleId: { type: String, sparse: true },
    appleId: { type: String, sparse: true },
    // Unset on legacy documents; only `true` counts as verified for account linking.
    emailVerified: { type: Boolean },
    budgets: {
      type: [
        {
          category: String,
          limit: Number,
          alert_threshold: { type: Number, default: 0.9 },
          enable_alerts: { type: Boolean, default: false },
        },
      ],
      default: [],
    },
    telegramChatId: { type: String, default: undefined },
    weeklyDigestEnabled: { type: Boolean, default: false },
    themePreference: { type: String, enum: ['light', 'dark', 'system'], default: 'system' },
    baseCurrency: { type: String, default: 'USD', uppercase: true, trim: true },
    expoPushToken: { type: String, default: undefined },
    pushNotificationPrefs: {
      type: {
        budgetAlerts: { type: Boolean, default: true },
        weeklySummary: { type: Boolean, default: true },
        unusualSpending: { type: Boolean, default: true },
      },
      default: () => ({ budgetAlerts: true, weeklySummary: true, unusualSpending: true }),
    },
    budgetAlertsSentThisMonth: { type: [String], default: [] },
  },
  { timestamps: true }
);

UserSchema.pre('save', async function (next) {
  if (!this.isModified('password') || !this.password) return next();
  this.password = await bcrypt.hash(this.password, 12);
  next();
});

UserSchema.methods.comparePassword = async function (candidate: string): Promise<boolean> {
  return bcrypt.compare(candidate, this.password);
};

export const UserModel = mongoose.model<IUser>('User', UserSchema);
export default UserModel;
