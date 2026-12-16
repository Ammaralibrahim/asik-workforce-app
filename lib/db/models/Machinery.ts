import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export interface IMachinery extends Document {
  machineryCode: string;
  name: string;
  owningCompany: string;
  driverName?: string;
  category: string;
  plateNumber?: string;
  defaultOperatorName?: string;
  operatorWorkerId?: Types.ObjectId;
  responsibleEngineer?: string;
  status: 'active' | 'inactive' | 'maintenance';
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const MachinerySchema = new Schema<IMachinery>(
  {
    machineryCode: { type: String, required: true, unique: true, trim: true },
    name: { type: String, required: true, trim: true },
    owningCompany: {
      type: String,
      required: true,
      trim: true,
      default: 'ASIK',
      index: true,
    },
    driverName: { type: String, trim: true, default: '' },
    category: { type: String, required: true, trim: true, default: 'General', index: true },
    plateNumber: { type: String, trim: true },
    defaultOperatorName: { type: String, trim: true },
    operatorWorkerId: { type: Schema.Types.ObjectId, ref: 'Worker' },
    responsibleEngineer: { type: String, trim: true },
    status: {
      type: String,
      enum: ['active', 'inactive', 'maintenance'],
      default: 'active',
      required: true,
      index: true,
    },
    notes: { type: String, trim: true },
  },
  { timestamps: true }
);

MachinerySchema.index({ status: 1, name: 1 });

export const MachineryModel: Model<IMachinery> =
  mongoose.models.Machinery || mongoose.model<IMachinery>('Machinery', MachinerySchema);

export interface IMachineryDailyRecord extends Document {
  operationalDate: string;
  machineryId: Types.ObjectId;
  machineryNameSnapshot: string;
  owningCompanySnapshot: string;
  driverNameSnapshot: string;
  sessionNumber: number;
  dailyStatus: 'working' | 'not_working' | 'maintenance' | 'standby';
  entryTime?: string;
  break1Time?: string;
  break2Time?: string;
  exitTime?: string;
  allowOvernight?: boolean;
  startTime?: string;
  endTime?: string;
  breakMinutes: number;
  netWorkingMinutes: number | null;
  isComplete: boolean;
  recordStatus: 'complete' | 'incomplete' | 'non_working' | 'invalid';
  validationNote?: string;
  operatorName?: string;
  workLocation?: string;
  responsiblePerson?: string;
  notes?: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const MachineryDailyRecordSchema = new Schema<IMachineryDailyRecord>(
  {
    operationalDate: { type: String, required: true, index: true },
    machineryId: { type: Schema.Types.ObjectId, ref: 'Machinery', required: true, index: true },
    machineryNameSnapshot: { type: String, trim: true, default: '' },
    owningCompanySnapshot: { type: String, trim: true, default: '', index: true },
    driverNameSnapshot: { type: String, trim: true, default: '' },
    sessionNumber: { type: Number, default: 1, required: true },
    dailyStatus: {
      type: String,
      enum: ['working', 'not_working', 'maintenance', 'standby'],
      required: true,
    },
    entryTime: { type: String, trim: true, default: '' },
    break1Time: { type: String, trim: true, default: '' },
    break2Time: { type: String, trim: true, default: '' },
    exitTime: { type: String, trim: true, default: '' },
    allowOvernight: { type: Boolean, default: false },
    startTime: { type: String, trim: true },
    endTime: { type: String, trim: true },
    breakMinutes: { type: Number, default: 0, required: true },
    netWorkingMinutes: { type: Number, default: null },
    isComplete: { type: Boolean, default: false, required: true },
    recordStatus: {
      type: String,
      enum: ['complete', 'incomplete', 'non_working', 'invalid'],
      default: 'incomplete',
      required: true,
    },
    validationNote: { type: String, trim: true },
    operatorName: { type: String, trim: true },
    workLocation: { type: String, trim: true },
    responsiblePerson: { type: String, trim: true },
    notes: { type: String, trim: true },
    version: { type: Number, default: 1, required: true },
  },
  { timestamps: true }
);

MachineryDailyRecordSchema.index(
  { operationalDate: 1, machineryId: 1, sessionNumber: 1 },
  { unique: true }
);

MachineryDailyRecordSchema.index(
  { machineryId: 1, operationalDate: -1, sessionNumber: 1 }
);
MachineryDailyRecordSchema.index({ operationalDate: 1, dailyStatus: 1 });
MachineryDailyRecordSchema.index({ operationalDate: 1, isComplete: 1, dailyStatus: 1 });

export const MachineryDailyRecordModel: Model<IMachineryDailyRecord> =
  mongoose.models.MachineryDailyRecord ||
  mongoose.model<IMachineryDailyRecord>(
    'MachineryDailyRecord',
    MachineryDailyRecordSchema
  );
