import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export interface IMachineryTimesheet extends Document {
  timesheetCode: string;
  machineryId: Types.ObjectId;
  machineryCode: string;
  machineryName: string;
  owningCompany: string;
  operatorName: string;
  responsibleEngineer: string;
  weekStartDate: string;
  weekEndDate: string;
  status: 'generated' | 'reviewed' | 'approved';
  totalWorkingMinutes: number;
  incompleteDaysCount: number;
  preparedBy: string;
  reviewedBy?: string;
  approvedBy?: string;
  generatedAt: Date;
  dailyRows: Array<{
    date: string;
    dayLabel: string;
    dailyStatus: string;
    entryTime: string;
    break1Time: string;
    break2Time: string;
    exitTime: string;
    startTime: string;
    endTime: string;
    breakMinutes: number;
    netWorkingMinutes: number | null;
    isComplete: boolean;
    workLocation: string;
    notes: string;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

const DailyRowSchema = new Schema(
  {
    date: { type: String, required: true },
    dayLabel: { type: String, required: true },
    dailyStatus: { type: String, required: true },
    entryTime: { type: String, default: '' },
    break1Time: { type: String, default: '' },
    break2Time: { type: String, default: '' },
    exitTime: { type: String, default: '' },
    startTime: { type: String, default: '' },
    endTime: { type: String, default: '' },
    breakMinutes: { type: Number, default: 0 },
    netWorkingMinutes: { type: Number, default: null },
    isComplete: { type: Boolean, default: false },
    workLocation: { type: String, default: '' },
    notes: { type: String, default: '' },
  },
  { _id: false }
);

const MachineryTimesheetSchema = new Schema<IMachineryTimesheet>(
  {
    timesheetCode: { type: String, required: true, unique: true, trim: true },
    machineryId: { type: Schema.Types.ObjectId, ref: 'Machinery', required: true, index: true },
    machineryCode: { type: String, required: true },
    machineryName: { type: String, required: true },
    owningCompany: { type: String, default: '' },
    operatorName: { type: String, default: '' },
    responsibleEngineer: { type: String, default: '' },
    weekStartDate: { type: String, required: true, index: true },
    weekEndDate: { type: String, required: true },
    status: {
      type: String,
      enum: ['generated', 'reviewed', 'approved'],
      default: 'generated',
      required: true,
    },
    totalWorkingMinutes: { type: Number, required: true, default: 0 },
    incompleteDaysCount: { type: Number, required: true, default: 0 },
    preparedBy: { type: String, required: true },
    reviewedBy: { type: String },
    approvedBy: { type: String },
    generatedAt: { type: Date, default: () => new Date(), required: true },
    dailyRows: { type: [DailyRowSchema], default: [] },
  },
  { timestamps: true }
);

MachineryTimesheetSchema.index({ machineryId: 1, weekStartDate: 1 });
MachineryTimesheetSchema.index({ weekStartDate: 1, weekEndDate: 1, status: 1 });

export const MachineryTimesheetModel: Model<IMachineryTimesheet> =
  mongoose.models.MachineryTimesheet ||
  mongoose.model<IMachineryTimesheet>(
    'MachineryTimesheet',
    MachineryTimesheetSchema
  );
