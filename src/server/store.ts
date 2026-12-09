import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import {
  DEFAULT_NOT_WORKED_REASONS,
  EXTRACTED_CONTRACTOR_SEED,
  EXTRACTED_EQUIPMENT_SEED,
} from '../core/equipment-fleet.ts';
import {
  BackupHistoryEntry,
  Contractor,
  DatabaseState,
  EquipmentItem,
  PermissionKey,
  RoleName,
} from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'asik_workforce_db.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

export const DEFAULT_EQUIPMENT_TYPES: { code: string; label: string }[] = [
  { code: 'تركس (جرافة)', label: 'تركس (جرافة)' },
  { code: 'رافعة', label: 'رافعة' },
  { code: 'مدحلة', label: 'مدحلة' },
  { code: 'بوب كات', label: 'بوب كات' },
  { code: 'حفارة صغيرة', label: 'حفارة صغيرة' },
  { code: 'حفارة لودر (GCB)', label: 'حفارة لودر (GCB)' },
  { code: 'كرايدر (ممهدة طرق)', label: 'كرايدر (ممهدة طرق)' },
  { code: 'مدحلة صغيرة', label: 'مدحلة صغيرة' },
  { code: 'صهريج', label: 'صهريج' },
];

function buildExtractedSeedRecords(now: string): {
  contractors: Contractor[];
  equipment: EquipmentItem[];
} {
  const contractors: Contractor[] = EXTRACTED_CONTRACTOR_SEED.map((c) => ({
    id: c.id,
    name: c.name,
    sortOrder: c.sortOrder,
    lifecycleState: 'active',
    createdAt: now,
  }));

  const equipment: EquipmentItem[] = EXTRACTED_EQUIPMENT_SEED.map((e) => ({
    id: e.id,
    code: e.code ?? '',
    name: e.name,
    equipmentClass: e.equipmentClass,
    ownership: 'hired',
    contractorId: e.contractorId,
    groupKey: e.groupKey,
    isDaily: true,
    sortOrder: e.sortOrder,
    isTemporary: false,
    operatorPolicy: 'with_operator',
    defaultBreakMode: 'taken',
    active: true,
    status: 'active',
    lifecycleState: 'active',
    createdAt: now,
  }));

  return { contractors, equipment };
}

export const DEFAULT_ROLE_PERMISSIONS: Record<RoleName, PermissionKey[]> = {
  admin: [
    'attendance.read',
    'attendance.write',
    'attendance.close',
    'attendance.reopen',
    'workers.read',
    'workers.write',
    'equipment.read',
    'equipment.write',
    'reports.export',
    'settings.write',
    'import.execute',
    'audit.read',
  ],
  site_entry: [
    'attendance.read',
    'attendance.write',
    'attendance.close',
    'workers.read',
    'workers.write',
    'equipment.read',
    'equipment.write',
    'reports.export',
  ],
  viewer: ['attendance.read', 'workers.read', 'equipment.read', 'reports.export'],
  auditor: [
    'attendance.read',
    'workers.read',
    'equipment.read',
    'reports.export',
    'audit.read',
  ],
};

export function createInitialDatabase(): DatabaseState {
  const now = new Date().toISOString();
  const seededFleet = buildExtractedSeedRecords(now);
  return {
    users: [],
    revokedTokens: [],
    settings: {
      companyName: 'ASIK ENGINEERING CONSTRUCTION',
      projectName: 'مطار دمشق الدولي — الصالة الثانية (T2)',
      siteName: 'موقع التوسعة والتجهيز T2',
      reportFooterNote: 'وثيقة صادرة عن نظام ASIK Workforce — تخضع للمراجعة الداخلية',
      timezone: 'Asia/Damascus',
      dormancyThresholdDays: 7,
      permitAlertLeadDays: 14,
      maxFutureDays: 3,
      maxEquipmentDailyMinutes: 840,
      fleetReviewCompleted: false,
      hardDeleteGraceHours: 24,
      requireExplicitTimesToClose: false,
      autoResolveAmbiguity: false,
      showEmptyGroupsInReport: false,
      autoBackupEnabled: true,
      autoBackupIntervalHours: 24,
      employeeNoPrefix: 'ASIK-',
      rolePermissions: DEFAULT_ROLE_PERMISSIONS,
      vocabularies: {
        attendanceStatuses: [
          { code: 'present', label: 'حاضر', working: true },
          { code: 'absent', label: 'غائب', working: false },
          { code: 'leave_approved', label: 'إجازة مأذونة', working: false },
          { code: 'leave_special', label: 'إجازة خاصة', working: false },
          { code: 'sick', label: 'إجازة مرضية', working: false },
          { code: 'rest_day', label: 'عطلة أسبوعية', working: false },
          { code: 'holiday', label: 'عطلة رسمية', working: false },
          { code: 'stopped_by_client', label: 'توقف بأمر الجهة', working: false },
        ],
        breakKinds: [
          { code: 'lunch', label: 'غداء', defaultCounted: false },
          { code: 'prayer', label: 'صلاة', defaultCounted: true },
          { code: 'power_cut', label: 'انقطاع كهرباء', defaultCounted: true },
          { code: 'client_stop', label: 'توقف أمني / مطار', defaultCounted: true },
          { code: 'other', label: 'أخرى', defaultCounted: false },
        ],
        groupKinds: [
          { code: 'foreman', label: 'رئيس ورشة / مراقب' },
          { code: 'engineer', label: 'مهندس موقع' },
          { code: 'workshop', label: 'ورشة (قص / لحام)' },
          { code: 'safety', label: 'سلامة مهنية' },
          { code: 'mobile', label: 'فرقة متحركة' },
          { code: 'service', label: 'خدمات' },
          { code: 'location', label: 'منطقة عمل' },
        ],
        notWorkedReasons: [...DEFAULT_NOT_WORKED_REASONS],
        equipmentTypes: [...DEFAULT_EQUIPMENT_TYPES],
        customFieldDefs: [],
      },
    },
    workAreas: [
      { id: 'area-t2-main', code: 'T2-MAIN', name: 'الصالة الرئيسية T2', active: true, lifecycleState: 'active' },
      { id: 'area-t2-apron', code: 'T2-APRON', name: 'ساحة الوقوف والممرات', active: true, lifecycleState: 'active' },
      { id: 'area-workshop', code: 'T2-WS', name: 'ورشة القص واللحام', active: true, lifecycleState: 'active' },
    ],
    workers: [],
    groups: [
      {
        id: 'grp-safety',
        name: 'فريق السلامة المهنية',
        kind: 'safety',
        leaderMode: 'exempt',
        aliases: ['السلامة', 'السيفتي'],
        tone: 'ok',
        active: true,
        lifecycleState: 'active',
        createdAt: now,
      },
      {
        id: 'grp-workshop',
        name: 'ورشة القص واللحام',
        kind: 'workshop',
        leaderMode: 'member',
        aliases: ['الورشة', 'اللحام'],
        tone: 'neutral',
        workAreaId: 'area-workshop',
        active: true,
        lifecycleState: 'active',
        createdAt: now,
      },
    ],
    standingAssignments: [],
    shiftTemplates: [
      {
        id: 'shift-default',
        name: 'الوردية الصباحية القياسية',
        effectiveFrom: '2025-01-01',
        start: '07:00',
        end: '16:00',
        lunchStart: '12:00',
        lunchEnd: '13:00',
        graceMinutes: 15,
        autoLunchDeduct: true,
        maxMinutes: 720,
        fridayStart: '07:00',
        fridayEnd: '15:00',
        ramadanStart: '08:00',
        ramadanEnd: '14:30',
        lifecycleState: 'active',
      },
    ],
    dayTypeOverrides: [],
    attendance: [],
    dayLifecycles: {},
    contractors: seededFleet.contractors,
    equipment: seededFleet.equipment,
    equipmentLogs: [],
    abortedWorks: [],
    rejectedMatchPairs: [],
    auditLogs: [],
    mergeLogs: [],
    domainEvents: [],
    errorLogs: [],
    reportArchive: [],
    importBatches: [],
  };
}

let cachedDb: DatabaseState | null = null;

/**
 * Ensures operational structures exist while leaving any legacy JSON fields untouched on disk.
 */
export function migrateDatabaseShape(db: DatabaseState): DatabaseState {
  const fresh = createInitialDatabase();
  db.users ??= [];
  db.revokedTokens ??= [];
  db.workAreas ??= fresh.workAreas;
  db.workers ??= [];
  db.groups ??= fresh.groups;
  db.standingAssignments ??= [];
  db.shiftTemplates ??= fresh.shiftTemplates;
  db.dayTypeOverrides ??= [];
  db.attendance ??= [];
  db.dayLifecycles ??= {};
  db.contractors ??= [];
  db.equipment ??= [];
  db.equipmentLogs ??= [];
  db.abortedWorks ??= [];
  db.rejectedMatchPairs ??= [];
  db.auditLogs ??= [];
  db.mergeLogs ??= [];
  db.domainEvents ??= [];
  db.errorLogs ??= [];
  db.reportArchive ??= [];
  db.importBatches ??= [];
  db.backupHistory ??= [];
  db.settings ??= fresh.settings;
  db.settings.vocabularies ??= fresh.settings.vocabularies;
  db.settings.vocabularies.notWorkedReasons ??= [...DEFAULT_NOT_WORKED_REASONS];
  db.settings.vocabularies.equipmentTypes ??= [...DEFAULT_EQUIPMENT_TYPES];
  db.settings.maxFutureDays ??= 3;
  db.settings.maxEquipmentDailyMinutes ??= 840;
  db.settings.hardDeleteGraceHours ??= 24;
  db.settings.showEmptyGroupsInReport ??= false;
  db.settings.autoBackupEnabled ??= true;
  db.settings.autoBackupIntervalHours ??= 24;
  db.settings.rolePermissions ??= { ...DEFAULT_ROLE_PERMISSIONS };

  for (const w of db.workers) {
    w.firstSeenDate ??= w.hireDate;
    w.creationSource ??= 'قاعدة البيانات';
  }

  // Seed extracted fleet if database has no contractors/equipment yet
  if (db.contractors.length === 0 && db.equipment.length === 0) {
    db.contractors = fresh.contractors;
    db.equipment = fresh.equipment;
    db.settings.fleetReviewCompleted ??= false;
  } else {
    db.settings.fleetReviewCompleted ??= true;
  }

  // Normalize equipment items fields
  db.contractors.forEach((c, idx) => {
    c.sortOrder ??= idx + 1;
    c.lifecycleState ??= 'active';
  });
  db.equipment.forEach((e, idx) => {
    e.sortOrder ??= idx + 1;
    e.isDaily ??= !e.isTemporary;
    e.groupKey ??= e.contractorId ?? 'unassigned';
    e.status ??= e.lifecycleState ?? (e.active === false ? 'disabled' : 'active');
    e.lifecycleState ??= e.status;
  });

  // Deduplicate equipmentLogs by {date, equipmentId} keeping latest
  const dedupMap = new Map<string, DatabaseState['equipmentLogs'][number]>();
  for (const log of db.equipmentLogs) {
    const key = `${log.date}::${log.equipmentId}`;
    const prev = dedupMap.get(key);
    if (!prev || (log.updatedAt ?? '') >= (prev.updatedAt ?? '')) {
      dedupMap.set(key, log);
    }
  }
  db.equipmentLogs = Array.from(dedupMap.values());

  const activePermsSet = new Set<PermissionKey>(DEFAULT_ROLE_PERMISSIONS.admin);
  for (const r of Object.keys(DEFAULT_ROLE_PERMISSIONS) as RoleName[]) {
    const existing = (db.settings.rolePermissions[r] ?? []).filter((p) => activePermsSet.has(p));
    const merged = new Set<PermissionKey>([...existing, ...DEFAULT_ROLE_PERMISSIONS[r]]);
    db.settings.rolePermissions[r] = Array.from(merged);
  }
  return db;
}

export function loadDatabase(): DatabaseState {
  if (cachedDb) return cachedDb;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    const init = createInitialDatabase();
    saveDatabase(init);
    return init;
  }
  const raw = fs.readFileSync(DB_FILE, 'utf-8');
  cachedDb = migrateDatabaseShape(JSON.parse(raw) as DatabaseState);
  return cachedDb;
}

export function saveDatabase(db: DatabaseState): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DB_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
  fs.renameSync(tmpFile, DB_FILE);
  cachedDb = db;
}

export function createBackupSnapshot(
  db: DatabaseState,
  label: string,
  opts?: { createdBy?: string; auto?: boolean; format?: 'json' | 'zip' }
): { fileName: string; sha256: string; sizeBytes: number; entry: BackupHistoryEntry } {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `asik_backup_${stamp}_${safeLabel}.json`;
  const target = path.join(BACKUP_DIR, fileName);
  const content = JSON.stringify(db, null, 2);
  fs.writeFileSync(target, content, 'utf-8');
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  const sizeBytes = Buffer.byteLength(content, 'utf-8');

  const entry: BackupHistoryEntry = {
    id: crypto.randomUUID(),
    fileName,
    format: opts?.format ?? 'json',
    sha256,
    label,
    createdBy: opts?.createdBy ?? label,
    createdAt: new Date().toISOString(),
    auto: Boolean(opts?.auto),
    sizeBytes,
    summary: {
      workers: db.workers.length,
      groups: db.groups.length,
      attendance: db.attendance.filter((a) => !a.deletedAt).length,
      equipmentLogs: db.equipmentLogs.length,
    },
  };
  db.backupHistory ??= [];
  db.backupHistory.push(entry);
  if (db.backupHistory.length > 60) {
    db.backupHistory = db.backupHistory.slice(-60);
  }
  if (opts?.auto) {
    db.settings.lastAutoBackupAt = entry.createdAt;
  }
  return { fileName, sha256, sizeBytes, entry };
}

export async function createBackupZipBuffer(db: DatabaseState, createdBy: string): Promise<{
  fileName: string;
  buffer: Buffer;
  sha256: string;
}> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `asik_backup_${stamp}.zip`;
  const dbJson = JSON.stringify(db, null, 2);
  const sha256 = crypto.createHash('sha256').update(dbJson).digest('hex');
  const manifest = {
    app: 'ASIK Workforce',
    exportedAt: new Date().toISOString(),
    createdBy,
    dbSha256: sha256,
    counts: {
      workers: db.workers.length,
      groups: db.groups.length,
      attendance: db.attendance.length,
      equipment: db.equipment.length,
      equipmentLogs: db.equipmentLogs.length,
      days: Object.keys(db.dayLifecycles).length,
    },
  };

  const zip = new JSZip();
  zip.file('asik_workforce_db.json', dbJson);
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { fileName, buffer, sha256 };
}

export function maybeRunAutoDailyBackup(db: DatabaseState): BackupHistoryEntry | null {
  if (db.settings.autoBackupEnabled === false) return null;
  const intervalHours = Math.max(1, Number(db.settings.autoBackupIntervalHours ?? 24));
  const lastAt = db.settings.lastAutoBackupAt;
  if (lastAt) {
    const elapsedMs = Date.now() - new Date(lastAt).getTime();
    if (elapsedMs < intervalHours * 3600 * 1000) {
      return null;
    }
  }
  const snap = createBackupSnapshot(db, 'auto_daily', { createdBy: 'النظام (نسخ تلقائي)', auto: true });
  saveDatabase(db);
  return snap.entry;
}

export interface RestorePreviewResult {
  valid: boolean;
  currentCounts: {
    workers: number;
    groups: number;
    days: number;
    attendance: number;
    equipment: number;
    equipmentLogs: number;
    latestDate: string | null;
  };
  incomingCounts: {
    workers: number;
    groups: number;
    days: number;
    attendance: number;
    equipment: number;
    equipmentLogs: number;
    latestDate: string | null;
  };
  deltas: {
    workersAdded: number;
    workersRemoved: number;
    attendanceAdded: number;
    attendanceRemoved: number;
    groupsDelta: number;
    equipmentDelta: number;
  };
  warnings: string[];
}

export function previewRestoreDiff(
  currentDb: DatabaseState,
  candidateDb: DatabaseState
): RestorePreviewResult {
  const curAtt = currentDb.attendance.filter((a) => !a.deletedAt);
  const incAtt = (candidateDb.attendance ?? []).filter((a) => !a.deletedAt);

  const curWorkersIds = new Set(currentDb.workers.map((w) => w.id));
  const incWorkersIds = new Set((candidateDb.workers ?? []).map((w) => w.id));
  const curAttKeys = new Set(curAtt.map((a) => `${a.date}::${a.workerId}`));
  const incAttKeys = new Set(incAtt.map((a) => `${a.date}::${a.workerId}`));

  const curLatest = curAtt.map((a) => a.date).sort().pop() ?? null;
  const incLatest = incAtt.map((a) => a.date).sort().pop() ?? null;

  const warnings: string[] = [];
  if (curLatest && (!incLatest || incLatest < curLatest)) {
    warnings.push(`النسخة المختارة أقدم من أحدث يوم مسجل حالياً (${curLatest} مقابل ${incLatest ?? 'لا يوجد'})`);
  }
  const removedAtt = [...curAttKeys].filter((k) => !incAttKeys.has(k)).length;
  if (removedAtt > 0) {
    warnings.push(`سيتم استبدال القاعدة الحالية — هناك ${removedAtt} سجل حضور حالي غير موجود في النسخة الاحتياطية`);
  }

  return {
    valid: true,
    currentCounts: {
      workers: currentDb.workers.length,
      groups: currentDb.groups.length,
      days: Object.keys(currentDb.dayLifecycles).length,
      attendance: curAtt.length,
      equipment: currentDb.equipment.length,
      equipmentLogs: currentDb.equipmentLogs.length,
      latestDate: curLatest,
    },
    incomingCounts: {
      workers: candidateDb.workers.length,
      groups: (candidateDb.groups ?? []).length,
      days: Object.keys(candidateDb.dayLifecycles ?? {}).length,
      attendance: incAtt.length,
      equipment: (candidateDb.equipment ?? []).length,
      equipmentLogs: (candidateDb.equipmentLogs ?? []).length,
      latestDate: incLatest,
    },
    deltas: {
      workersAdded: [...incWorkersIds].filter((id) => !curWorkersIds.has(id)).length,
      workersRemoved: [...curWorkersIds].filter((id) => !incWorkersIds.has(id)).length,
      attendanceAdded: [...incAttKeys].filter((k) => !curAttKeys.has(k)).length,
      attendanceRemoved: removedAtt,
      groupsDelta: (candidateDb.groups ?? []).length - currentDb.groups.length,
      equipmentDelta: (candidateDb.equipment ?? []).length - currentDb.equipment.length,
    },
    warnings,
  };
}

export function restoreFromBackupObject(rawDb: DatabaseState): DatabaseState {
  const migrated = migrateDatabaseShape(rawDb);
  saveDatabase(migrated);
  return migrated;
}
