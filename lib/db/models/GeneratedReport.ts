import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export interface IGeneratedReport extends Document {
  reportType: string;
  title: string;
  format: 'xlsx' | 'pdf';
  operationalDate: string;
  dateRangeEnd?: string;
  fileName: string;
  mimeType: string;
  recordCount: number;
  generatedBy: Types.ObjectId;
  generatedByName: string;
  snapshotPayload: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const GeneratedReportSchema = new Schema<IGeneratedReport>(
  {
    reportType: { type: String, required: true, index: true },
    title: { type: String, required: true },
    format: { type: String, enum: ['xlsx', 'pdf'], required: true },
    operationalDate: { type: String, required: true, index: true },
    dateRangeEnd: { type: String },
    fileName: { type: String, required: true },
    mimeType: { type: String, required: true },
    recordCount: { type: Number, required: true, default: 0 },
    generatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    generatedByName: { type: String, required: true },
    snapshotPayload: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

GeneratedReportSchema.index({ createdAt: -1 });
GeneratedReportSchema.index({ reportType: 1, createdAt: -1 });
GeneratedReportSchema.index({ operationalDate: 1, createdAt: -1 });

export const GeneratedReportModel: Model<IGeneratedReport> =
  mongoose.models.GeneratedReport ||
  mongoose.model<IGeneratedReport>('GeneratedReport', GeneratedReportSchema);
