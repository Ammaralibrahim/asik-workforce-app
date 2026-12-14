import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export interface IRole extends Document {
  name: string;
  nameLower: string;
  slug: string;
  description: string;
  permissions: string[];
  isSystemRole: boolean;
  isProtected: boolean;
  isActive: boolean;
  createdBy?: Types.ObjectId | string | null;
  updatedBy?: Types.ObjectId | string | null;
  createdAt: Date;
  updatedAt: Date;
}

const RoleSchema = new Schema<IRole>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    nameLower: { type: String, required: true, unique: true, lowercase: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    description: { type: String, default: '', trim: true, maxlength: 400 },
    permissions: { type: [String], default: [], required: true },
    isSystemRole: { type: Boolean, default: false, required: true },
    isProtected: { type: Boolean, default: false, required: true },
    isActive: { type: Boolean, default: true, required: true, index: true },
    createdBy: { type: Schema.Types.Mixed, default: null },
    updatedBy: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

RoleSchema.pre('validate', function () {
  if (this.name) {
    this.nameLower = this.name.trim().toLowerCase();
  }
});

export const RoleModel: Model<IRole> =
  mongoose.models.Role || mongoose.model<IRole>('Role', RoleSchema);
