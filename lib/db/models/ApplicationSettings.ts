import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IApplicationSettings extends Document {
  singletonKey: string;
  companyName: string;
  projectName: string;
  shiftName: string;
  timezone: string;
  workerCategories: string[];
  machineryCategories: string[];
  reportHeaderNote: string;
  preparedByDefault: string;
  updatedAt: Date;
}

const ApplicationSettingsSchema = new Schema<IApplicationSettings>(
  {
    singletonKey: { type: String, default: 'asik_t2_morning', unique: true },
    companyName: {
      type: String,
      default: 'ASIK Engineering Construction',
      required: true,
    },
    projectName: {
      type: String,
      default: 'Damascus International Airport — Terminal 2',
      required: true,
    },
    shiftName: {
      type: String,
      default: 'Morning T2 Shift',
      required: true,
    },
    timezone: {
      type: String,
      default: 'Asia/Damascus',
      required: true,
    },
    workerCategories: {
      type: [String],
      default: [
        'Site Engineer',
        'Foreman',
        'Steel Fixer',
        'Carpenter',
        'Mason',
        'Electrician',
        'Plumber',
        'Equipment Operator',
        'General Laborer',
        'Safety Officer',
        'Surveyor',
      ],
    },
    machineryCategories: {
      type: [String],
      default: [
        'Excavator',
        'Loader',
        'Crane',
        'Dump Truck',
        'Concrete Mixer',
        'Roller / Compactor',
        'Forklift',
        'Generator',
        'Water Tanker',
        'Bobcat / Skid Steer',
      ],
    },
    reportHeaderNote: {
      type: String,
      default: 'Morning T2 Operational Record — Official Internal Document',
    },
    preparedByDefault: {
      type: String,
      default: 'T2 Operations Office',
    },
  },
  { timestamps: true }
);

export const ApplicationSettingsModel: Model<IApplicationSettings> =
  mongoose.models.ApplicationSettings ||
  mongoose.model<IApplicationSettings>(
    'ApplicationSettings',
    ApplicationSettingsSchema
  );
