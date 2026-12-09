import { EquipmentBreakMode, EquipmentWorkState } from '../core/equipment-calc.ts';
import type { EquipmentOrderSnapshotItem } from '../core/equipment-fleet.ts';
import { AttendanceOverride, BreakItem, Segment } from '../core/attendance-calc.ts';
import { DateKey, HHmm } from '../core/time.ts';

export type RoleName = 'admin' | 'site_entry' | 'viewer' | 'auditor';

export type PermissionKey =
  | 'attendance.read'
  | 'attendance.write'
  | 'attendance.close'
  | 'attendance.reopen'
  | 'workers.read'
  | 'workers.write'
  | 'equipment.read'
  | 'equipment.write'
  | 'reports.export'
  | 'settings.write'
  | 'import.execute'
  | 'audit.read';

export type LifecycleState = 'active' | 'disabled' | 'archived';

export interface UserAccount {
  id: string;
  username: string;
  displayName: string;
  role: RoleName;
  passwordHash: string;
  active: boolean;
  createdAt: string;
}

export interface WorkerDocument {
  id: string;
  kind: 'id_card' | 'access_permit' | 'safety_induction' | 'custom';
  label: string;
  number: string;
  issueDate?: DateKey;
  expiryDate?: DateKey;
}

export interface WorkerStatusHistoryEntry {
  status: 'active' | 'suspended' | 'terminated' | 'resigned' | 'disabled' | 'archived';
  effectiveDate: DateKey;
  reason: string;
  byUserId: string;
  changedAt: string;
}

export interface Worker {
  id: string;
  employeeNo: string;
  fullName: string;
  nameQuality: 'verified' | 'needs_review';
  aliases: string[];
  trade: string;
  phone?: string;
  hireDate: DateKey;
  firstSeenDate?: DateKey;
  creationSource?: string;
  status: 'active' | 'suspended' | 'terminated' | 'resigned' | 'disabled' | 'archived';
  statusHistory: WorkerStatusHistoryEntry[];
  defaultGroupId?: string;
  roleFlags: { leader: boolean; safety: boolean; supervision: boolean };
  documents: WorkerDocument[];
  dormancySnoozedUntil?: DateKey;
  dormancyIgnored?: boolean;
  customFields: Record<string, string>;
  notes?: string;
  createdAt: string;
}

export interface WorkGroup {
  id: string;
  name: string;
  kind: string;
  parentId?: string;
  leaderWorkerId?: string;
  engineerName?: string;
  engineerId?: string;
  leaderMode: 'exempt' | 'member' | 'member_of_other';
  aliases: string[];
  tone: 'ok' | 'warn' | 'alert' | 'neutral';
  workAreaId?: string;
  active: boolean;
  lifecycleState?: LifecycleState;
  createdAt?: string;
}

export interface StandingAssignment {
  id: string;
  workerId: string;
  groupId: string;
  effectiveFrom: DateKey;
  effectiveTo?: DateKey;
  active: boolean;
}

export interface WorkArea {
  id: string;
  code: string;
  name: string;
  active: boolean;
  lifecycleState?: LifecycleState;
}

export interface AttendanceRecord {
  id: string;
  date: DateKey;
  workerId: string;
  status: string;
  segments: (Segment & { source?: string })[];
  breaks: BreakItem[];
  manualMinutes?: number;
  manualReason?: string;
  overrides?: AttendanceOverride[];
  groupId?: string;
  areaId?: string;
  note?: string;
  explicitNoOutAck?: boolean;
  workerSnapshotName?: string;
  workerSnapshotTrade?: string;
  groupSnapshotName?: string;
  engineerSnapshotName?: string;
  deletedAt?: string;
  deletedBy?: string;
  deleteReason?: string;
  source: 'manual' | 'roll_call' | 'smart_paste' | 'bulk' | 'import';
  version: number;
  updatedBy: string;
  updatedAt: string;
}

export interface DayGroupEngineerOverride {
  engineerName: string;
  reason?: string;
  updatedBy: string;
  updatedAt: string;
}

export interface DayLifecycle {
  date: DateKey;
  state: 'draft' | 'entered' | 'closed' | 'reopened';
  rollCallNames: string[];
  pasteHashes: string[];
  groupEngineerOverrides?: Record<string, DayGroupEngineerOverride>;
  snapshots: {
    version: number;
    createdAt: string;
    byUserId: string;
    reason?: string;
    records: AttendanceRecord[];
    workerNames?: Record<string, { fullName: string; trade: string }>;
    groupNames?: Record<string, { name: string; kind: string; engineerName?: string }>;
    groupEngineerOverrides?: Record<string, DayGroupEngineerOverride>;
  }[];
  equipmentOrderSnapshot?: EquipmentOrderSnapshotItem[];
  closedAt?: string;
  closedBy?: string;
  reopenReason?: string;
}

export interface ShiftTemplate {
  id: string;
  name: string;
  effectiveFrom: DateKey;
  start: HHmm;
  end: HHmm;
  lunchStart?: HHmm;
  lunchEnd?: HHmm;
  graceMinutes: number;
  autoLunchDeduct: boolean;
  maxMinutes: number;
  fridayStart?: HHmm;
  fridayEnd?: HHmm;
  ramadanStart?: HHmm;
  ramadanEnd?: HHmm;
  lifecycleState?: LifecycleState;
}

export interface DayTypeOverride {
  date: DateKey;
  dayType: string;
  label: string;
}

export interface Contractor {
  id: string;
  name: string;
  sortOrder?: number;
  contactName?: string;
  phone?: string;
  classification?: string;
  notes?: string;
  lifecycleState?: LifecycleState;
  createdAt?: string;
}

export interface EquipmentItem {
  id: string;
  code: string;
  name: string;
  equipmentClass: string;
  ownership: 'owned' | 'hired';
  contractorId?: string;
  groupKey?: string;
  isDaily?: boolean;
  sortOrder?: number;
  isTemporary?: boolean;
  temporaryDate?: DateKey;
  createdEffectiveDate?: DateKey;
  disabledEffectiveDate?: DateKey;
  mergedIntoId?: string;
  notes?: string;
  operatorPolicy: 'with_operator' | 'without_operator';
  defaultBreakMode: EquipmentBreakMode;
  active: boolean;
  status?: LifecycleState;
  lifecycleState?: LifecycleState;
  createdAt?: string;
}

export interface EquipmentLog {
  id: string;
  date: DateKey;
  equipmentId: string;
  workState: EquipmentWorkState;
  breakMode: EquipmentBreakMode;
  notWorkedReason?: string;
  startTime?: HHmm;
  breakStart?: HHmm;
  breakEnd?: HHmm;
  endTime?: HHmm;
  allowOvernight?: boolean;
  overrideReason?: string;
  manualMinutes?: number;
  operatorName?: string;
  areaId?: string;
  tripsCount?: number;
  notes?: string;
  daySnapshotName?: string;
  daySnapshotContractorName?: string;
  version?: number;
  updatedAt: string;
  updatedBy: string;
}

export interface AuditLogEntry {
  id: string;
  seq: number;
  timestamp: string;
  actorId: string;
  actorName: string;
  actorRole: RoleName;
  action: string;
  entity: string;
  entityId: string;
  before: unknown;
  after: unknown;
  prevHash: string;
  hash: string;
}

export interface MergeLogEntry {
  id: string;
  timestamp: string;
  entityType: 'worker' | 'group' | 'equipment';
  sourceId: string;
  targetId: string;
  reason: string;
  byUserId: string;
  snapshot: unknown;
}

export interface DomainEvent {
  id: string;
  type: string;
  timestamp: string;
  actorId: string;
  payload: unknown;
  delivered: boolean;
}

export interface ErrorLogEntry {
  id: string;
  timestamp: string;
  requestId: string;
  code: string;
  message: string;
  cause: string;
  actorId?: string;
}

export interface ReportArchiveEntry {
  id: string;
  kind:
    | 'daily_roster'
    | 'attendance_sheet'
    | 'hours_summary'
    | 'equipment_timesheet'
    | 'equipment_daily'
    | 'equipment_period'
    | 'aborted_work';
  dateOrPeriod: string;
  title: string;
  fingerprint: string;
  rowCount: number;
  verified: boolean;
  isDraft: boolean;
  version?: number;
  format?: 'xlsx' | 'pdf';
  fileName?: string;
  fileBase64?: string;
  reportModelJson?: unknown;
  errors?: string[];
  createdBy: string;
  createdAt: string;
}

export interface ImportBatch {
  id: string;
  fileName: string;
  fileSha256: string;
  layout: string;
  createdWorkerIds: string[];
  createdRecordIds: string[];
  summaryAr: string;
  rolledBack: boolean;
  createdBy: string;
  createdAt: string;
}

export interface ExtendableVocabularies {
  attendanceStatuses: { code: string; label: string; working: boolean }[];
  breakKinds: { code: string; label: string; defaultCounted: boolean }[];
  groupKinds: { code: string; label: string }[];
  notWorkedReasons?: { code: string; label: string }[];
  equipmentTypes?: { code: string; label: string }[];
  customFieldDefs: { entity: 'worker' | 'equipment' | 'contractor'; key: string; label: string }[];
}

export interface BackupHistoryEntry {
  id: string;
  fileName: string;
  format: 'json' | 'zip';
  sha256: string;
  label: string;
  createdBy: string;
  createdAt: string;
  auto?: boolean;
  sizeBytes?: number;
  summary?: {
    workers: number;
    groups: number;
    attendance: number;
    equipmentLogs: number;
  };
}

export interface SystemSettings {
  companyName: string;
  projectName: string;
  siteName: string;
  reportFooterNote: string;
  timezone: string;
  dormancyThresholdDays: number;
  permitAlertLeadDays: number;
  maxFutureDays: number;
  maxEquipmentDailyMinutes?: number;
  fleetReviewCompleted?: boolean;
  hardDeleteGraceHours: number;
  requireExplicitTimesToClose: boolean;
  autoResolveAmbiguity: boolean;
  showEmptyGroupsInReport?: boolean;
  autoBackupEnabled?: boolean;
  autoBackupIntervalHours?: number;
  lastAutoBackupAt?: string;
  employeeNoPrefix: string;
  rolePermissions: Record<RoleName, PermissionKey[]>;
  vocabularies: ExtendableVocabularies;
}

export interface DatabaseState {
  users: UserAccount[];
  revokedTokens: string[];
  settings: SystemSettings;
  workAreas: WorkArea[];
  workers: Worker[];
  groups: WorkGroup[];
  standingAssignments: StandingAssignment[];
  shiftTemplates: ShiftTemplate[];
  dayTypeOverrides: DayTypeOverride[];
  attendance: AttendanceRecord[];
  dayLifecycles: Record<DateKey, DayLifecycle>;
  contractors: Contractor[];
  equipment: EquipmentItem[];
  equipmentLogs: EquipmentLog[];
  abortedWorks: {
    id: string;
    date: DateKey;
    area: string;
    description: string;
    reason: string;
    lostHours: number;
    workersCount: number;
    createdBy: string;
    deletedAt?: string;
    deletedBy?: string;
    deleteReason?: string;
  }[];
  rejectedMatchPairs: { rawNorm: string; workerId: string }[];
  auditLogs: AuditLogEntry[];
  mergeLogs: MergeLogEntry[];
  domainEvents: DomainEvent[];
  errorLogs: ErrorLogEntry[];
  reportArchive: ReportArchiveEntry[];
  importBatches: ImportBatch[];
  backupHistory?: BackupHistoryEntry[];
}
