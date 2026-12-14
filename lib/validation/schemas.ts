import { z } from 'zod';
import { isValidDateString } from '@/lib/timezone';

export const operationalDateSchema = z
  .string()
  .refine(isValidDateString, { message: 'Invalid operational date (expected YYYY-MM-DD)' });

export const time24hSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Time must be in HH:MM 24-hour format');

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email address required').max(120),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const setupAdminSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  email: z.string().trim().email('Valid email address required').max(120),
  password: z
    .string()
    .min(10, 'Admin password must be at least 10 characters')
    .max(128),
  bootstrapPasscode: z.string().optional(),
});

// Simplified worker creation: only arabicName (Worker Name) is required; code & defaults auto-generated if omitted.
export const workerCreateSchema = z.object({
  workerCode: z.string().trim().max(40).optional().or(z.literal('')),
  arabicName: z.string().trim().min(2, 'Worker name is required').max(150),
  aliases: z.array(z.string().trim().min(1).max(150)).optional().default([]),
  englishName: z.string().trim().max(150).optional().or(z.literal('')),
  phone: z.string().trim().max(40).optional().or(z.literal('')),
  category: z.string().trim().max(80).optional().default('General'),
  status: z.enum(['active', 'inactive']).default('active'),
  registrationDate: operationalDateSchema.optional(),
  notes: z.string().trim().max(500).optional().or(z.literal('')),
});

export const workerUpdateSchema = workerCreateSchema.partial();

export const workerMergeSchema = z.object({
  sourceWorkerId: z.string().min(1),
  targetWorkerId: z.string().min(1),
});

export const attendanceCreateSchema = z.object({
  operationalDate: operationalDateSchema,
  workerId: z.string().min(1, 'Worker is required'),
  status: z.enum(['present', 'absent', 'late']),
  arrivalTime: time24hSchema.optional().or(z.literal('')),
  departureTime: time24hSchema.optional().or(z.literal('')),
  source: z.enum(['manual', 'whatsapp', 'excel']).default('manual'),
  notes: z.string().trim().max(400).optional().or(z.literal('')),
});

export const attendanceUpdateSchema = z.object({
  status: z.enum(['present', 'absent', 'late']).optional(),
  arrivalTime: time24hSchema.optional().or(z.literal('')).nullable(),
  departureTime: time24hSchema.optional().or(z.literal('')).nullable(),
  notes: z.string().trim().max(400).optional().or(z.literal('')).nullable(),
  expectedVersion: z.number().int().nonnegative().optional(),
});

export const attendanceBulkSchema = z.object({
  operationalDate: operationalDateSchema,
  source: z.enum(['manual', 'whatsapp', 'excel']),
  replaceExisting: z.boolean().optional().default(false),
  records: z
    .array(
      z.object({
        workerId: z.string().min(1),
        status: z.enum(['present', 'absent', 'late']).default('present'),
        arrivalTime: time24hSchema.optional().or(z.literal('')),
        notes: z.string().trim().max(400).optional().or(z.literal('')),
      })
    )
    .min(1, 'At least one attendance record is required')
    .max(2000),
});

// Simplified group creation: only responsiblePerson is required; name defaults to responsiblePerson.
export const distributionGroupCreateSchema = z.object({
  operationalDate: operationalDateSchema,
  name: z.string().trim().max(120).optional().or(z.literal('')),
  responsiblePerson: z.string().trim().min(1, 'Responsible engineer / supervisor is required').max(120),
  notes: z.string().trim().max(400).optional().or(z.literal('')),
});

export const distributionGroupUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  responsiblePerson: z.string().trim().min(1).max(120).optional(),
  notes: z.string().trim().max(400).optional().or(z.literal('')).nullable(),
  sortOrder: z.number().int().min(0).optional(),
});

export const distributionAssignSchema = z.object({
  operationalDate: operationalDateSchema,
  workerId: z.string().min(1),
  groupId: z.string().min(1).nullable(), // null unassigns back to undistributed
  notes: z.string().trim().max(300).optional().or(z.literal('')),
});

export const distributionBulkSchema = z.object({
  operationalDate: operationalDateSchema,
  workerIds: z.array(z.string().min(1)).min(1).max(1000),
  groupId: z.string().min(1).nullable(),
});

export const distributionPastePreviewSchema = z.object({
  action: z.literal('preview'),
  operationalDate: operationalDateSchema,
  groupId: z.string().min(1, 'Target group is required'),
  rawText: z.string().min(1, 'Paste at least one worker name or code').max(100_000),
});

export const distributionPasteCommitSchema = z.object({
  action: z.literal('commit'),
  operationalDate: operationalDateSchema,
  groupId: z.string().min(1, 'Target group is required'),
  workerIds: z.array(z.string().min(1)).min(1).max(2000),
  autoMarkPresent: z.boolean().default(true),
});

// Simplified machinery creation: only name, owningCompany, and optional driverName required.
export const machineryCreateSchema = z.object({
  machineryCode: z.string().trim().max(40).optional().or(z.literal('')),
  name: z.string().trim().min(2, 'Machinery name is required').max(150),
  owningCompany: z.string().trim().min(1, 'Owning company is required').max(150),
  driverName: z.string().trim().max(120).optional().or(z.literal('')),
  category: z.string().trim().max(80).optional().default('General'),
  plateNumber: z.string().trim().max(50).optional().or(z.literal('')),
  defaultOperatorName: z.string().trim().max(120).optional().or(z.literal('')),
  operatorWorkerId: z.string().optional().or(z.literal('')).nullable(),
  responsibleEngineer: z.string().trim().max(120).optional().or(z.literal('')),
  status: z.enum(['active', 'inactive', 'maintenance']).default('active'),
  notes: z.string().trim().max(500).optional().or(z.literal('')),
});

export const machineryUpdateSchema = machineryCreateSchema.partial();

export const machineryDailyCreateSchema = z.object({
  operationalDate: operationalDateSchema,
  machineryId: z.string().min(1),
  sessionNumber: z.number().int().min(1).max(5).default(1),
  dailyStatus: z.enum(['working', 'not_working', 'maintenance', 'standby']).default('working'),
  entryTime: time24hSchema.optional().or(z.literal('')).nullable(),
  break1Time: time24hSchema.optional().or(z.literal('')).nullable(),
  break2Time: time24hSchema.optional().or(z.literal('')).nullable(),
  exitTime: time24hSchema.optional().or(z.literal('')).nullable(),
  // Legacy compatibility fields
  startTime: time24hSchema.optional().or(z.literal('')).nullable(),
  endTime: time24hSchema.optional().or(z.literal('')).nullable(),
  breakMinutes: z.number().int().min(0).max(1440).optional(),
  allowOvernight: z.boolean().optional().default(false),
  operatorName: z.string().trim().max(120).optional().or(z.literal('')),
  workLocation: z.string().trim().max(200).optional().or(z.literal('')),
  responsiblePerson: z.string().trim().max(120).optional().or(z.literal('')),
  notes: z.string().trim().max(500).optional().or(z.literal('')),
});

export const machineryDailyUpdateSchema = machineryDailyCreateSchema
  .omit({ operationalDate: true, machineryId: true })
  .partial()
  .extend({
    expectedVersion: z.number().int().nonnegative().optional(),
  });

export const machineryDailyBatchSchema = z.object({
  operationalDate: operationalDateSchema,
  records: z
    .array(
      z.object({
        id: z.string().min(1),
        dailyStatus: z.enum(['working', 'not_working', 'maintenance', 'standby']),
        entryTime: time24hSchema.optional().or(z.literal('')).nullable(),
        break1Time: time24hSchema.optional().or(z.literal('')).nullable(),
        break2Time: time24hSchema.optional().or(z.literal('')).nullable(),
        exitTime: time24hSchema.optional().or(z.literal('')).nullable(),
        allowOvernight: z.boolean().optional().default(false),
        notes: z.string().trim().max(500).optional().or(z.literal('')).nullable(),
        expectedVersion: z.number().int().nonnegative().optional(),
      })
    )
    .min(1)
    .max(500),
});

export const timesheetGenerateSchema = z.object({
  machineryId: z.string().min(1),
  anchorDate: operationalDateSchema,
  preparedBy: z.string().trim().min(1).max(120).optional(),
});

export const timesheetUpdateSchema = z.object({
  status: z.enum(['generated', 'reviewed', 'approved']),
  reviewedBy: z.string().trim().max(120).optional(),
  approvedBy: z.string().trim().max(120).optional(),
});

export const settingsUpdateSchema = z.object({
  companyName: z.string().trim().min(2).max(150).optional(),
  projectName: z.string().trim().min(2).max(200).optional(),
  shiftName: z.string().trim().min(2).max(100).optional(),
  timezone: z.string().trim().min(2).max(80).optional(),
  workerCategories: z.array(z.string().trim().min(1).max(80)).min(1).optional(),
  machineryCategories: z.array(z.string().trim().min(1).max(80)).min(1).optional(),
  reportHeaderNote: z.string().trim().max(300).optional(),
  preparedByDefault: z.string().trim().max(120).optional(),
});

// ==========================================
// Dynamic RBAC & User Access Management
// ==========================================

export const userAccountStatusSchema = z.enum(['active', 'inactive', 'suspended']);

export const rbacCreateUserSchema = z.object({
  name: z.string().trim().min(2, 'Full name must be at least 2 characters').max(100),
  email: z.string().trim().email('Valid email address required').max(120),
  password: z
    .string()
    .min(10, 'Initial password must be at least 10 characters')
    .max(128),
  roleId: z.string().min(1, 'Assigned role is required'),
  status: userAccountStatusSchema.default('active'),
  mustResetPassword: z.boolean().optional().default(true),
  reason: z.string().trim().max(300).optional(),
});

export const rbacUpdateUserSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  email: z.string().trim().email().max(120).optional(),
  roleId: z.string().min(1).optional(),
  status: userAccountStatusSchema.optional(),
  mustResetPassword: z.boolean().optional(),
  reason: z.string().trim().max(300).optional(),
});

export const rbacOverrideItemSchema = z.object({
  permission: z.string().min(1),
  effect: z.enum(['ALLOW', 'DENY', 'INHERIT']),
  reason: z.string().trim().max(300).optional(),
});

export const rbacBatchOverridesSchema = z.object({
  overrides: z.array(rbacOverrideItemSchema).min(1).max(200),
  reason: z.string().trim().max(300).optional(),
});

export const rbacResetPasswordSchema = z.object({
  temporaryPassword: z
    .string()
    .min(10, 'Temporary password must be at least 10 characters')
    .max(128)
    .optional(),
  mustResetPassword: z.boolean().optional().default(true),
  reason: z.string().trim().max(300).optional(),
});

export const rbacCreateRoleSchema = z.object({
  name: z.string().trim().min(2, 'Role name must be at least 2 characters').max(80),
  description: z.string().trim().max(400).optional().default(''),
  permissions: z.array(z.string().min(1)).default([]),
  isActive: z.boolean().optional().default(true),
  duplicateFromRoleId: z.string().optional(),
  reason: z.string().trim().max(300).optional(),
});

export const rbacUpdateRoleSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(400).optional(),
  permissions: z.array(z.string().min(1)).optional(),
  isActive: z.boolean().optional(),
  reason: z.string().trim().max(300).optional(),
});

