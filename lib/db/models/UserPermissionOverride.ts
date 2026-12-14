import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export type OverrideEffect = 'ALLOW' | 'DENY';

export interface IUserPermissionOverride extends Document {
  userId: Types.ObjectId;
  permission: string;
  effect: OverrideEffect;
  reason: string;
  grantedBy: Types.ObjectId | string;
  createdAt: Date;
  updatedAt: Date;
}

const UserPermissionOverrideSchema = new Schema<IUserPermissionOverride>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    permission: { type: String, required: true, trim: true },
    effect: { type: String, enum: ['ALLOW', 'DENY'], required: true },
    reason: { type: String, default: '', trim: true, maxlength: 300 },
    grantedBy: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

UserPermissionOverrideSchema.index({ userId: 1, permission: 1 }, { unique: true });

export const UserPermissionOverrideModel: Model<IUserPermissionOverride> =
  mongoose.models.UserPermissionOverride ||
  mongoose.model<IUserPermissionOverride>(
    'UserPermissionOverride',
    UserPermissionOverrideSchema
  );
