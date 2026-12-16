export type WorkerStatus = 'active' | 'inactive';

export type AttendanceStatus = 'present' | 'absent' | 'late';
export type AttendanceSource = 'manual' | 'whatsapp' | 'excel';

export type MachineryPermanentStatus = 'active' | 'inactive' | 'maintenance';
export type MachineryDailyStatus = 'working' | 'not_working' | 'maintenance' | 'standby';
export type MachineryRecordStatus = 'complete' | 'incomplete' | 'non_working' | 'invalid';

export type TimesheetStatus = 'generated' | 'reviewed' | 'approved';

export type ReportType =
  | 'daily_attendance'
  | 'daily_distribution'
  | 'undistributed_workers'
  | 'daily_machinery'
  | 'weekly_timesheet'
  | 'machinery_hours_summary'
  | 'daily_operational_summary'
  | 'machinery_history';

export type ReportFormat = 'xlsx' | 'pdf';

export type ReportIssueSeverity = 'blocking' | 'warning' | 'info';

export type AttendanceStatusFilter = 'all' | 'present' | 'late' | 'absent';
export type DistributionStatusFilter =
  | 'all'
  | 'distributed'
  | 'undistributed'
  | 'absent'
  | 'conflict';

export type ValidationSeverity = 'error' | 'warning' | 'info' | 'resolved';

export type SyncStatus =
  | 'saved'
  | 'saving'
  | 'offline_draft'
  | 'sync_pending'
  | 'sync_conflict'
  | 'save_failed';

export interface ValidationIssue {
  id: string;
  module: 'workers' | 'attendance' | 'distribution' | 'machinery' | 'timesheets';
  severity: ValidationSeverity;
  title: string;
  description: string;
  relatedRecordId?: string;
  relatedLabel?: string;
  suggestedResolution: string;
  actionHref?: string;
}

export type UserAccountStatus = 'active' | 'inactive' | 'suspended';

export interface UserSession {
  userId: string;
  email: string;
  name: string;
  role: 'admin' | 'operator';
  roleId?: string;
  roleSlug?: string;
  roleName?: string;
  status?: UserAccountStatus;
  authorizationVersion?: number;
  sessionVersion?: number;
  mustResetPassword?: boolean;
  authTime?: number;
  sessionExpiresAt?: number;
}

export interface RoleDTO {
  _id: string;
  name: string;
  slug: string;
  description: string;
  permissions: string[];
  isSystemRole: boolean;
  isProtected: boolean;
  isActive: boolean;
  assignedUsersCount?: number;
  enabledPermissionsCount?: number;
  createdBy?: string | null;
  updatedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UserPermissionOverrideDTO {
  _id?: string;
  userId: string;
  permission: string;
  effect: 'ALLOW' | 'DENY';
  reason: string;
  grantedBy: string;
  updatedAt?: string;
}

export interface EffectivePermissionEntryDTO {
  permission: string;
  granted: boolean;
  source: 'super_admin_policy' | 'role_inherited' | 'user_allow' | 'user_deny' | 'not_granted';
  inheritedFromRole: boolean;
  overrideEffect: 'ALLOW' | 'DENY' | null;
  overrideReason?: string;
}

export interface ManagedUserDTO {
  _id: string;
  name: string;
  email: string;
  role: 'admin' | 'operator';
  roleId: string;
  roleName: string;
  roleSlug: string;
  isSuperAdmin: boolean;
  isActive: boolean;
  status: UserAccountStatus;
  authorizationVersion: number;
  mustResetPassword: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
  updatedAt: string;
  overridesCount?: number;
}

export interface WorkerDTO {
  _id: string;
  workerCode: string;
  arabicName: string;
  aliases: string[];
  englishName?: string;
  phone?: string;
  category: string;
  status: WorkerStatus;
  registrationDate: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceRecordDTO {
  _id: string;
  operationalDate: string;
  workerId: string;
  workerNameSnapshot?: string;
  worker?: WorkerDTO;
  status: AttendanceStatus;
  arrivalTime?: string;
  departureTime?: string;
  source: AttendanceSource;
  notes?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface DistributionGroupDTO {
  _id: string;
  operationalDate: string;
  name: string;
  responsiblePerson: string;
  notes?: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface DistributionAssignmentDTO {
  _id: string;
  operationalDate: string;
  workerId: string;
  workerNameSnapshot?: string;
  groupId: string;
  worker?: WorkerDTO;
  notes?: string;
  assignedAt: string;
}

export interface MachineryDTO {
  _id: string;
  machineryCode: string;
  name: string;
  owningCompany: string;
  driverName?: string;
  category?: string;
  plateNumber?: string;
  defaultOperatorName?: string;
  operatorWorkerId?: string;
  responsibleEngineer?: string;
  status: MachineryPermanentStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MachineryDailyRecordDTO {
  _id: string;
  operationalDate: string;
  machineryId: string;
  machinery?: MachineryDTO;
  machineryNameSnapshot: string;
  owningCompanySnapshot: string;
  driverNameSnapshot: string;
  sessionNumber: number;
  dailyStatus: MachineryDailyStatus;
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
  recordStatus: MachineryRecordStatus;
  validationNote?: string;
  operatorName?: string;
  workLocation?: string;
  responsiblePerson?: string;
  notes?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface MachineryTimesheetDTO {
  _id: string;
  timesheetCode: string;
  machineryId: string;
  machineryCode: string;
  machineryName: string;
  owningCompany: string;
  operatorName: string;
  responsibleEngineer: string;
  weekStartDate: string;
  weekEndDate: string;
  status: TimesheetStatus;
  totalWorkingMinutes: number;
  incompleteDaysCount: number;
  preparedBy: string;
  reviewedBy?: string;
  approvedBy?: string;
  generatedAt: string;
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
}

export interface ApplicationSettingsDTO {
  _id?: string;
  companyName: string;
  projectName: string;
  shiftName: string;
  timezone: string;
  workerCategories: string[];
  machineryCategories: string[];
  reportHeaderNote: string;
  preparedByDefault: string;
}

export type GlobalSearchCategory =
  | 'workers'
  | 'machinery'
  | 'attendance'
  | 'distribution'
  | 'machinery_records';

export interface GlobalSearchResultItemDTO {
  id: string;
  category: GlobalSearchCategory;
  title: string;
  subtitle: string;
  identifier?: string;
  operationalDate?: string;
  statusLabel?: string;
  href: string;
  score: number;
}

export interface GlobalSearchResponseDTO {
  query: string;
  normalizedQuery: string;
  allowedCategories: GlobalSearchCategory[];
  totalCount: number;
  groups: Record<GlobalSearchCategory, GlobalSearchResultItemDTO[]>;
}

export type SavedFilterModuleType =
  | 'workers'
  | 'attendance'
  | 'distribution'
  | 'machinery'
  | 'activity_log'
  | 'calendar';

export interface SavedFilterDTO {
  _id: string;
  ownerUserId: string;
  name: string;
  module: SavedFilterModuleType;
  config: Record<string, unknown>;
  isFavorite: boolean;
  warnings?: string[];
  createdAt: string;
  updatedAt: string;
}

export type ActivityNotificationCategoryDTO =
  | 'machinery'
  | 'attendance'
  | 'distribution'
  | 'timesheets'
  | 'workers'
  | 'system';

export interface ActivityNotificationDTO {
  _id: string;
  type: string;
  category: ActivityNotificationCategoryDTO;
  title: string;
  description: string;
  priority: 'high' | 'medium' | 'low';
  relatedEntityType: string;
  relatedEntityId?: string;
  operationalDate?: string;
  actionHref: string;
  isRead: boolean;
  readAt?: string | null;
  isDismissed: boolean;
  relatedRecordMissing?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type CalendarViewMode = 'month' | 'week' | 'day' | 'agenda';

export type CalendarCategoryFilter =
  | 'attendance'
  | 'distribution'
  | 'machinery'
  | 'incomplete'
  | 'review';

export interface CalendarDaySummaryDTO {
  date: string;
  hasAnyActivityRecord: boolean;
  attendance: {
    totalRecorded: number;
    present: number;
    late: number;
    absent: number;
  } | null;
  distribution: {
    groupCount: number;
    assignedCount: number;
    undistributedCount: number | null;
  } | null;
  machinery: {
    totalLogged: number;
    workingCount: number;
    incompleteCount: number;
    nonWorkingCount: number;
    totalWorkingMinutes: number;
  } | null;
  review: {
    timesheetCount: number;
    generatedCount: number;
    reviewedCount: number;
    approvedCount: number;
    needsReviewCount: number;
  } | null;
  incompleteTotal: number;
  requiresReview: boolean;
  matchesFilters: boolean;
}

export interface CalendarDayDetailsDTO {
  date: string;
  permissions: {
    attendance: boolean;
    distribution: boolean;
    machinery: boolean;
    timesheets: boolean;
  };
  summary: CalendarDaySummaryDTO;
  attendanceRecords: Array<{
    _id: string;
    workerId: string;
    workerCode: string;
    arabicName: string;
    status: AttendanceStatus;
    arrivalTime?: string;
    source: AttendanceSource;
    href: string;
  }>;
  distributionGroups: Array<{
    _id: string;
    name: string;
    responsiblePerson: string;
    assignedCount: number;
    href: string;
  }>;
  undistributedWorkers: Array<{
    workerId: string;
    workerCode: string;
    arabicName: string;
    href: string;
  }>;
  machineryRecords: Array<{
    _id: string;
    machineryId: string;
    machineryCode: string;
    machineryName: string;
    owningCompany: string;
    dailyStatus: MachineryDailyStatus;
    isComplete: boolean;
    netWorkingMinutes: number | null;
    entryTime?: string;
    exitTime?: string;
    validationNote?: string;
    href: string;
    historyHref: string;
  }>;
  exceptions: Array<{
    id: string;
    module: string;
    severity: 'error' | 'warning';
    title: string;
    description: string;
    href: string;
  }>;
  timesheets: Array<{
    _id: string;
    timesheetCode: string;
    machineryId: string;
    machineryName: string;
    status: TimesheetStatus;
    weekStartDate: string;
    weekEndDate: string;
    incompleteDaysCount: number;
    href: string;
  }>;
}

export interface CalendarAgendaDayDTO {
  date: string;
  summary: CalendarDaySummaryDTO;
  highlights: Array<{
    id: string;
    category: 'attendance' | 'distribution' | 'machinery' | 'incomplete' | 'review';
    title: string;
    description: string;
    timestamp?: string;
    href: string;
  }>;
}

