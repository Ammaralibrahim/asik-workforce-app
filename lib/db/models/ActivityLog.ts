import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export interface IActivityLog extends Document {
  userId: Types.ObjectId | string;
  userName: string;
  actionType: string;
  entityType: string;
  entityId: string;
  operationalDate?: string;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  timestamp: Date;
}

const ActivityLogSchema = new Schema<IActivityLog>(
  {
    userId: { type: Schema.Types.Mixed, required: true, index: true },
    userName: { type: String, required: true },
    actionType: { type: String, required: true, index: true },
    entityType: { type: String, required: true, index: true },
    entityId: { type: String, required: true, index: true },
    operationalDate: { type: String, index: true },
    previousValues: { type: Schema.Types.Mixed, default: null },
    newValues: { type: Schema.Types.Mixed, default: null },
    timestamp: { type: Date, default: () => new Date(), required: true, index: true },
  },
  {
    // Append-only collection; disable automatic update timestamps
    timestamps: false,
  }
);

ActivityLogSchema.index({ timestamp: -1 });
ActivityLogSchema.index({ operationalDate: 1, timestamp: -1 });

export const ActivityLogModel: Model<IActivityLog> =
  mongoose.models.ActivityLog ||
  mongoose.model<IActivityLog>('ActivityLog', ActivityLogSchema);
