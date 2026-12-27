import mongoose, { Document, Schema } from 'mongoose';

export interface IUsageCounter extends Document {
  _id: string;
  count: number;
  expireAt: Date;
}

// One document per (bucket, user, window). _id encodes all three so the counter
// can be incremented with a single atomic upsert.
const UsageCounterSchema = new Schema<IUsageCounter>({
  _id: { type: String, required: true },
  count: { type: Number, required: true, default: 0 },
  expireAt: { type: Date, required: true },
});

// TTL: MongoDB removes the counter once its window is over
UsageCounterSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model<IUsageCounter>('UsageCounter', UsageCounterSchema);
