import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export type SavedFilterModule =
  | 'workers'
  | 'attendance'
  | 'distribution'
  | 'machinery'
  | 'activity_log'
  | 'calendar';

export interface ISavedFilter extends Document {
  ownerUserId: Types.ObjectId;
  name: string;
  nameLower: string;
  module: SavedFilterModule;
  config: Record<string, unknown>;
  isFavorite: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const SavedFilterSchema = new Schema<ISavedFilter>(
  {
    ownerUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    nameLower: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    module: {
      type: String,
      enum: [
        'workers',
        'attendance',
        'distribution',
        'machinery',
        'activity_log',
        'calendar',
      ],
      required: true,
      index: true,
    },
    config: {
      type: Schema.Types.Mixed,
      required: true,
      default: {},
    },
    isFavorite: {
      type: Boolean,
      default: false,
      required: true,
    },
  },
  { timestamps: true }
);

SavedFilterSchema.index(
  { ownerUserId: 1, module: 1, nameLower: 1 },
  { unique: true }
);
SavedFilterSchema.index({ ownerUserId: 1, module: 1, isFavorite: -1, updatedAt: -1 });

export const SavedFilterModel: Model<ISavedFilter> =
  mongoose.models.SavedFilter ||
  mongoose.model<ISavedFilter>('SavedFilter', SavedFilterSchema);
