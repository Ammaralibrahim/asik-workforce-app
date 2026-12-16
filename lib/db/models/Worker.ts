import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export interface IWorker extends Document {
  workerCode: string;
  arabicName: string;
  normalizedArabicName: string;
  aliases: string[];
  englishName?: string;
  phone?: string;
  category: string;
  status: 'active' | 'inactive';
  registrationDate: string;
  notes?: string;
  mergedIntoId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const WorkerSchema = new Schema<IWorker>(
  {
    workerCode: { type: String, required: true, unique: true, trim: true },
    arabicName: { type: String, required: true, trim: true },
    normalizedArabicName: { type: String, required: true, index: true },
    aliases: { type: [String], default: [] },
    englishName: { type: String, trim: true },
    phone: { type: String, trim: true },
    category: { type: String, required: true, trim: true, index: true },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
      required: true,
      index: true,
    },
    registrationDate: { type: String, required: true },
    notes: { type: String, trim: true },
    mergedIntoId: { type: Schema.Types.ObjectId, ref: 'Worker' },
  },
  { timestamps: true }
);

WorkerSchema.index({ arabicName: 'text', englishName: 'text', workerCode: 'text' });
WorkerSchema.index({ status: 1, mergedIntoId: 1, arabicName: 1 });

export const WorkerModel: Model<IWorker> =
  mongoose.models.Worker || mongoose.model<IWorker>('Worker', WorkerSchema);
