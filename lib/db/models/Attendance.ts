import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export interface IAttendance extends Document {
  operationalDate: string;
  workerId: Types.ObjectId;
  workerNameSnapshot?: string;
  status: 'present' | 'absent' | 'late';
  arrivalTime?: string;
  departureTime?: string;
  source: 'manual' | 'whatsapp' | 'excel';
  notes?: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const AttendanceSchema = new Schema<IAttendance>(
  {
    operationalDate: { type: String, required: true, index: true },
    workerId: { type: Schema.Types.ObjectId, ref: 'Worker', required: true, index: true },
    workerNameSnapshot: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: ['present', 'absent', 'late'],
      required: true,
      index: true,
    },
    arrivalTime: { type: String, trim: true },
    departureTime: { type: String, trim: true },
    source: {
      type: String,
      enum: ['manual', 'whatsapp', 'excel'],
      default: 'manual',
      required: true,
    },
    notes: { type: String, trim: true },
    version: { type: Number, default: 1, required: true },
  },
  { timestamps: true }
);

// Enforces strictly one attendance record per worker per operational date
AttendanceSchema.index({ operationalDate: 1, workerId: 1 }, { unique: true });
AttendanceSchema.index({ operationalDate: 1, status: 1 });

export const AttendanceModel: Model<IAttendance> =
  mongoose.models.Attendance || mongoose.model<IAttendance>('Attendance', AttendanceSchema);
