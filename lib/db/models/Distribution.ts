import mongoose, { Schema, Document, Model, Types } from 'mongoose';

export interface IDistributionGroup extends Document {
  operationalDate: string;
  name: string;
  responsiblePerson: string;
  notes?: string;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const DistributionGroupSchema = new Schema<IDistributionGroup>(
  {
    operationalDate: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true },
    responsiblePerson: { type: String, required: true, trim: true },
    notes: { type: String, trim: true },
    sortOrder: { type: Number, default: 0, required: true },
  },
  { timestamps: true }
);

DistributionGroupSchema.index({ operationalDate: 1, sortOrder: 1 });

export const DistributionGroupModel: Model<IDistributionGroup> =
  mongoose.models.DistributionGroup ||
  mongoose.model<IDistributionGroup>('DistributionGroup', DistributionGroupSchema);

export interface IDistributionAssignment extends Document {
  operationalDate: string;
  workerId: Types.ObjectId;
  workerNameSnapshot?: string;
  groupId: Types.ObjectId;
  notes?: string;
  assignedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const DistributionAssignmentSchema = new Schema<IDistributionAssignment>(
  {
    operationalDate: { type: String, required: true, index: true },
    workerId: { type: Schema.Types.ObjectId, ref: 'Worker', required: true },
    workerNameSnapshot: { type: String, trim: true, default: '' },
    groupId: {
      type: Schema.Types.ObjectId,
      ref: 'DistributionGroup',
      required: true,
      index: true,
    },
    notes: { type: String, trim: true },
    assignedAt: { type: Date, default: () => new Date(), required: true },
  },
  { timestamps: true }
);

// Enforces strictly one active distribution assignment per worker per operational date
DistributionAssignmentSchema.index({ operationalDate: 1, workerId: 1 }, { unique: true });

export const DistributionAssignmentModel: Model<IDistributionAssignment> =
  mongoose.models.DistributionAssignment ||
  mongoose.model<IDistributionAssignment>(
    'DistributionAssignment',
    DistributionAssignmentSchema
  );
