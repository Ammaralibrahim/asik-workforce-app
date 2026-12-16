import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export type ActivityNotificationType =
  | 'incomplete_machinery'
  | 'undistributed_workers'
  | 'distribution_invariant'
  | 'attendance_review'
  | 'timesheet_pending_review'
  | 'record_modified';

export type ActivityNotificationCategory =
  | 'machinery'
  | 'attendance'
  | 'distribution'
  | 'timesheets'
  | 'workers'
  | 'system';

export type ActivityNotificationPriority = 'high' | 'medium' | 'low';

export interface IActivityNotification extends Document {
  recipientUserId: Types.ObjectId;
  dedupeKey: string;
  type: ActivityNotificationType;
  category: ActivityNotificationCategory;
  title: string;
  description: string;
  priority: ActivityNotificationPriority;
  relatedEntityType: string;
  relatedEntityId?: string;
  operationalDate?: string;
  actionHref: string;
  isRead: boolean;
  readAt?: Date | null;
  isDismissed: boolean;
  resolvedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const ActivityNotificationSchema = new Schema<IActivityNotification>(
  {
    recipientUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    dedupeKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 180,
    },
    type: {
      type: String,
      enum: [
        'incomplete_machinery',
        'undistributed_workers',
        'distribution_invariant',
        'attendance_review',
        'timesheet_pending_review',
        'record_modified',
      ],
      required: true,
    },
    category: {
      type: String,
      enum: ['machinery', 'attendance', 'distribution', 'timesheets', 'workers', 'system'],
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, required: true, trim: true, maxlength: 400 },
    priority: {
      type: String,
      enum: ['high', 'medium', 'low'],
      default: 'medium',
      required: true,
    },
    relatedEntityType: { type: String, required: true, trim: true, maxlength: 60 },
    relatedEntityId: { type: String, trim: true, maxlength: 120 },
    operationalDate: { type: String, trim: true, maxlength: 16 },
    actionHref: { type: String, required: true, trim: true, maxlength: 260 },
    isRead: { type: Boolean, default: false, required: true },
    readAt: { type: Date, default: null },
    isDismissed: { type: Boolean, default: false, required: true },
    resolvedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

ActivityNotificationSchema.index(
  { recipientUserId: 1, dedupeKey: 1 },
  { unique: true }
);
ActivityNotificationSchema.index({
  recipientUserId: 1,
  isDismissed: 1,
  isRead: 1,
  createdAt: -1,
});
ActivityNotificationSchema.index({
  recipientUserId: 1,
  category: 1,
  isDismissed: 1,
  createdAt: -1,
});

export const ActivityNotificationModel: Model<IActivityNotification> =
  mongoose.models.ActivityNotification ||
  mongoose.model<IActivityNotification>(
    'ActivityNotification',
    ActivityNotificationSchema
  );
