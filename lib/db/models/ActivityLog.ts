import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export interface IActivityLog extends Document {
  userId: Types.ObjectId | string;
  actorId?: string;
  userName: string;
  actionType: string;
  entityType: string;
  targetType?: string;
  entityId: string;
  targetId?: string;
  module?: string;
  roleName?: string;
  operationalDate?: string;
  reason?: string;
  requestContext?: {
    ip?: string;
    userAgent?: string;
    method?: string;
    path?: string;
  } | null;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  timestamp: Date;
}

const ActivityLogSchema = new Schema<IActivityLog>(
  {
    userId: { type: Schema.Types.Mixed, required: true, index: true },
    actorId: { type: String, index: true },
    userName: { type: String, required: true },
    actionType: { type: String, required: true, index: true },
    entityType: { type: String, required: true, index: true },
    targetType: { type: String, index: true },
    entityId: { type: String, required: true, index: true },
    targetId: { type: String, index: true },
    module: { type: String, index: true },
    roleName: { type: String, index: true },
    operationalDate: { type: String, index: true },
    reason: { type: String },
    requestContext: { type: Schema.Types.Mixed, default: null },
    previousValues: { type: Schema.Types.Mixed, default: null },
    newValues: { type: Schema.Types.Mixed, default: null },
    timestamp: { type: Date, default: () => new Date(), required: true, index: true },
  },
  {
    // Append-only immutable collection; disable automatic update timestamps
    timestamps: false,
  }
);

ActivityLogSchema.index({ timestamp: -1 });
ActivityLogSchema.index({ operationalDate: 1, timestamp: -1 });
ActivityLogSchema.index({ module: 1, timestamp: -1 });
ActivityLogSchema.index({ actorId: 1, timestamp: -1 });
ActivityLogSchema.index({ actionType: 1, timestamp: -1 });
ActivityLogSchema.index({ roleName: 1, timestamp: -1 });

async function blockMutation(): Promise<void> {
  throw new Error('Audit logs are immutable and cannot be modified or deleted.');
}

ActivityLogSchema.pre('updateOne', blockMutation);
ActivityLogSchema.pre('updateMany', blockMutation);
ActivityLogSchema.pre('findOneAndUpdate', blockMutation);
ActivityLogSchema.pre('deleteOne', blockMutation);
ActivityLogSchema.pre('deleteMany', blockMutation);
ActivityLogSchema.pre('findOneAndDelete', blockMutation);

export const ActivityLogModel: Model<IActivityLog> =
  mongoose.models.ActivityLog ||
  mongoose.model<IActivityLog>('ActivityLog', ActivityLogSchema);
