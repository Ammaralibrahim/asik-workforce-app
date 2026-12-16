import { z } from 'zod';
import { isValidDateString } from '@/lib/timezone';
import type { SavedFilterModule } from '@/lib/db/models/SavedFilter';

export const SAVED_FILTER_MODULES = [
  'workers',
  'attendance',
  'distribution',
  'machinery',
  'activity_log',
  'calendar',
] as const;

export const savedFilterModuleSchema = z.enum(SAVED_FILTER_MODULES);

const optionalBoundedString = (max = 120) =>
  z.string().trim().max(max).optional();

const optionalDateStr = z
  .string()
  .trim()
  .refine((v) => v === '' || isValidDateString(v), {
    message: 'Invalid date format (expected YYYY-MM-DD)',
  })
  .optional();

export const workersFilterConfigSchema = z
  .object({
    search: optionalBoundedString(100),
    category: optionalBoundedString(80),
    status: z.enum(['all', 'active', 'inactive']).optional(),
  })
  .strict();

export const attendanceFilterConfigSchema = z
  .object({
    search: optionalBoundedString(100),
    status: z.enum(['all', 'present', 'late', 'absent']).optional(),
    dateMode: z.enum(['active', 'fixed', 'today']).optional(),
    fixedDate: optionalDateStr,
  })
  .strict();

export const distributionFilterConfigSchema = z
  .object({
    search: optionalBoundedString(100),
    dateMode: z.enum(['active', 'fixed', 'today']).optional(),
    fixedDate: optionalDateStr,
  })
  .strict();

export const machineryFilterConfigSchema = z
  .object({
    tab: z.enum(['daily', 'weekly', 'registry']).optional(),
    search: optionalBoundedString(100),
    company: optionalBoundedString(120),
    status: z
      .enum(['all', 'working', 'not_working', 'maintenance', 'standby', 'incomplete'])
      .optional(),
    registrySearch: optionalBoundedString(100),
    registryCompany: optionalBoundedString(120),
    weeklyCompany: optionalBoundedString(120),
    weeklyMachine: optionalBoundedString(64),
    dateMode: z.enum(['active', 'fixed', 'today']).optional(),
    fixedDate: optionalDateStr,
  })
  .strict();

export const activityLogFilterConfigSchema = z
  .object({
    search: optionalBoundedString(100),
    entityType: optionalBoundedString(60),
    module: optionalBoundedString(60),
    userId: optionalBoundedString(64),
    roleName: optionalBoundedString(80),
    actionType: optionalBoundedString(80),
    startDate: optionalDateStr,
    endDate: optionalDateStr,
  })
  .strict();

export const calendarFilterConfigSchema = z
  .object({
    view: z.enum(['month', 'week', 'day', 'agenda']).optional(),
    categories: z
      .array(
        z.enum(['attendance', 'distribution', 'machinery', 'incomplete', 'review'])
      )
      .max(5)
      .optional(),
    incompleteOnly: z.boolean().optional(),
    reviewOnly: z.boolean().optional(),
  })
  .strict();

const CONFIG_SCHEMA_BY_MODULE: Record<SavedFilterModule, z.ZodTypeAny> = {
  workers: workersFilterConfigSchema,
  attendance: attendanceFilterConfigSchema,
  distribution: distributionFilterConfigSchema,
  machinery: machineryFilterConfigSchema,
  activity_log: activityLogFilterConfigSchema,
  calendar: calendarFilterConfigSchema,
};

function containsMongoOperators(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => containsMongoOperators(item));
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k.startsWith('$') || k.includes('.')) return true;
    if (containsMongoOperators(v)) return true;
  }
  return false;
}

export function validateSavedFilterConfig(
  module: SavedFilterModule,
  rawConfig: unknown
): { ok: true; config: Record<string, unknown> } | { ok: false; error: string } {
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    return { ok: false, error: 'Filter configuration must be a JSON object.' };
  }
  if (containsMongoOperators(rawConfig)) {
    return {
      ok: false,
      error: 'Unsupported query operator keys are prohibited in saved filter configs.',
    };
  }
  const schema = CONFIG_SCHEMA_BY_MODULE[module];
  const parsed = schema.safeParse(rawConfig);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      error: `Invalid ${module} filter configuration: ${first?.message || 'unsupported condition'}`,
    };
  }
  return { ok: true, config: parsed.data as Record<string, unknown> };
}

/**
 * Safely inspects a stored filter config when reading it back so obsolete fields
 * or invalid values are flagged explicitly instead of silently misbehaving.
 */
export function inspectStoredFilterConfig(
  module: SavedFilterModule,
  storedConfig: unknown
): { config: Record<string, unknown>; warnings: string[] } {
  if (!storedConfig || typeof storedConfig !== 'object' || Array.isArray(storedConfig)) {
    return { config: {}, warnings: ['Saved filter configuration format is obsolete.'] };
  }
  if (containsMongoOperators(storedConfig)) {
    return { config: {}, warnings: ['Saved filter contained unsupported operators and was sanitized.'] };
  }
  const schema = CONFIG_SCHEMA_BY_MODULE[module];
  const parsed = schema.safeParse(storedConfig);
  if (parsed.success) {
    return { config: parsed.data as Record<string, unknown>, warnings: [] };
  }
  return {
    config: {},
    warnings: parsed.error.issues.map(
      (issue) => `Obsolete filter condition (${issue.path.join('.') || 'config'}): ${issue.message}`
    ),
  };
}

export const savedFilterCreateSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Filter name must be at least 2 characters')
    .max(80, 'Filter name cannot exceed 80 characters'),
  module: savedFilterModuleSchema,
  config: z.record(z.string(), z.unknown()),
  isFavorite: z.boolean().optional().default(false),
});

export const savedFilterUpdateSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Filter name must be at least 2 characters')
    .max(80, 'Filter name cannot exceed 80 characters')
    .optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  isFavorite: z.boolean().optional(),
});

export const MODULE_REQUIRED_PERMISSIONS: Record<SavedFilterModule, string[]> = {
  workers: ['workforce.workers.view'],
  attendance: ['workforce.attendance.view'],
  distribution: ['workforce.distribution.view'],
  machinery: [
    'machinery.daily.view',
    'machinery.fleet.view',
    'machinery.timesheets.view',
  ],
  activity_log: ['audit.logs.view'],
  calendar: [
    'dashboard.overview.view',
    'workforce.attendance.view',
    'workforce.distribution.view',
    'machinery.daily.view',
    'machinery.timesheets.view',
  ],
};
