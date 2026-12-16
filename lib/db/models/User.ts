import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export type UserAccountStatus = 'active' | 'inactive' | 'suspended';

export interface IUser extends Document {
  email: string;
  name: string;
  role: 'admin' | 'operator';
  roleId?: Types.ObjectId | null;
  passwordHash: string;
  isActive: boolean;
  status: UserAccountStatus;
  authorizationVersion: number;
  sessionVersion: number;
  mustResetPassword: boolean;
  lastLoginAt?: Date;
  createdBy?: Types.ObjectId | string | null;
  updatedBy?: Types.ObjectId | string | null;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: ['admin', 'operator'], default: 'operator', required: true },
    roleId: { type: Schema.Types.ObjectId, ref: 'Role', default: null, index: true },
    passwordHash: { type: String, required: true },
    isActive: { type: Boolean, default: true, required: true },
    status: {
      type: String,
      enum: ['active', 'inactive', 'suspended'],
      default: 'active',
      required: true,
      index: true,
    },
    authorizationVersion: { type: Number, default: 1, required: true },
    sessionVersion: { type: Number, default: 1, required: true },
    mustResetPassword: { type: Boolean, default: false, required: true },
    lastLoginAt: { type: Date },
    createdBy: { type: Schema.Types.Mixed, default: null },
    updatedBy: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

UserSchema.index({ roleId: 1, status: 1, isActive: 1 });

UserSchema.pre('validate', function () {
  if (this.status) {
    this.isActive = this.status === 'active';
  } else {
    this.status = this.isActive === false ? 'inactive' : 'active';
  }
});

export const UserModel: Model<IUser> =
  mongoose.models.User || mongoose.model<IUser>('User', UserSchema);
