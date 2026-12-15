import mongoose, { Schema } from 'mongoose';

export interface ISystemSecret {
  _id: string;
  secretHex: string;
  createdAt: Date;
  updatedAt: Date;
}

const SystemSecretSchema = new Schema<ISystemSecret>(
  {
    _id: { type: String, required: true },
    secretHex: { type: String, required: true },
  },
  {
    collection: 'system_secrets',
    timestamps: true,
    versionKey: false,
  }
);

export const SystemSecretModel =
  (mongoose.models.SystemSecret as mongoose.Model<ISystemSecret>) ||
  mongoose.model<ISystemSecret>('SystemSecret', SystemSecretSchema);
