import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { NextFunction, Request, Response } from 'express';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { evaluateAttendance } from './src/core/attendance-calc.ts';
import { normalizeArabic } from './src/core/arabic.ts';
import { evaluateEquipmentLog } from './src/core/equipment-calc.ts';
import { findSimilarEquipment } from './src/core/equipment-fleet.ts';
import { buildOperationResult, OperationResultItem } from './src/core/operation-result.ts';
import {
  checkDayInvariants,
  checkEquipmentReportInvariants,
} from './src/core/report-model.ts';
import { matchWorkersForEntries, parseSmartPaste } from './src/core/smart-paste.ts';
import { addDays, DateKey, diffDays, todayDamascus } from './src/core/time.ts';
import { ApiResponse, AppError, ERROR_CATALOG } from './src/lib/errors/catalog.ts';
import { appendAuditLog, verifyAuditChain } from './src/server/audit.ts';
import {
  checkLoginRateLimit,
  clearLoginFailures,
  coerceOperationalRole,
  hashPassword,
  recordLoginFailure,
  requirePermission,
  SessionPayload,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from './src/server/auth.ts';
import { emitDomainEvent } from './src/server/events.ts';
import { runDataHealthCheck } from './src/server/services/data-health.ts';
import {
  buildDayEquipmentModel,
  buildDayReportModelFromDb,
  checkDatabaseDayInvariants,
  checkDayClosingReadiness,
  computeDashboardAlerts,
  computeEquipmentPeriodReport,
  computeHoursSummary,
  resolveDayType,
  resolveEffectiveGroupEngineer,
  resolveEffectiveGroupForWorker,
  resolveShiftForDate,
  stampAttendanceSnapshots,
} from './src/server/services/domain.ts';
import {
  bulkUpdateEquipmentLogs,
  ensureDailyEquipmentLogs,
  mergeEquipmentEntities,
  propagateNewDailyEquipmentToOpenDays,
  reorderEquipmentFleet,
  syncClosedDayEquipmentSnapshot,
  undoEquipmentBulk,
  upsertEquipmentLogEntry,
} from './src/server/services/equipment-daily.ts';
import {
  analyzeImportPayload,
  commitImportDryRun,
  rollbackImportBatch,
} from './src/server/services/importer.ts';
import {
  executeGroupDisable,
  hardDeleteEntity,
  inspectEntityReferences,
  LifecycleEntityType,
  mergeGroups,
  mergeWorkers,
  previewGroupDisable,
  setEntityLifecycle,
} from './src/server/services/lifecycle.ts';
import {
  generateDailyRosterWorkbook,
  generateEquipmentDailyExcel,
  generateEquipmentDailyPdf,
  generateEquipmentPeriodExcel,
  generateEquipmentTimesheetExcel,
  generateHoursSummaryExcel,
} from './src/server/services/reports.ts';
import {
  createBackupSnapshot,
  createBackupZipBuffer,
  loadDatabase,
  maybeRunAutoDailyBackup,
  previewRestoreDiff,
  restoreFromBackupObject,
  saveDatabase,
} from './src/server/store.ts';
import {
  AttendanceRecord,
  DatabaseState,
  RoleName,
  UserAccount,
} from './src/server/types.ts';

dotenv.config();

const PORT = 3000;

interface AuthedRequest extends Request {
  session?: SessionPayload;
  requestId?: string;
}

// In-memory undo snapshots for attendance bulk / smart paste
const undoStore = new Map<
  string,
  { date: DateKey; previousRecords: AttendanceRecord[]; createdBy: string }
>();

function sendOk<T>(res: Response, data: T, status = 200) {
  const body: ApiResponse<T> = { ok: true, data };
  res.status(status).json(body);
}

function sendErr(res: Response, err: unknown, requestId: string, actorId?: string) {
  let code = ERROR_CATALOG.INTERNAL_ERROR;
  let errCode: keyof typeof ERROR_CATALOG = 'INTERNAL_ERROR';
  let message = code.message;
  let cause = code.cause;
  let actions = code.actions;
  let status = 500;

  if (err instanceof AppError) {
    errCode = err.code;
    message = err.message;
    cause = err.causeText;
    actions = err.actions.length ? err.actions : ERROR_CATALOG[err.code].actions;
    status = err.httpStatus;
  } else if (err instanceof z.ZodError) {
    errCode = 'VALIDATION_ERROR';
    message = 'بيانات غير صالحة';
    cause = err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(' · ');
    actions = ['تحقق من الحقول المطلوبة وأعد الإرسال'];
    status = 400;
  } else if (err instanceof Error) {
    console.error('[ASIK ERROR]', requestId, err);
    cause = err.message;
  }

  try {
    const db = loadDatabase();
    if (status >= 400) {
      db.errorLogs.push({
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        requestId,
        code: errCode,
        message,
        cause,
        actorId,
      });
      if (db.errorLogs.length > 200) db.errorLogs = db.errorLogs.slice(-200);
      saveDatabase(db);
    }
  } catch {
    // ignore logging failure
  }

  const payload: ApiResponse<never> = {
    ok: false,
    error: {
      code: errCode,
      message,
      cause,
      actions,
      requestId,
    },
  };
  res.status(status).json(payload);
}

function asyncHandler(fn: (req: AuthedRequest, res: Response) => Promise<void> | void) {
  return (req: AuthedRequest, res: Response, _next: NextFunction) => {
    Promise.resolve(fn(req, res)).catch((err) => {
      sendErr(res, err, req.requestId ?? crypto.randomUUID(), req.session?.userId);
    });
  };
}

function authMiddleware(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    sendErr(
      res,
      new AppError('UNAUTHORIZED', 'يرجى تسجيل الدخول للمتابعة', 'رمز التحقق غير مرفق', ['سجل الدخول'], 401),
      req.requestId ?? ''
    );
    return;
  }
  const token = authHeader.slice(7).trim();
  const db = loadDatabase();
  verifySessionToken(token, db)
    .then((session) => {
      req.session = session;
      next();
    })
    .catch((err) => {
      sendErr(res, err, req.requestId ?? '');
    });
}

function getPreviousWorkingDate(db: DatabaseState, date: DateKey): DateKey | null {
  for (let i = 1; i <= 14; i++) {
    const candidate = addDays(date, -i);
    if (db.attendance.some((a) => !a.deletedAt && a.date === candidate && a.status === 'present')) {
      return candidate;
    }
  }
  return null;
}

async function startServer() {
  try {
    maybeRunAutoDailyBackup(loadDatabase());
  } catch {
    // ignore auto backup startup error
  }
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  // Security headers (no X-Frame-Options to preserve iframe preview compatibility)
  app.use((req: AuthedRequest, res: Response, next: NextFunction) => {
    req.requestId = crypto.randomUUID();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // --- AUTH ROUTES ---
  app.get(
    '/api/auth/status',
    asyncHandler((_req, res) => {
      const db = loadDatabase();
      const hasAdmin = db.users.some((u) => u.role === 'admin' && u.active);
      const envPasscodeConfigured = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim());
      sendOk(res, {
        needsSetup: !hasAdmin,
        envPasscodeConfigured,
        companyName: db.settings.companyName,
        projectName: db.settings.projectName,
      });
    })
  );

  app.post(
    '/api/auth/setup',
    asyncHandler(async (req, res) => {
      const schema = z.object({
        username: z.string().min(2, 'اسم المستخدم قصير جداً').max(40),
        displayName: z.string().min(2, 'الاسم الظاهر مطلوب').max(80),
        password: z.string().min(6, 'كلمة المرور يجب أن تكون 6 محارف على الأقل').max(128),
      });
      const input = schema.parse(req.body);
      const db = loadDatabase();
      if (db.users.some((u) => u.role === 'admin')) {
        throw new AppError(
          'CONFLICT',
          'تم إعداد حساب المدير مسبقاً',
          'الحساب الأول مسجل بالفعل في النظام',
          ['سجل الدخول باستخدام حساب المدير'],
          409
        );
      }

      const adminUser: UserAccount = {
        id: crypto.randomUUID(),
        username: input.username.trim().toLowerCase(),
        displayName: input.displayName.trim(),
        role: 'admin',
        passwordHash: hashPassword(input.password),
        active: true,
        createdAt: new Date().toISOString(),
      };
      db.users.push(adminUser);
      appendAuditLog(db, {
        actorId: adminUser.id,
        actorName: adminUser.displayName,
        actorRole: 'admin',
        action: 'auth.setup_first_admin',
        entity: 'UserAccount',
        entityId: adminUser.id,
        before: null,
        after: { username: adminUser.username, role: 'admin' },
      });
      saveDatabase(db);

      const token = await signSessionToken(adminUser);
      sendOk(res, {
        token,
        user: {
          id: adminUser.id,
          username: adminUser.username,
          displayName: adminUser.displayName,
          role: adminUser.role,
        },
        permissions: db.settings.rolePermissions[adminUser.role],
      });
    })
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const schema = z.object({
        username: z.string().min(1, 'اسم المستخدم مطلوب'),
        password: z.string().min(1, 'كلمة المرور مطلوبة'),
      });
      const input = schema.parse(req.body);
      const uname = input.username.trim().toLowerCase();
      const rateKey = `${req.ip ?? 'local'}::${uname}`;
      checkLoginRateLimit(rateKey);

      const db = loadDatabase();
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();

      let user = db.users.find((u) => u.username === uname && u.active);
      let valid = false;

      if (envPasscode && uname === 'admin' && input.password === envPasscode) {
        valid = true;
        if (!user) {
          user = {
            id: 'env-admin',
            username: 'admin',
            displayName: 'مدير النظام',
            role: 'admin',
            passwordHash: hashPassword(envPasscode),
            active: true,
            createdAt: new Date().toISOString(),
          };
          db.users.push(user);
          saveDatabase(db);
        }
      } else if (user && verifyPassword(input.password, user.passwordHash)) {
        valid = true;
      }

      if (!valid || !user) {
        recordLoginFailure(rateKey);
        throw new AppError(
          'UNAUTHORIZED',
          'بيانات الدخول غير صحيحة',
          'اسم المستخدم أو كلمة المرور غير مطابقة',
          ['تأكد من اسم المستخدم وكلمة المرور'],
          401
        );
      }

      clearLoginFailures(rateKey);
      const safeRole = coerceOperationalRole(user.role);
      const token = await signSessionToken(user);
      appendAuditLog(db, {
        actorId: user.id,
        actorName: user.displayName,
        actorRole: safeRole,
        action: 'auth.login',
        entity: 'UserAccount',
        entityId: user.id,
        before: null,
        after: { username: user.username },
      });
      saveDatabase(db);

      sendOk(res, {
        token,
        user: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          role: safeRole,
        },
        permissions: db.settings.rolePermissions[safeRole],
      });
    })
  );

  app.post(
    '/api/auth/logout',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      if (req.session?.jti) {
        db.revokedTokens.push(req.session.jti);
        if (db.revokedTokens.length > 500) db.revokedTokens = db.revokedTokens.slice(-500);
        saveDatabase(db);
      }
      sendOk(res, { loggedOut: true });
    })
  );

  app.get(
    '/api/auth/me',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      const s = req.session!;
      const safeRole = coerceOperationalRole(s.role);
      sendOk(res, {
        user: { id: s.userId, username: s.username, displayName: s.displayName, role: safeRole },
        permissions: db.settings.rolePermissions[safeRole],
      });
    })
  );

  // --- BOOTSTRAP (OPERATIONAL ONLY) ---
  app.get(
    '/api/bootstrap',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : todayDamascus();

      const dayType = resolveDayType(db, date);
      const shift = resolveShiftForDate(db, date, dayType);
      const nonWorkingStatuses = db.settings.vocabularies.attendanceStatuses
        .filter((s) => !s.working)
        .map((s) => s.code);

      const cleanBreak = (b: { start: string; end?: string; kind: string; countedAsWork?: boolean }) => ({
        start: b.start,
        end: b.end,
        kind: b.kind,
        countedAsWork: Boolean(b.countedAsWork),
      });

      const dayAttendanceRaw = db.attendance.filter((a) => a.date === date && !a.deletedAt);
      const dayAttendance = dayAttendanceRaw.map((rec) => {
        const cleanBreaks = (rec.breaks ?? []).map(cleanBreak);
        return {
          id: rec.id,
          date: rec.date,
          workerId: rec.workerId,
          status: rec.status,
          segments: rec.segments,
          breaks: cleanBreaks,
          manualMinutes: rec.manualMinutes,
          manualReason: rec.manualReason,
          overrides: rec.overrides,
          groupId: rec.groupId,
          areaId: rec.areaId,
          note: rec.note,
          explicitNoOutAck: rec.explicitNoOutAck,
          source: rec.source,
          version: rec.version,
          updatedBy: rec.updatedBy,
          updatedAt: rec.updatedAt,
          evaluated: evaluateAttendance({
            status: rec.status,
            segments: rec.segments,
            breaks: cleanBreaks,
            shift,
            manualMinutes: rec.manualMinutes,
            manualReason: rec.manualReason,
            overrides: rec.overrides,
            nonWorkingStatuses,
          }),
        };
      });

      const workerNameLookup = new Map(db.workers.map((w) => [w.id, w.fullName]));
      const softDeletedAttendance = db.attendance
        .filter((a) => a.date === date && Boolean(a.deletedAt))
        .map((a) => ({
          id: a.id,
          workerId: a.workerId,
          workerName: a.workerSnapshotName ?? workerNameLookup.get(a.workerId) ?? a.workerId,
          status: a.status,
          groupId: a.groupId,
          deletedAt: a.deletedAt,
          deletedBy: a.deletedBy,
          deleteReason: a.deleteReason,
        }));

      // Idempotently initialize daily equipment rows on open days
      if (db.dayLifecycles[date]?.state !== 'closed') {
        const ensured = ensureDailyEquipmentLogs(db, date, req.session!.userId);
        if (ensured.createdCount > 0) {
          saveDatabase(db);
        }
      }

      const dayEquipLogs = db.equipmentLogs
        .filter((l) => l.date === date)
        .map((log) => {
          const evalRes = evaluateEquipmentLog({
            log: {
              workState: log.workState,
              breakMode: log.breakMode,
              notWorkedReason: log.notWorkedReason,
              startTime: log.startTime,
              breakStart: log.breakStart,
              breakEnd: log.breakEnd,
              endTime: log.endTime,
              allowOvernight: log.allowOvernight,
              overrideReason: log.overrideReason,
              tripsCount: log.tripsCount,
            },
            dayType,
            maxDailyMinutes: db.settings.maxEquipmentDailyMinutes ?? 840,
          });
          return {
            id: log.id,
            date: log.date,
            equipmentId: log.equipmentId,
            workState: log.workState,
            breakMode: log.breakMode,
            notWorkedReason: log.notWorkedReason,
            startTime: log.startTime,
            breakStart: log.breakStart,
            breakEnd: log.breakEnd,
            endTime: log.endTime,
            allowOvernight: Boolean(log.allowOvernight),
            overrideReason: log.overrideReason,
            manualMinutes: log.manualMinutes,
            operatorName: log.operatorName,
            areaId: log.areaId,
            tripsCount: log.tripsCount,
            notes: log.notes,
            daySnapshotName: log.daySnapshotName,
            daySnapshotContractorName: log.daySnapshotContractorName,
            version: log.version ?? 1,
            updatedAt: log.updatedAt,
            updatedBy: log.updatedBy,
            netMinutes: evalRes.netMinutes,
            standbyMinutes: evalRes.standbyMinutes,
            flags: evalRes.flags,
            issues: evalRes.issues,
            hasCriticalWithoutOverride: evalRes.hasCriticalWithoutOverride,
          };
        });

      const alerts = computeDashboardAlerts(db, todayDamascus());
      const dayLifecycle = db.dayLifecycles[date] ?? {
        date,
        state: 'draft',
        rollCallNames: [],
        pasteHashes: [],
        snapshots: [],
      };
      const closingReadiness = checkDayClosingReadiness(db, date);

      // Build calendar summary for DateNavigator calendar modal
      const activeAttendanceAll = db.attendance.filter((a) => !a.deletedAt);
      const calendarSummary: Record<
        string,
        { state: 'draft' | 'entered' | 'closed' | 'reopened'; presentCount: number; warningsCount: number }
      > = {};
      const dateSet = new Set<string>([
        ...Object.keys(db.dayLifecycles),
        ...activeAttendanceAll.map((a) => a.date),
      ]);
      for (const dKey of dateSet) {
        const lcState = db.dayLifecycles[dKey]?.state ?? 'entered';
        const dRecs = activeAttendanceAll.filter((a) => a.date === dKey);
        const presentCount = dRecs.filter((r) => r.status === 'present').length;
        const dType = resolveDayType(db, dKey);
        const dShift = resolveShiftForDate(db, dKey, dType);
        let warningsCount = 0;
        for (const r of dRecs) {
          const ev = evaluateAttendance({
            status: r.status,
            segments: r.segments,
            breaks: (r.breaks ?? []).map(cleanBreak),
            shift: dShift,
            manualMinutes: r.manualMinutes,
            manualReason: r.manualReason,
            overrides: r.overrides,
            nonWorkingStatuses,
          });
          if (ev.flags.some((f) => f.level === 'warning' || f.level === 'error')) {
            warningsCount += 1;
          }
        }
        calendarSummary[dKey] = { state: lcState, presentCount, warningsCount };
      }

      const yesterdayDate = getPreviousWorkingDate(db, date);
      const yesterdayPresentCount = yesterdayDate
        ? activeAttendanceAll.filter((a) => a.date === yesterdayDate && a.status === 'present').length
        : 0;

      const safeSettings = {
        companyName: db.settings.companyName,
        projectName: db.settings.projectName,
        siteName: db.settings.siteName,
        reportFooterNote: db.settings.reportFooterNote,
        timezone: db.settings.timezone,
        dormancyThresholdDays: db.settings.dormancyThresholdDays,
        permitAlertLeadDays: db.settings.permitAlertLeadDays,
        maxFutureDays: db.settings.maxFutureDays,
        maxEquipmentDailyMinutes: db.settings.maxEquipmentDailyMinutes ?? 840,
        fleetReviewCompleted: Boolean(db.settings.fleetReviewCompleted),
        hardDeleteGraceHours: db.settings.hardDeleteGraceHours,
        requireExplicitTimesToClose: db.settings.requireExplicitTimesToClose,
        autoResolveAmbiguity: db.settings.autoResolveAmbiguity,
        showEmptyGroupsInReport: Boolean(db.settings.showEmptyGroupsInReport),
        autoBackupEnabled: db.settings.autoBackupEnabled !== false,
        lastAutoBackupAt: db.settings.lastAutoBackupAt,
        employeeNoPrefix: db.settings.employeeNoPrefix,
        rolePermissions: db.settings.rolePermissions,
        vocabularies: {
          attendanceStatuses: (db.settings.vocabularies?.attendanceStatuses ?? []).map((st) => ({
            code: st.code,
            label: st.label,
            working: st.working,
          })),
          breakKinds: (db.settings.vocabularies?.breakKinds ?? []).map((bk) => ({
            code: bk.code,
            label: bk.label,
            defaultCounted: Boolean(bk.defaultCounted),
          })),
          groupKinds: db.settings.vocabularies?.groupKinds ?? [],
          notWorkedReasons: db.settings.vocabularies?.notWorkedReasons ?? [],
          equipmentTypes: db.settings.vocabularies?.equipmentTypes ?? [],
          customFieldDefs: db.settings.vocabularies?.customFieldDefs ?? [],
        },
      };

      const safeGroups = db.groups.map((g) => ({
        id: g.id,
        name: g.name,
        kind: g.kind,
        parentId: g.parentId,
        leaderWorkerId: g.leaderWorkerId,
        engineerName: g.engineerName,
        engineerId: g.engineerId,
        effectiveEngineerName: resolveEffectiveGroupEngineer(db, g.id, date),
        engineerOverrideReason: db.dayLifecycles[date]?.groupEngineerOverrides?.[g.id]?.reason,
        leaderMode: g.leaderMode,
        aliases: g.aliases,
        tone: g.tone,
        workAreaId: g.workAreaId,
        active: g.active,
        lifecycleState: g.lifecycleState,
        createdAt: g.createdAt,
      }));

      const safeReportArchive = db.reportArchive
        .filter((r) =>
          [
            'daily_roster',
            'attendance_sheet',
            'hours_summary',
            'equipment_timesheet',
            'equipment_daily',
            'equipment_period',
            'aborted_work',
          ].includes(r.kind)
        )
        .slice(-50)
        .reverse()
        .map((r) => ({
          id: r.id,
          kind: r.kind,
          dateOrPeriod: r.dateOrPeriod,
          title: r.title,
          fingerprint: r.fingerprint,
          rowCount: r.rowCount,
          verified: r.verified,
          isDraft: r.isDraft,
          version: r.version,
          format: r.format,
          fileName: r.fileName,
          hasFile: Boolean(r.fileBase64),
          hasSnapshot: Boolean(r.reportModelJson),
          errors: r.errors,
          createdBy: r.createdBy,
          createdAt: r.createdAt,
        }));

      const equipmentReportPreview = buildDayEquipmentModel(db, date);

      sendOk(res, {
        date,
        today: todayDamascus(),
        dayType,
        shift,
        settings: safeSettings,
        workAreas: db.workAreas,
        workers: db.workers,
        groups: safeGroups,
        standingAssignments: db.standingAssignments,
        shiftTemplates: db.shiftTemplates,
        dayTypeOverrides: db.dayTypeOverrides,
        attendance: dayAttendance,
        softDeletedAttendance,
        yesterdayDate,
        yesterdayPresentCount,
        allAttendanceDatesCount: activeAttendanceAll.length,
        dayLifecycle,
        calendarSummary,
        closingReadiness,
        alerts,
        contractors: db.contractors,
        equipment: db.equipment,
        equipmentLogs: dayEquipLogs,
        equipmentReportPreview,
        abortedWorks: db.abortedWorks.filter((x) => x.date === date && !x.deletedAt),
        softDeletedAbortedWorks: db.abortedWorks.filter((x) => x.date === date && Boolean(x.deletedAt)),
        reportArchive: safeReportArchive,
        importBatches: db.importBatches.slice(-20).reverse(),
        backupHistory: (db.backupHistory ?? []).slice(-20).reverse(),
        domainEvents: db.domainEvents.slice(-30).reverse(),
        serverSavedAt: new Date().toISOString(),
      });
    })
  );

  // --- WORKERS & GROUPS ---
  app.post(
    '/api/workers',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'workers.write');
      const schema = z.object({
        fullName: z.string().min(2, 'اسم العامل مطلوب').max(100),
        trade: z.string().min(1, 'المهنة مطلوبة').max(60),
        phone: z.string().max(30).optional(),
        hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        defaultGroupId: z.string().optional(),
        aliases: z.array(z.string()).optional(),
        roleFlags: z.object({ leader: z.boolean(), safety: z.boolean(), supervision: z.boolean() }).optional(),
        notes: z.string().optional(),
        markPresentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      });
      const input = schema.parse(req.body);
      const normNew = normalizeArabic(input.fullName);
      if (db.workers.some((w) => normalizeArabic(w.fullName) === normNew)) {
        throw new AppError(
          'CONFLICT',
          `العامل "${input.fullName}" مسجل مسبقاً`,
          'يوجد عامل بنفس الاسم المطبع في القاعدة',
          ['ابحث عن العامل في القائمة أو أضف اسماً مميزاً'],
          409
        );
      }

      const id = crypto.randomUUID();
      const employeeNo = `${db.settings.employeeNoPrefix}${String(db.workers.length + 1).padStart(4, '0')}`;
      const hireDate = input.hireDate ?? todayDamascus();
      const firstSeenDate = input.markPresentDate ?? hireDate;
      const worker = {
        id,
        employeeNo,
        fullName: input.fullName.trim(),
        nameQuality: 'verified' as const,
        aliases: (input.aliases ?? []).map((a) => a.trim()).filter(Boolean),
        trade: input.trade.trim(),
        phone: input.phone?.trim(),
        hireDate,
        firstSeenDate,
        creationSource: input.markPresentDate
          ? `إدخال يدوي مع حضور ${input.markPresentDate}`
          : 'إدخال يدوي (قاعدة العمال)',
        status: 'active' as const,
        statusHistory: [
          {
            status: 'active' as const,
            effectiveDate: hireDate,
            reason: 'تسجيل عامل جديد',
            byUserId: req.session!.userId,
            changedAt: new Date().toISOString(),
          },
        ],
        defaultGroupId: input.defaultGroupId || undefined,
        roleFlags: input.roleFlags ?? { leader: false, safety: false, supervision: false },
        documents: [],
        customFields: {},
        notes: input.notes?.trim(),
        createdAt: new Date().toISOString(),
      };
      db.workers.push(worker);

      // Notice: marking present right away ONLY affects markPresentDate and does NOT require arrivalTime!
      if (input.markPresentDate) {
        if (db.dayLifecycles[input.markPresentDate]?.state === 'closed') {
          throw new AppError('DAY_LOCKED', `اليوم ${input.markPresentDate} مغلق`, '', ['أعد فتح اليوم أولاً'], 409);
        }
        const rec: AttendanceRecord = {
          id: crypto.randomUUID(),
          date: input.markPresentDate,
          workerId: id,
          status: 'present',
          segments: [],
          breaks: [],
          groupId: resolveEffectiveGroupForWorker(db, worker, input.markPresentDate),
          source: 'manual',
          version: 1,
          updatedBy: req.session!.userId,
          updatedAt: new Date().toISOString(),
        };
        stampAttendanceSnapshots(db, rec, input.markPresentDate);
        db.attendance.push(rec);
        if (!db.dayLifecycles[input.markPresentDate]) {
          db.dayLifecycles[input.markPresentDate] = {
            date: input.markPresentDate,
            state: 'entered',
            rollCallNames: [],
            pasteHashes: [],
            snapshots: [],
          };
        } else if (db.dayLifecycles[input.markPresentDate].state === 'draft') {
          db.dayLifecycles[input.markPresentDate].state = 'entered';
        }
        const inv = checkDatabaseDayInvariants(db, input.markPresentDate);
        if (!inv.ok) {
          throw new AppError('VALIDATION_ERROR', 'فشل التحقق من سلامة سجل اليوم', inv.errors.join(' · '), [], 400);
        }
      }

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'worker.create',
        entity: 'Worker',
        entityId: id,
        before: null,
        after: { fullName: worker.fullName, employeeNo: worker.employeeNo, firstSeenDate },
      });
      saveDatabase(db);
      sendOk(res, worker, 201);
    })
  );

  app.patch(
    '/api/workers/:id',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'workers.write');
      const worker = db.workers.find((w) => w.id === req.params.id);
      if (!worker) {
        throw new AppError('NOT_FOUND', 'العامل غير موجود', '', [], 404);
      }
      const before = { ...worker };
      const body = req.body as Record<string, unknown>;

      if (typeof body.fullName === 'string' && body.fullName.trim()) {
        worker.fullName = body.fullName.trim();
      }
      if (typeof body.trade === 'string' && body.trade.trim()) {
        worker.trade = body.trade.trim();
      }
      if (typeof body.phone === 'string') {
        worker.phone = body.phone.trim();
      }
      if (Array.isArray(body.aliases)) {
        worker.aliases = body.aliases.map((x) => String(x).trim()).filter(Boolean);
      }
      if (typeof body.defaultGroupId === 'string') {
        worker.defaultGroupId = body.defaultGroupId || undefined;
      }
      if (typeof body.notes === 'string') {
        worker.notes = body.notes;
      }
      if (typeof body.dormancyIgnored === 'boolean') {
        worker.dormancyIgnored = body.dormancyIgnored;
      }
      if (typeof body.dormancySnoozedUntil === 'string') {
        worker.dormancySnoozedUntil = body.dormancySnoozedUntil;
      }
      if (
        typeof body.status === 'string' &&
        ['active', 'suspended', 'terminated', 'resigned'].includes(body.status) &&
        body.status !== worker.status
      ) {
        const nextStatus = body.status as typeof worker.status;
        const reason = typeof body.statusReason === 'string' && body.statusReason.trim()
          ? body.statusReason.trim()
          : 'تحديث حالة العامل';
        worker.status = nextStatus;
        worker.statusHistory.push({
          status: nextStatus,
          effectiveDate: todayDamascus(),
          reason,
          byUserId: req.session!.userId,
          changedAt: new Date().toISOString(),
        });
      }
      if (body.addDocument && typeof body.addDocument === 'object') {
        const doc = body.addDocument as Record<string, unknown>;
        worker.documents.push({
          id: crypto.randomUUID(),
          kind: (doc.kind as any) ?? 'access_permit',
          label: String(doc.label ?? 'تصريح دخول المطار'),
          number: String(doc.number ?? ''),
          issueDate: doc.issueDate ? String(doc.issueDate) : undefined,
          expiryDate: doc.expiryDate ? String(doc.expiryDate) : undefined,
        });
      }

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'worker.update',
        entity: 'Worker',
        entityId: worker.id,
        before,
        after: worker,
      });
      saveDatabase(db);
      sendOk(res, worker);
    })
  );

  app.post(
    '/api/groups',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'workers.write');
      const schema = z.object({
        name: z.string().min(2, 'اسم المجموعة مطلوب'),
        kind: z.enum(['engineer', 'foreman', 'workshop', 'service', 'location', 'mobile', 'safety']),
        engineerName: z.string().optional(),
        engineerId: z.string().optional(),
        leaderMode: z.enum(['exempt', 'member', 'member_of_other']).default('member'),
        tone: z.enum(['ok', 'warn', 'alert', 'neutral']).default('ok'),
        workAreaId: z.string().optional(),
        aliases: z.array(z.string()).optional(),
      });
      const input = schema.parse(req.body);
      const grp = {
        id: crypto.randomUUID(),
        name: input.name.trim(),
        kind: input.kind,
        engineerName: input.engineerName?.trim() || undefined,
        engineerId: input.engineerId?.trim() || undefined,
        leaderMode: input.leaderMode,
        tone: input.tone,
        workAreaId: input.workAreaId || undefined,
        aliases: input.aliases ?? [],
        active: true,
        lifecycleState: 'active' as const,
        createdAt: new Date().toISOString(),
      };
      db.groups.push(grp);
      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'group.create',
        entity: 'WorkGroup',
        entityId: grp.id,
        before: null,
        after: grp,
      });
      saveDatabase(db);
      sendOk(res, grp, 201);
    })
  );

  app.patch(
    '/api/groups/:id',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'workers.write');
      const grp = db.groups.find((g) => g.id === req.params.id);
      if (!grp) throw new AppError('NOT_FOUND', 'المجموعة غير موجودة', '', [], 404);
      const before = { ...grp };
      const body = req.body as Record<string, unknown>;
      if (typeof body.name === 'string' && body.name.trim()) grp.name = body.name.trim();
      if (typeof body.kind === 'string' && body.kind.trim()) grp.kind = body.kind.trim();
      if (typeof body.engineerName === 'string') grp.engineerName = body.engineerName.trim() || undefined;
      if (typeof body.engineerId === 'string') grp.engineerId = body.engineerId.trim() || undefined;
      if (typeof body.workAreaId === 'string') grp.workAreaId = body.workAreaId || undefined;
      if (Array.isArray(body.aliases)) grp.aliases = body.aliases.map((x) => String(x).trim()).filter(Boolean);
      if (typeof body.leaderMode === 'string' && ['exempt', 'member', 'member_of_other'].includes(body.leaderMode)) {
        grp.leaderMode = body.leaderMode as typeof grp.leaderMode;
      }
      if (typeof body.tone === 'string' && ['ok', 'warn', 'alert', 'neutral'].includes(body.tone)) {
        grp.tone = body.tone as typeof grp.tone;
      }
      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'group.update',
        entity: 'WorkGroup',
        entityId: grp.id,
        before,
        after: grp,
      });
      saveDatabase(db);
      sendOk(res, grp);
    })
  );

  // Per-day engineer override for a group (strictly isolated to `date`, leaves master & other days untouched)
  app.post(
    '/api/days/:date/group-engineer-override',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.write');
      const date = req.params.date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new AppError('VALIDATION_ERROR', 'صيغة التاريخ غير صالحة', '', [], 400);
      }
      if (db.dayLifecycles[date]?.state === 'closed') {
        throw new AppError('DAY_LOCKED', `اليوم ${date} مغلق`, '', ['أعد فتح اليوم أولاً'], 409);
      }
      const input = z
        .object({
          groupId: z.string().min(1),
          engineerName: z.string().nullable(),
          reason: z.string().optional(),
        })
        .parse(req.body);
      const grp = db.groups.find((g) => g.id === input.groupId);
      if (!grp) throw new AppError('NOT_FOUND', 'المجموعة غير موجودة', '', [], 404);

      if (!db.dayLifecycles[date]) {
        db.dayLifecycles[date] = {
          date,
          state: 'draft',
          rollCallNames: [],
          pasteHashes: [],
          snapshots: [],
        };
      }
      const lc = db.dayLifecycles[date];
      lc.groupEngineerOverrides ??= {};
      const prevOverride = lc.groupEngineerOverrides[grp.id] ?? null;

      if (!input.engineerName || !input.engineerName.trim()) {
        delete lc.groupEngineerOverrides[grp.id];
      } else {
        lc.groupEngineerOverrides[grp.id] = {
          engineerName: input.engineerName.trim(),
          reason: input.reason?.trim() || 'تبديل يومي',
          updatedBy: req.session!.userId,
          updatedAt: new Date().toISOString(),
        };
      }

      for (const att of db.attendance) {
        if (att.date === date && !att.deletedAt && att.groupId === grp.id) {
          stampAttendanceSnapshots(db, att, date);
        }
      }

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'day.group_engineer_override',
        entity: 'DayLifecycle',
        entityId: `${date}:${grp.id}`,
        before: prevOverride,
        after: lc.groupEngineerOverrides[grp.id] ?? null,
      });
      saveDatabase(db);
      sendOk(res, {
        date,
        groupId: grp.id,
        effectiveEngineerName: resolveEffectiveGroupEngineer(db, grp.id, date),
        override: lc.groupEngineerOverrides[grp.id] ?? null,
      });
    })
  );

  app.post(
    '/api/work-areas',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'settings.write');
      const input = z.object({ code: z.string().min(1), name: z.string().min(2) }).parse(req.body);
      const area = { id: crypto.randomUUID(), code: input.code.trim(), name: input.name.trim(), active: true, lifecycleState: 'active' as const };
      db.workAreas.push(area);
      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'workArea.create',
        entity: 'WorkArea',
        entityId: area.id,
        before: null,
        after: area,
      });
      saveDatabase(db);
      sendOk(res, area, 201);
    })
  );

  // --- ATTENDANCE (FLEXIBLE: MANUAL HOURS, MULTI-RANGE BREAKS, OVERRIDES, VERSION LOCK) ---
  app.post(
    '/api/attendance/upsert',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.write');
      const schema = z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        workerId: z.string().min(1),
        status: z.string().min(1),
        segments: z
          .array(
            z.object({
              in: z.string().regex(/^\d{2}:\d{2}$/),
              out: z.string().regex(/^\d{2}:\d{2}$/).optional(),
              assumed: z.boolean().optional(),
              source: z.string().optional(),
            })
          )
          .optional(),
        breaks: z
          .array(
            z.object({
              start: z.string().regex(/^\d{2}:\d{2}$/),
              end: z.string().regex(/^\d{2}:\d{2}$/).optional(),
              kind: z.string(),
              countedAsWork: z.boolean().default(false),
            })
          )
          .optional(),
        manualMinutes: z.number().int().min(0).max(1440).nullable().optional(),
        manualReason: z.string().nullable().optional(),
        overrides: z
          .array(
            z.object({
              field: z.enum(['netMinutes', 'dayType', 'statusEffect']),
              value: z.string(),
              reason: z.string().min(2, 'سبب التجاوز اليدوي مطلوب'),
              byUserId: z.string().optional(),
              at: z.string().optional(),
            })
          )
          .optional(),
        groupId: z.string().optional().nullable(),
        areaId: z.string().optional().nullable(),
        note: z.string().optional(),
        explicitNoOutAck: z.boolean().optional(),
        expectedVersion: z.number().int().optional(),
      });
      const input = schema.parse(req.body);

      const lc = db.dayLifecycles[input.date];
      if (lc && lc.state === 'closed') {
        throw new AppError(
          'DAY_LOCKED',
          `اليوم ${input.date} مغلق ومعتمد`,
          'لا يمكن تعديل سجل حضور في يوم مغلق',
          ['افتح اليوم أولاً من زر "إعادة فتح اليوم" مع ذكر السبب'],
          409
        );
      }

      const maxFutureDate = addDays(todayDamascus(), db.settings.maxFutureDays ?? 1);
      if (input.date > maxFutureDate) {
        throw new AppError(
          'VALIDATION_ERROR',
          `لا يمكن التسجيل لتاريخ مستقبلي بعيد (${input.date})`,
          `الحد الأقصى المسموح به هو ${maxFutureDate}`,
          ['انتقل إلى تاريخ اليوم أو ضمن النطاق المسموح'],
          400
        );
      }

      const worker = db.workers.find((w) => w.id === input.workerId);
      if (!worker) {
        throw new AppError('NOT_FOUND', 'العامل غير موجود', '', [], 404);
      }

      const existingIdx = db.attendance.findIndex(
        (a) => a.date === input.date && a.workerId === input.workerId
      );
      const prev = existingIdx >= 0 ? { ...db.attendance[existingIdx] } : null;
      const isRevivingSoftDeleted = Boolean(prev?.deletedAt);

      if (input.expectedVersion !== undefined && prev && !isRevivingSoftDeleted && prev.version !== input.expectedVersion) {
        res.status(409).json({
          ok: false,
          error: {
            code: 'CONFLICT',
            message: 'تعارض تحديث السجل — تم تعديله بواسطة مستخدم آخر',
            cause: `نسخة الخادم v${prev.version} تختلف عن نسختك v${input.expectedVersion}`,
            actions: ['راجع التعديلات واختر اعتماد نسختك أو نسخة الخادم'],
            requestId: req.requestId ?? '',
            currentRecord: prev,
          },
        });
        return;
      }

      const reactivatedWarning =
        (worker.status === 'suspended' || worker.status === 'disabled') && input.status === 'present'
          ? `العامل ${worker.fullName} حالته "${worker.status === 'disabled' ? 'معطل' : 'معلق'}" وظهر في الحضور — يمكنك إعادة تفعيله من ملف العمال`
          : undefined;

      const normalizedOverrides = input.overrides
        ? input.overrides.map((o) => ({
            field: o.field,
            value: o.value,
            reason: o.reason,
            byUserId: o.byUserId ?? req.session!.userId,
            at: o.at ?? new Date().toISOString(),
          }))
        : prev?.overrides;

      const suggestedGroup = resolveEffectiveGroupForWorker(db, worker, input.date);
      const resolvedGroupId =
        input.groupId === null
          ? undefined
          : input.groupId !== undefined
          ? input.groupId
          : !isRevivingSoftDeleted && prev?.groupId
          ? prev.groupId
          : suggestedGroup;

      const record: AttendanceRecord = {
        id: prev?.id ?? crypto.randomUUID(),
        date: input.date,
        workerId: input.workerId,
        status: input.status,
        segments: input.segments ?? (isRevivingSoftDeleted ? [] : prev?.segments ?? []),
        breaks: input.breaks ?? (isRevivingSoftDeleted ? [] : prev?.breaks ?? []),
        manualMinutes: input.manualMinutes === null ? undefined : input.manualMinutes ?? (isRevivingSoftDeleted ? undefined : prev?.manualMinutes),
        manualReason: input.manualReason === null ? undefined : input.manualReason ?? (isRevivingSoftDeleted ? undefined : prev?.manualReason),
        overrides: normalizedOverrides,
        groupId: resolvedGroupId,
        areaId: input.areaId === null ? undefined : input.areaId ?? (isRevivingSoftDeleted ? undefined : prev?.areaId),
        note: input.note !== undefined ? input.note : isRevivingSoftDeleted ? undefined : prev?.note,
        explicitNoOutAck: input.explicitNoOutAck ?? (isRevivingSoftDeleted ? false : prev?.explicitNoOutAck),
        deletedAt: undefined,
        deletedBy: undefined,
        deleteReason: undefined,
        source: 'manual',
        version: (prev?.version ?? 0) + 1,
        updatedBy: req.session!.userId,
        updatedAt: new Date().toISOString(),
      };
      stampAttendanceSnapshots(db, record, input.date);

      if (existingIdx >= 0) db.attendance[existingIdx] = record;
      else db.attendance.push(record);

      const inv = checkDatabaseDayInvariants(db, input.date);
      if (!inv.ok) {
        throw new AppError('VALIDATION_ERROR', 'تعارض سلامة سجل اليوم', inv.errors.join(' · '), [], 400);
      }

      if (!db.dayLifecycles[input.date]) {
        db.dayLifecycles[input.date] = {
          date: input.date,
          state: 'entered',
          rollCallNames: [],
          pasteHashes: [],
          snapshots: [],
        };
      } else if (db.dayLifecycles[input.date].state === 'draft') {
        db.dayLifecycles[input.date].state = 'entered';
      }

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'attendance.upsert',
        entity: 'AttendanceRecord',
        entityId: record.id,
        before: prev,
        after: record,
      });
      emitDomainEvent(db, 'attendance.upserted', req.session!.userId, { date: input.date, workerId: input.workerId });
      saveDatabase(db);
      sendOk(res, { record, warning: reactivatedWarning, savedAt: record.updatedAt });
    })
  );

  // Soft delete & restore attendance record (never deletes permanent Worker catalog)
  app.post(
    '/api/attendance/:id/soft-delete',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.write');
      const rec = db.attendance.find((a) => a.id === req.params.id && !a.deletedAt);
      if (!rec) throw new AppError('NOT_FOUND', 'سجل الحضور غير موجود', '', [], 404);
      if (db.dayLifecycles[rec.date]?.state === 'closed') {
        throw new AppError('DAY_LOCKED', `اليوم ${rec.date} مغلق ومعتمد`, '', ['أعد فتح اليوم أولاً'], 409);
      }
      const input = z.object({ reason: z.string().min(2, 'يرجى ذكر سبب الحذف').optional() }).parse(req.body ?? {});
      const before = structuredClone(rec);
      rec.deletedAt = new Date().toISOString();
      rec.deletedBy = req.session!.displayName;
      rec.deleteReason = input.reason?.trim() || 'حذف من سجل اليوم';
      rec.version += 1;
      rec.updatedBy = req.session!.userId;
      rec.updatedAt = rec.deletedAt;

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'attendance.soft_delete',
        entity: 'AttendanceRecord',
        entityId: rec.id,
        before,
        after: { deletedAt: rec.deletedAt, deleteReason: rec.deleteReason },
      });
      saveDatabase(db);
      sendOk(res, { deleted: true, id: rec.id, date: rec.date, savedAt: rec.updatedAt });
    })
  );

  app.post(
    '/api/attendance/:id/restore',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.write');
      const rec = db.attendance.find((a) => a.id === req.params.id && Boolean(a.deletedAt));
      if (!rec) throw new AppError('NOT_FOUND', 'السجل المحذوف غير موجود', '', [], 404);
      if (db.dayLifecycles[rec.date]?.state === 'closed') {
        throw new AppError('DAY_LOCKED', `اليوم ${rec.date} مغلق`, '', ['أعد فتح اليوم أولاً'], 409);
      }
      const conflict = db.attendance.find(
        (a) => a.id !== rec.id && a.date === rec.date && a.workerId === rec.workerId && !a.deletedAt
      );
      if (conflict) {
        throw new AppError('CONFLICT', 'يوجد سجل حضور نشط لهذا العامل في نفس اليوم بالفعل', '', [], 409);
      }
      const before = structuredClone(rec);
      rec.deletedAt = undefined;
      rec.deletedBy = undefined;
      rec.deleteReason = undefined;
      rec.version += 1;
      rec.updatedBy = req.session!.userId;
      rec.updatedAt = new Date().toISOString();
      stampAttendanceSnapshots(db, rec, rec.date);

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'attendance.restore',
        entity: 'AttendanceRecord',
        entityId: rec.id,
        before,
        after: rec,
      });
      saveDatabase(db);
      sendOk(res, { restored: true, record: rec, savedAt: rec.updatedAt });
    })
  );

  // --- BULK ATTENDANCE OPERATIONS WITH UNDO ---
  app.post(
    '/api/attendance/bulk',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.write');
      const schema = z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        workerIds: z.array(z.string()).default([]),
        action: z.enum([
          'set_check_in',
          'set_check_out',
          'set_lunch_break',
          'remove_breaks',
          'mark_half_day',
          'mark_status',
          'apply_shift_template',
          'copy_prev_day',
          'clear_times',
          'assign_group',
        ]),
        time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        breakStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        breakEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        status: z.string().optional(),
        groupId: z.string().optional(),
      });
      const input = schema.parse(req.body);

      const lc = db.dayLifecycles[input.date];
      if (lc && lc.state === 'closed') {
        throw new AppError('DAY_LOCKED', `اليوم ${input.date} مغلق`, '', ['أعد فتح اليوم أولاً'], 409);
      }

      const undoToken = crypto.randomUUID();
      const prevSnap = db.attendance
        .filter((a) => a.date === input.date)
        .map((a) => structuredClone(a));
      undoStore.set(undoToken, {
        date: input.date,
        previousRecords: prevSnap,
        createdBy: req.session!.userId,
      });

      const items: OperationResultItem[] = [];
      const dayType = resolveDayType(db, input.date);
      const shift = resolveShiftForDate(db, input.date, dayType);

      if (input.action === 'copy_prev_day') {
        const prevDate = getPreviousWorkingDate(db, input.date);
        if (!prevDate) {
          throw new AppError('NOT_FOUND', 'لا يوجد يوم عمل سابق للنسخ منه', '', [], 404);
        }
        const prevRecords = db.attendance.filter(
          (a) => !a.deletedAt && a.date === prevDate && a.status === 'present'
        );
        for (const p of prevRecords) {
          const w = db.workers.find((x) => x.id === p.workerId);
          if (!w || w.status !== 'active') {
            items.push({
              id: p.workerId,
              label: w?.fullName ?? p.workerId,
              status: 'warn',
              message: 'تم التخطي لأن العامل غير نشط حالياً',
            });
            continue;
          }
          const existsActive = db.attendance.find(
            (a) => !a.deletedAt && a.date === input.date && a.workerId === p.workerId
          );
          if (existsActive) {
            items.push({
              id: p.workerId,
              label: w.fullName,
              status: 'warn',
              message: 'موجود مسبقاً في هذا اليوم',
            });
            continue;
          }
          const softIdx = db.attendance.findIndex(
            (a) => a.deletedAt && a.date === input.date && a.workerId === p.workerId
          );
          const newRec: AttendanceRecord = {
            id: softIdx >= 0 ? db.attendance[softIdx].id : crypto.randomUUID(),
            date: input.date,
            workerId: p.workerId,
            status: 'present',
            segments: [],
            breaks: [],
            groupId: p.groupId ?? resolveEffectiveGroupForWorker(db, w, input.date),
            areaId: p.areaId,
            source: 'bulk',
            version: softIdx >= 0 ? db.attendance[softIdx].version + 1 : 1,
            updatedBy: req.session!.userId,
            updatedAt: new Date().toISOString(),
          };
          stampAttendanceSnapshots(db, newRec, input.date);
          if (softIdx >= 0) db.attendance[softIdx] = newRec;
          else db.attendance.push(newRec);
          items.push({ id: p.workerId, label: w.fullName, status: 'ok', message: `نُسخ من ${prevDate}` });
        }
      } else {
        for (const wId of input.workerIds) {
          const w = db.workers.find((x) => x.id === wId);
          if (!w) {
            items.push({ id: wId, label: wId, status: 'fail', message: 'العامل غير موجود' });
            continue;
          }
          let idx = db.attendance.findIndex((a) => a.date === input.date && a.workerId === wId);
          const wasSoftDeleted = idx >= 0 && Boolean(db.attendance[idx].deletedAt);
          let rec: AttendanceRecord =
            idx >= 0 && !wasSoftDeleted
              ? db.attendance[idx]
              : {
                  id: idx >= 0 ? db.attendance[idx].id : crypto.randomUUID(),
                  date: input.date,
                  workerId: wId,
                  status: 'present',
                  segments: [],
                  breaks: [],
                  groupId: resolveEffectiveGroupForWorker(db, w, input.date),
                  source: 'bulk',
                  version: idx >= 0 ? db.attendance[idx].version : 0,
                  updatedBy: req.session!.userId,
                  updatedAt: new Date().toISOString(),
                };

          if (input.action === 'set_check_in') {
            if (!input.time) {
              items.push({ id: wId, label: w.fullName, status: 'fail', message: 'أدخل وقت الدخول المطلوب' });
              continue;
            }
            rec.status = 'present';
            if (rec.segments.length === 0) rec.segments = [{ in: input.time }];
            else rec.segments[0] = { ...rec.segments[0], in: input.time, assumed: false };
          } else if (input.action === 'set_check_out') {
            if (!input.time) {
              items.push({ id: wId, label: w.fullName, status: 'fail', message: 'أدخل وقت الخروج المطلوب' });
              continue;
            }
            if (rec.status !== 'present') {
              items.push({ id: wId, label: w.fullName, status: 'fail', message: 'لا يمكن تسجيل خروج لعامل غير حاضر' });
              continue;
            }
            if (rec.segments.length === 0) {
              rec.segments = [{ in: shift.start, out: input.time, assumed: true }];
            } else {
              const last = rec.segments.length - 1;
              rec.segments[last] = { ...rec.segments[last], out: input.time };
            }
          } else if (input.action === 'set_lunch_break') {
            if (rec.status !== 'present') {
              items.push({ id: wId, label: w.fullName, status: 'warn', message: 'تم التخطي — العامل غير حاضر' });
              continue;
            }
            rec.breaks.push({
              start: input.breakStart ?? shift.lunchStart ?? '12:00',
              end: input.breakEnd ?? shift.lunchEnd ?? '13:00',
              kind: 'lunch',
              countedAsWork: false,
            });
          } else if (input.action === 'remove_breaks') {
            rec.breaks = [];
          } else if (input.action === 'mark_half_day') {
            rec.status = 'present';
            rec.segments = [{ in: shift.start, out: '11:30', assumed: false }];
            rec.note = 'نصف يوم';
          } else if (input.action === 'mark_status' && input.status) {
            rec.status = input.status as AttendanceRecord['status'];
          } else if (input.action === 'apply_shift_template') {
            rec.status = 'present';
            rec.segments = [{ in: shift.start, out: shift.end, assumed: false }];
            if (shift.lunchStart && shift.lunchEnd) {
              rec.breaks = [{ start: shift.lunchStart, end: shift.lunchEnd, kind: 'lunch', countedAsWork: false }];
            }
          } else if (input.action === 'clear_times') {
            rec.segments = [];
            rec.breaks = [];
          } else if (input.action === 'assign_group') {
            rec.groupId = input.groupId || undefined;
          }

          rec.deletedAt = undefined;
          rec.deletedBy = undefined;
          rec.deleteReason = undefined;
          rec.version += 1;
          rec.updatedBy = req.session!.userId;
          rec.updatedAt = new Date().toISOString();
          stampAttendanceSnapshots(db, rec, input.date);
          if (idx >= 0) db.attendance[idx] = rec;
          else db.attendance.push(rec);

          items.push({ id: wId, label: w.fullName, status: 'ok', message: 'تم التطبيق' });
        }
      }

      const inv = checkDatabaseDayInvariants(db, input.date);
      if (!inv.ok) {
        throw new AppError('VALIDATION_ERROR', 'تعارض سلامة سجل اليوم', inv.errors.join(' · '), [], 400);
      }

      if (!db.dayLifecycles[input.date]) {
        db.dayLifecycles[input.date] = {
          date: input.date,
          state: 'entered',
          rollCallNames: [],
          pasteHashes: [],
          snapshots: [],
        };
      } else if (db.dayLifecycles[input.date].state === 'draft') {
        db.dayLifecycles[input.date].state = 'entered';
      }

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: `attendance.bulk.${input.action}`,
        entity: 'AttendanceRecord',
        entityId: input.date,
        before: null,
        after: { count: items.length, undoToken },
      });
      saveDatabase(db);
      sendOk(res, buildOperationResult(items, undoToken));
    })
  );

  app.post(
    '/api/attendance/undo',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.write');
      const { undoToken } = z.object({ undoToken: z.string() }).parse(req.body);
      const snap = undoStore.get(undoToken);
      if (!snap) {
        throw new AppError('NOT_FOUND', 'انتهت صلاحية التراجع أو غير موجود', '', [], 404);
      }
      db.attendance = db.attendance.filter((a) => a.date !== snap.date).concat(snap.previousRecords);
      undoStore.delete(undoToken);
      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'attendance.undo',
        entity: 'AttendanceRecord',
        entityId: snap.date,
        before: null,
        after: { restoredCount: snap.previousRecords.length },
      });
      saveDatabase(db);
      sendOk(res, { restored: true, date: snap.date });
    })
  );

  // --- SMART PASTE PREVIEW & APPLY ---
  app.post(
    '/api/attendance/smart-paste/preview',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.write');
      const schema = z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        text: z.string().min(1, 'أدخل النص المراد تحليله'),
        targetGroupId: z.string().optional(),
        includeInactive: z.boolean().optional().default(false),
      });
      const input = schema.parse(req.body);
      const pasteHash = crypto.createHash('sha256').update(input.text.trim()).digest('hex');
      const lc = db.dayLifecycles[input.date];
      const duplicatePaste = Boolean(lc?.pasteHashes.includes(pasteHash));

      const supRefs = db.groups.map((g) => ({
        id: g.id,
        name: g.name,
        aliases: g.aliases,
        kind: g.kind,
      }));
      const parsed = parseSmartPaste(input.text, supRefs);

      const groupMap = new Map(db.groups.map((g) => [g.id, g.name]));
      const historyStats = new Map<
        string,
        { count: number; lastDate: string; lastGroupName?: string }
      >();
      for (const att of db.attendance) {
        if (att.deletedAt || att.status !== 'present' || att.date >= input.date) continue;
        const prev = historyStats.get(att.workerId);
        const grpName = att.groupId ? groupMap.get(att.groupId) : undefined;
        if (!prev) {
          historyStats.set(att.workerId, { count: 1, lastDate: att.date, lastGroupName: grpName });
        } else {
          prev.count += 1;
          if (att.date > prev.lastDate) {
            prev.lastDate = att.date;
            prev.lastGroupName = grpName;
          }
        }
      }

      const dormancyThreshold = db.settings.dormancyThresholdDays ?? 5;
      const workerRefs = db.workers.map((w) => {
        const stats = historyStats.get(w.id);
        const daysSinceLastPresent = stats ? diffDays(stats.lastDate, input.date) : undefined;
        const effGroupId = resolveEffectiveGroupForWorker(db, w, input.date);
        return {
          id: w.id,
          fullName: w.fullName,
          aliases: w.aliases,
          status: w.status,
          groupId: effGroupId,
          groupName: effGroupId ? groupMap.get(effGroupId) : undefined,
          lastSeen: stats
            ? stats.lastGroupName
              ? `${stats.lastDate} عند ${stats.lastGroupName}`
              : stats.lastDate
            : undefined,
          daysSinceLastPresent,
          isReturning:
            daysSinceLastPresent !== undefined && daysSinceLastPresent >= dormancyThreshold,
          attendanceCount: stats?.count ?? 0,
        };
      });

      const prevDate = getPreviousWorkingDate(db, input.date);
      const prevWorkerIds = prevDate
        ? db.attendance
            .filter((a) => !a.deletedAt && a.date === prevDate && a.status === 'present')
            .map((a) => a.workerId)
        : [];

      const allEntries = parsed.blocks.flatMap((b) => b.entries);
      const matches = matchWorkersForEntries(allEntries, workerRefs, db.rejectedMatchPairs, {
        targetGroupId: input.targetGroupId,
        yesterdayWorkerIds: prevWorkerIds,
        includeInactive: input.includeInactive,
      });

      const prevSet = new Set(prevWorkerIds);
      const matchedIds = new Set(matches.map((m) => m.selectedWorkerId).filter(Boolean) as string[]);
      const missingFromYesterday = [...prevSet]
        .filter((id) => !matchedIds.has(id))
        .map((id) => db.workers.find((w) => w.id === id)?.fullName)
        .filter(Boolean);

      sendOk(res, {
        pasteHash,
        duplicatePaste,
        parsed,
        matches,
        prevDate,
        missingFromYesterday,
      });
    })
  );

  app.post(
    '/api/attendance/smart-paste/apply',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.write');
      const schema = z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        pasteHash: z.string(),
        allowDuplicateOverride: z.boolean().optional(),
        operations: z.array(
          z.object({
            workerId: z.string().optional(),
            createWorkerName: z.string().optional(),
            trade: z.string().optional(),
            groupId: z.string().optional(),
            directiveKind: z.string().optional(),
            time: z.string().optional(),
            breakFrom: z.string().optional(),
            breakTo: z.string().optional(),
            conflictMode: z.enum(['replace', 'keep', 'append_segment']).default('replace'),
          })
        ),
      });
      const input = schema.parse(req.body);
      const lc = db.dayLifecycles[input.date];
      if (lc && lc.state === 'closed') {
        throw new AppError('DAY_LOCKED', `اليوم ${input.date} مغلق`, '', ['أعد فتح اليوم أولاً'], 409);
      }
      if (lc?.pasteHashes.includes(input.pasteHash) && !input.allowDuplicateOverride) {
        throw new AppError(
          'DUPLICATE_PASTE',
          'تم لصق نفس النص مسبقاً لهذا اليوم',
          'بصمة الرسالة مطابقة لعملية سابقة',
          ['تحقق من السجل أو فعّل خيار تجاوز التكرار'],
          409
        );
      }

      const undoToken = crypto.randomUUID();
      undoStore.set(undoToken, {
        date: input.date,
        previousRecords: db.attendance.filter((a) => a.date === input.date).map((a) => structuredClone(a)),
        createdBy: req.session!.userId,
      });

      const items: OperationResultItem[] = [];
      const rollNames: string[] = [];

      for (const op of input.operations) {
        let workerId = op.workerId;
        if (!workerId && op.createWorkerName) {
          const existing = db.workers.find(
            (w) => normalizeArabic(w.fullName) === normalizeArabic(op.createWorkerName!)
          );
          if (existing) {
            workerId = existing.id;
          } else {
            workerId = crypto.randomUUID();
            db.workers.push({
              id: workerId,
              employeeNo: `${db.settings.employeeNoPrefix}${String(db.workers.length + 1).padStart(4, '0')}`,
              fullName: op.createWorkerName.trim(),
              nameQuality: 'verified',
              aliases: [],
              trade: op.trade ?? 'عامل',
              hireDate: input.date,
              firstSeenDate: input.date,
              creationSource: `تفقد/لصق ذكي ${input.date}`,
              status: 'active',
              statusHistory: [
                {
                  status: 'active',
                  effectiveDate: input.date,
                  reason: 'إضافة من اللصق الذكي',
                  byUserId: req.session!.userId,
                  changedAt: new Date().toISOString(),
                },
              ],
              defaultGroupId: op.groupId,
              roleFlags: { leader: false, safety: false, supervision: false },
              documents: [],
              customFields: {},
              createdAt: new Date().toISOString(),
            });
          }
        }

        if (!workerId) continue;
        const worker = db.workers.find((w) => w.id === workerId);
        if (!worker) {
          items.push({ id: workerId, label: workerId, status: 'fail', message: 'العامل غير موجود' });
          continue;
        }
        rollNames.push(worker.fullName);

        const idx = db.attendance.findIndex((a) => a.date === input.date && a.workerId === workerId);
        const wasSoftDeleted = idx >= 0 && Boolean(db.attendance[idx].deletedAt);
        const rec: AttendanceRecord =
          idx >= 0 && !wasSoftDeleted
            ? db.attendance[idx]
            : {
                id: idx >= 0 ? db.attendance[idx].id : crypto.randomUUID(),
                date: input.date,
                workerId,
                status: 'present',
                segments: [],
                breaks: [],
                groupId: op.groupId ?? resolveEffectiveGroupForWorker(db, worker, input.date),
                source: 'smart_paste',
                version: idx >= 0 ? db.attendance[idx].version : 0,
                updatedBy: req.session!.userId,
                updatedAt: new Date().toISOString(),
              };

        if (op.groupId) rec.groupId = op.groupId;

        const kind = op.directiveKind ?? 'allPresent';
        if (kind === 'absent') rec.status = 'absent';
        else if (kind === 'leave') rec.status = 'leave_approved';
        else if (kind === 'sick') rec.status = 'sick';
        else if (kind === 'halfDay') {
          rec.status = 'present';
          rec.note = 'نصف يوم';
        } else if (kind === 'checkIn' && op.time) {
          rec.status = 'present';
          if (rec.segments.length === 0 || op.conflictMode === 'append_segment') {
            rec.segments.push({ in: op.time, source: 'smart_paste' });
          } else if (op.conflictMode === 'replace') {
            rec.segments[0] = { ...rec.segments[0], in: op.time, assumed: false };
          }
        } else if (kind === 'checkOut' && op.time) {
          rec.status = 'present';
          if (rec.segments.length === 0) {
            const shift = resolveShiftForDate(db, input.date, resolveDayType(db, input.date));
            rec.segments.push({ in: shift.start, out: op.time, assumed: true });
          } else if (op.conflictMode !== 'keep') {
            const last = rec.segments.length - 1;
            rec.segments[last] = { ...rec.segments[last], out: op.time };
          }
        } else if (kind === 'break' && op.breakFrom && op.breakTo) {
          rec.breaks.push({ start: op.breakFrom, end: op.breakTo, kind: 'lunch', countedAsWork: false });
        } else {
          rec.status = 'present';
        }

        rec.deletedAt = undefined;
        rec.deletedBy = undefined;
        rec.deleteReason = undefined;
        rec.version += 1;
        rec.updatedBy = req.session!.userId;
        rec.updatedAt = new Date().toISOString();
        stampAttendanceSnapshots(db, rec, input.date);
        if (idx >= 0) db.attendance[idx] = rec;
        else db.attendance.push(rec);

        const warnMsg =
          worker.status === 'suspended' || worker.status === 'disabled'
            ? 'العامل معطل — يرجى مراجعة تفعيله'
            : 'تم التسجيل';
        items.push({
          id: workerId,
          label: worker.fullName,
          status: worker.status === 'suspended' || worker.status === 'disabled' ? 'warn' : 'ok',
          message: warnMsg,
        });
      }

      const inv = checkDatabaseDayInvariants(db, input.date);
      if (!inv.ok) {
        throw new AppError('VALIDATION_ERROR', 'تعارض سلامة سجل اليوم', inv.errors.join(' · '), [], 400);
      }

      if (!db.dayLifecycles[input.date]) {
        db.dayLifecycles[input.date] = {
          date: input.date,
          state: 'entered',
          rollCallNames: [],
          pasteHashes: [],
          snapshots: [],
        };
      } else if (db.dayLifecycles[input.date].state === 'draft') {
        db.dayLifecycles[input.date].state = 'entered';
      }
      db.dayLifecycles[input.date].pasteHashes.push(input.pasteHash);
      db.dayLifecycles[input.date].rollCallNames = Array.from(
        new Set([...db.dayLifecycles[input.date].rollCallNames, ...rollNames])
      );

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'attendance.smart_paste.apply',
        entity: 'AttendanceRecord',
        entityId: input.date,
        before: null,
        after: { count: items.length },
      });
      saveDatabase(db);
      sendOk(res, buildOperationResult(items, undoToken));
    })
  );

  // --- DAY CLOSE / REOPEN / RESTORE ---
  app.post(
    '/api/days/:date/close',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.close');
      const date = req.params.date;
      const { overrideReason } = z.object({ overrideReason: z.string().optional() }).parse(req.body ?? {});

      const readiness = checkDayClosingReadiness(db, date);
      if (!readiness.canClose && !overrideReason?.trim()) {
        throw new AppError(
          'VALIDATION_ERROR',
          'لا يمكن إغلاق اليوم لوجود نواقص إلزامية',
          readiness.blockers.join(' · '),
          ['أكمل النواقص أو أدخل سبب التجاوز لإغلاق اليوم بصفة غير نهائية'],
          400
        );
      }

      if (!db.dayLifecycles[date]) {
        db.dayLifecycles[date] = {
          date,
          state: 'entered',
          rollCallNames: [],
          pasteHashes: [],
          snapshots: [],
        };
      }
      const lc = db.dayLifecycles[date];
      const activeDayRecords = db.attendance.filter((a) => a.date === date && !a.deletedAt);
      const workerNames: Record<string, { fullName: string; trade: string }> = {};
      const groupNames: Record<string, { name: string; kind: string; engineerName?: string }> = {};

      for (const rec of activeDayRecords) {
        stampAttendanceSnapshots(db, rec, date);
        const w = db.workers.find((x) => x.id === rec.workerId);
        if (w) workerNames[w.id] = { fullName: w.fullName, trade: w.trade };
        if (rec.groupId) {
          const g = db.groups.find((x) => x.id === rec.groupId);
          if (g) {
            groupNames[g.id] = {
              name: g.name,
              kind: g.kind,
              engineerName: resolveEffectiveGroupEngineer(db, g.id, date),
            };
          }
        }
      }

      const dayRecords = activeDayRecords.map((a) => structuredClone(a));
      lc.snapshots.push({
        version: lc.snapshots.length + 1,
        createdAt: new Date().toISOString(),
        byUserId: req.session!.userId,
        reason: overrideReason ? `إغلاق مع تجاوز: ${overrideReason}` : 'إغلاق يومي معتمد',
        records: dayRecords,
        workerNames,
        groupNames,
        groupEngineerOverrides: lc.groupEngineerOverrides ? structuredClone(lc.groupEngineerOverrides) : undefined,
      });
      lc.state = 'closed';
      lc.closedAt = new Date().toISOString();
      lc.closedBy = req.session!.userId;
      syncClosedDayEquipmentSnapshot(db, date);

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'day.close',
        entity: 'DayLifecycle',
        entityId: date,
        before: null,
        after: { state: 'closed', version: lc.snapshots.length, overrideReason },
      });
      saveDatabase(db);
      sendOk(res, lc);
    })
  );

  app.post(
    '/api/days/:date/reopen',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.reopen');
      const date = req.params.date;
      const { reason } = z
        .object({
          reason: z.string().min(3, 'يرجى كتابة سبب إعادة فتح اليوم'),
        })
        .parse(req.body);

      const lc = db.dayLifecycles[date];
      if (!lc) {
        throw new AppError('NOT_FOUND', 'سجل اليوم غير موجود', '', [], 404);
      }

      const dayRecords = db.attendance.filter((a) => a.date === date).map((a) => structuredClone(a));
      lc.snapshots.push({
        version: lc.snapshots.length + 1,
        createdAt: new Date().toISOString(),
        byUserId: req.session!.userId,
        reason: `إعادة فتح: ${reason}`,
        records: dayRecords,
      });
      lc.state = 'reopened';
      lc.reopenReason = reason;

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'day.reopen',
        entity: 'DayLifecycle',
        entityId: date,
        before: { state: 'closed' },
        after: { state: 'reopened', reason },
      });
      saveDatabase(db);
      sendOk(res, { lifecycle: lc });
    })
  );

  // --- EQUIPMENT & CONTRACTORS ---
  app.post(
    '/api/contractors',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'equipment.write');
      const input = z
        .object({
          name: z.string().min(2, 'اسم المقاول مطلوب'),
          contactName: z.string().optional(),
          phone: z.string().optional(),
          classification: z.string().optional(),
          notes: z.string().optional(),
        })
        .parse(req.body);
      const norm = normalizeArabic(input.name);
      const dup = db.contractors.find((c) => normalizeArabic(c.name) === norm);
      if (dup) {
        throw new AppError('CONFLICT', `المقاول "${input.name}" مسجل مسبقاً`, '', [], 409);
      }
      const contractor = {
        id: crypto.randomUUID(),
        ...input,
        name: input.name.trim(),
        sortOrder: db.contractors.length + 1,
        lifecycleState: 'active' as const,
        createdAt: new Date().toISOString(),
      };
      db.contractors.push(contractor);
      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'contractor.create',
        entity: 'Contractor',
        entityId: contractor.id,
        before: null,
        after: contractor,
      });
      saveDatabase(db);
      sendOk(res, contractor, 201);
    })
  );

  app.post(
    '/api/equipment/approve-extracted',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'equipment.write');
      const input = z
        .object({
          contractors: z
            .array(z.object({ id: z.string().min(1), name: z.string().min(2), sortOrder: z.number().int().optional() }))
            .optional(),
          equipment: z
            .array(
              z.object({
                id: z.string().min(1),
                name: z.string().min(1),
                equipmentClass: z.string().optional(),
                contractorId: z.string().optional(),
                code: z.string().optional(),
                sortOrder: z.number().int().optional(),
                isDaily: z.boolean().optional(),
              })
            )
            .optional(),
        })
        .parse(req.body ?? {});

      const before = { fleetReviewCompleted: db.settings.fleetReviewCompleted, count: db.equipment.length };

      if (input.contractors) {
        for (const uc of input.contractors) {
          const found = db.contractors.find((c) => c.id === uc.id);
          if (found) {
            found.name = uc.name.trim();
            if (uc.sortOrder !== undefined) found.sortOrder = uc.sortOrder;
          }
        }
      }
      if (input.equipment) {
        for (const ue of input.equipment) {
          const found = db.equipment.find((e) => e.id === ue.id);
          if (found) {
            found.name = ue.name.trim();
            if (ue.equipmentClass) found.equipmentClass = ue.equipmentClass.trim();
            if (ue.contractorId !== undefined) {
              found.contractorId = ue.contractorId || undefined;
              found.groupKey = ue.contractorId || 'unassigned';
            }
            if (ue.code !== undefined) found.code = ue.code.trim();
            if (ue.sortOrder !== undefined) found.sortOrder = ue.sortOrder;
            if (ue.isDaily !== undefined) found.isDaily = ue.isDaily;
          }
        }
        db.equipment.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));
      }

      db.settings.fleetReviewCompleted = true;
      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'equipment.fleet_review_approved',
        entity: 'SystemSettings',
        entityId: 'fleetReviewCompleted',
        before,
        after: { fleetReviewCompleted: true, equipmentCount: db.equipment.length },
      });
      saveDatabase(db);
      sendOk(res, { fleetReviewCompleted: true, contractors: db.contractors, equipment: db.equipment });
    })
  );

  app.post(
    '/api/equipment',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'equipment.write');
      const input = z
        .object({
          code: z.string().optional().default(''),
          name: z.string().min(1, 'اسم الآلية مطلوب').max(80),
          equipmentClass: z.string().min(1).default('آلية موقع'),
          ownership: z.enum(['owned', 'hired']).default('hired'),
          contractorId: z.string().optional(),
          newContractorName: z.string().optional(),
          operatorPolicy: z.enum(['with_operator', 'without_operator']).default('with_operator'),
          defaultBreakMode: z.enum(['unknown', 'taken', 'none']).default('taken'),
          isDaily: z.boolean().optional().default(true),
          isTemporary: z.boolean().optional().default(false),
          temporaryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          insertAfterEquipmentId: z.string().optional(),
          allowDuplicateOverride: z.boolean().optional().default(false),
          notes: z.string().optional(),
        })
        .parse(req.body);

      let contractorId = input.contractorId || undefined;
      if (!contractorId && input.newContractorName?.trim()) {
        const normC = normalizeArabic(input.newContractorName);
        const existingC = db.contractors.find((c) => normalizeArabic(c.name) === normC);
        if (existingC) {
          contractorId = existingC.id;
        } else {
          const newC = {
            id: crypto.randomUUID(),
            name: input.newContractorName.trim(),
            sortOrder: db.contractors.length + 1,
            lifecycleState: 'active' as const,
            createdAt: new Date().toISOString(),
          };
          db.contractors.push(newC);
          contractorId = newC.id;
        }
      }

      const activeCatalog = db.equipment.filter((e) => (e.status ?? 'active') !== 'archived');
      const dupCheck = findSimilarEquipment(input.name, contractorId, activeCatalog);
      if (dupCheck.exactMatch && !input.allowDuplicateOverride) {
        const dupContractor =
          db.contractors.find((c) => c.id === dupCheck.exactMatch!.contractorId)?.name ?? 'بدون مقاول';
        throw new AppError(
          'CONFLICT',
          `توجد آلية مطابقة باسم "${dupCheck.exactMatch.name}" تحت جهة «${dupContractor}»`,
          dupCheck.similar.length
            ? `أسماء مشابهة: ${dupCheck.similar.map((s) => s.item.name).join('، ')}`
            : 'تأكد من عدم تكرار نفس الآلية أو اختر اسماً مميزاً مثل رقم اللوحة',
          ['استخدم الاسم المميز أو فعّل خيار التأكيد لإضافتها رغم التشابه'],
          409
        );
      }

      const isTemporary = Boolean(input.isTemporary);
      const isDaily = isTemporary ? false : Boolean(input.isDaily);
      const effectiveDate = input.effectiveDate ?? todayDamascus();
      const tempDate = isTemporary ? input.temporaryDate ?? effectiveDate : undefined;

      // Register any custom type in extendable vocabulary automatically
      const trimmedClass = input.equipmentClass.trim();
      db.settings.vocabularies.equipmentTypes ??= [];
      if (
        trimmedClass &&
        !db.settings.vocabularies.equipmentTypes.some(
          (t) => normalizeArabic(t.label) === normalizeArabic(trimmedClass)
        )
      ) {
        db.settings.vocabularies.equipmentTypes.push({ code: trimmedClass, label: trimmedClass });
      }

      // Calculate placement order
      let targetSortOrder = db.equipment.length + 1;
      if (input.insertAfterEquipmentId) {
        const afterIdx = db.equipment.findIndex((e) => e.id === input.insertAfterEquipmentId);
        if (afterIdx >= 0) {
          targetSortOrder = (db.equipment[afterIdx].sortOrder ?? afterIdx + 1) + 1;
          for (const e of db.equipment) {
            if ((e.sortOrder ?? 9999) >= targetSortOrder) {
              e.sortOrder = (e.sortOrder ?? 9999) + 1;
            }
          }
        }
      } else if (contractorId) {
        const sameGroup = db.equipment.filter((e) => e.contractorId === contractorId);
        if (sameGroup.length > 0) {
          const maxGroupSort = Math.max(...sameGroup.map((e) => e.sortOrder ?? 0));
          targetSortOrder = maxGroupSort + 1;
          for (const e of db.equipment) {
            if ((e.sortOrder ?? 9999) >= targetSortOrder && e.contractorId !== contractorId) {
              e.sortOrder = (e.sortOrder ?? 9999) + 1;
            }
          }
        }
      }

      const item: EquipmentItem = {
        id: crypto.randomUUID(),
        code: input.code.trim(),
        name: input.name.trim(),
        equipmentClass: trimmedClass,
        ownership: contractorId ? 'hired' : input.ownership,
        contractorId,
        groupKey: contractorId ?? 'unassigned',
        isDaily,
        sortOrder: targetSortOrder,
        isTemporary,
        temporaryDate: tempDate,
        createdEffectiveDate: isDaily ? effectiveDate : undefined,
        notes: input.notes?.trim(),
        operatorPolicy: input.operatorPolicy,
        defaultBreakMode: input.defaultBreakMode,
        active: true,
        status: 'active',
        lifecycleState: 'active',
        createdAt: new Date().toISOString(),
      };
      db.equipment.push(item);
      db.equipment.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));

      if (isDaily) {
        propagateNewDailyEquipmentToOpenDays(db, item, effectiveDate, req.session!.userId);
      } else if (isTemporary && tempDate && db.dayLifecycles[tempDate]?.state !== 'closed') {
        db.equipmentLogs.push({
          id: crypto.randomUUID(),
          date: tempDate,
          equipmentId: item.id,
          workState: 'unset',
          breakMode: item.defaultBreakMode,
          version: 1,
          updatedAt: new Date().toISOString(),
          updatedBy: req.session!.userId,
        });
      }

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'equipment.create',
        entity: 'EquipmentItem',
        entityId: item.id,
        before: null,
        after: item,
      });
      saveDatabase(db);
      sendOk(res, { item, similar: dupCheck.similar.map((s) => s.item.name) }, 201);
    })
  );

  app.patch(
    '/api/equipment/:id',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'equipment.write');
      const eq = db.equipment.find((e) => e.id === req.params.id);
      if (!eq) {
        throw new AppError('NOT_FOUND', 'الآلية غير موجودة', '', [], 404);
      }
      const before = structuredClone(eq);
      const input = z
        .object({
          name: z.string().min(1).optional(),
          code: z.string().optional(),
          equipmentClass: z.string().min(1).optional(),
          contractorId: z.string().nullable().optional(),
          isDaily: z.boolean().optional(),
          isTemporary: z.boolean().optional(),
          temporaryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
          defaultBreakMode: z.enum(['unknown', 'taken', 'none']).optional(),
          notes: z.string().nullable().optional(),
          promoteEffectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
        .parse(req.body);

      if (input.name !== undefined) eq.name = input.name.trim();
      if (input.code !== undefined) eq.code = input.code.trim();
      if (input.equipmentClass !== undefined) eq.equipmentClass = input.equipmentClass.trim();
      if (input.contractorId !== undefined) {
        eq.contractorId = input.contractorId || undefined;
        eq.groupKey = eq.contractorId ?? 'unassigned';
      }
      if (input.defaultBreakMode !== undefined) eq.defaultBreakMode = input.defaultBreakMode;
      if (input.notes !== undefined) eq.notes = input.notes?.trim() || undefined;

      if (input.isDaily !== undefined) {
        eq.isDaily = input.isDaily;
        if (input.isDaily) {
          eq.isTemporary = false;
          eq.temporaryDate = undefined;
          eq.createdEffectiveDate ??= input.promoteEffectiveDate ?? todayDamascus();
          propagateNewDailyEquipmentToOpenDays(
            db,
            eq,
            input.promoteEffectiveDate ?? todayDamascus(),
            req.session!.userId
          );
        }
      }
      if (input.isTemporary !== undefined) {
        eq.isTemporary = input.isTemporary;
        if (input.isTemporary) eq.isDaily = false;
      }
      if (input.temporaryDate !== undefined) {
        eq.temporaryDate = input.temporaryDate || undefined;
      }

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'equipment.update',
        entity: 'EquipmentItem',
        entityId: eq.id,
        before,
        after: eq,
      });
      saveDatabase(db);
      sendOk(res, eq);
    })
  );

  app.post(
    '/api/equipment/reorder',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'equipment.write');
      const input = z
        .object({
          orderedIds: z.array(z.string().min(1)).min(1),
          contractorOrderIds: z.array(z.string().min(1)).optional(),
        })
        .parse(req.body);
      reorderEquipmentFleet(db, {
        orderedIds: input.orderedIds,
        contractorOrderIds: input.contractorOrderIds,
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
      });
      saveDatabase(db);
      sendOk(res, { reordered: true, equipment: db.equipment });
    })
  );

  app.post(
    '/api/equipment/merge',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'equipment.write');
      const input = z
        .object({
          sourceEquipmentId: z.string().min(1),
          targetEquipmentId: z.string().min(1),
          reason: z.string().min(2, 'سبب الدمج مطلوب'),
        })
        .parse(req.body);
      const merged = mergeEquipmentEntities(db, {
        ...input,
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
      });
      saveDatabase(db);
      sendOk(res, merged);
    })
  );

  app.post(
    '/api/equipment-logs/upsert',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'equipment.write');
      const input = z
        .object({
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          equipmentId: z.string().min(1),
          workState: z.enum(['unset', 'worked', 'not_worked', 'standby', 'breakdown', 'stopped', 'idle']),
          breakMode: z.enum(['unknown', 'taken', 'none']).default('taken'),
          notWorkedReason: z.string().optional(),
          startTime: z.string().optional(),
          breakStart: z.string().optional(),
          breakEnd: z.string().optional(),
          endTime: z.string().optional(),
          allowOvernight: z.boolean().optional(),
          overrideReason: z.string().optional(),
          operatorName: z.string().optional(),
          areaId: z.string().optional(),
          tripsCount: z.number().int().nonnegative().optional(),
          notes: z.string().optional(),
        })
        .parse(req.body);

      const dayType = resolveDayType(db, input.date);
      const log = upsertEquipmentLogEntry(db, {
        ...input,
        dayType,
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
      });

      const evalRes = evaluateEquipmentLog({
        log: {
          workState: log.workState,
          breakMode: log.breakMode,
          notWorkedReason: log.notWorkedReason,
          startTime: log.startTime,
          breakStart: log.breakStart,
          breakEnd: log.breakEnd,
          endTime: log.endTime,
          allowOvernight: log.allowOvernight,
          overrideReason: log.overrideReason,
          tripsCount: log.tripsCount,
        },
        dayType,
        maxDailyMinutes: db.settings.maxEquipmentDailyMinutes ?? 840,
      });

      saveDatabase(db);
      sendOk(res, {
        ...log,
        netMinutes: evalRes.netMinutes,
        standbyMinutes: evalRes.standbyMinutes,
        flags: evalRes.flags,
        issues: evalRes.issues,
        hasCriticalWithoutOverride: evalRes.hasCriticalWithoutOverride,
      });
    })
  );

  app.post(
    '/api/equipment-logs/bulk',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'equipment.write');
      const input = z
        .object({
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          equipmentIds: z.array(z.string()).default([]),
          action: z.enum(['set_times', 'copy_yesterday', 'mark_not_worked', 'clear']),
          startTime: z.string().optional(),
          breakStart: z.string().optional(),
          breakEnd: z.string().optional(),
          endTime: z.string().optional(),
          breakMode: z.enum(['unknown', 'taken', 'none']).optional(),
          notWorkedReason: z.string().optional(),
          sourceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
        .parse(req.body);

      const result = bulkUpdateEquipmentLogs(db, {
        ...input,
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
      });
      saveDatabase(db);
      sendOk(res, result);
    })
  );

  app.post(
    '/api/equipment-logs/undo',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'equipment.write');
      const { undoToken } = z.object({ undoToken: z.string().min(1) }).parse(req.body);
      const date = undoEquipmentBulk(db, {
        undoToken,
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
      });
      saveDatabase(db);
      sendOk(res, { restored: true, date });
    })
  );

  // --- EQUIPMENT DAILY & PERIOD VERIFIED REPORTS & ARCHIVE ---
  app.get(
    '/api/equipment-reports/daily/preview',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'equipment.read');
      const date =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : todayDamascus();
      if (db.dayLifecycles[date]?.state !== 'closed') {
        const ensured = ensureDailyEquipmentLogs(db, date, req.session!.userId);
        if (ensured.createdCount > 0) saveDatabase(db);
      }
      const model = buildDayEquipmentModel(db, date);
      const invariants = checkEquipmentReportInvariants(model);
      sendOk(res, { model, invariants });
    })
  );

  app.post(
    '/api/equipment-reports/daily/export',
    authMiddleware,
    asyncHandler(async (req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'reports.export');
      const input = z
        .object({
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          format: z.enum(['xlsx', 'pdf']).default('xlsx'),
        })
        .parse(req.body);

      if (db.dayLifecycles[input.date]?.state !== 'closed') {
        ensureDailyEquipmentLogs(db, input.date, req.session!.userId);
      }
      const model = buildDayEquipmentModel(db, input.date);
      const invariants = checkEquipmentReportInvariants(model);
      if (!invariants.ok) {
        db.errorLogs.push({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          requestId: req.requestId ?? '',
          code: 'REPORT_INVARIANT_FAILED',
          message: 'فشل التحقق من تكامل بيانات تقرير الآليات اليومي',
          cause: invariants.errors.join(' · '),
          actorId: req.session!.userId,
        });
        saveDatabase(db);
        throw new AppError(
          'INTERNAL_ERROR',
          'فشل التحقق من اكتمال آليات اليوم في التقرير',
          invariants.errors.join(' · '),
          ['تأكد من تطابق الأسطول وسجلات اليوم وأعد المحاولة'],
          500
        );
      }

      const out =
        input.format === 'pdf'
          ? await generateEquipmentDailyPdf(model)
          : await generateEquipmentDailyExcel(model);

      if (!out.verification.verified) {
        db.errorLogs.push({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          requestId: req.requestId ?? '',
          code: 'REPORT_VERIFICATION_FAILED',
          message: `فشل التحقق بعد التوليد لملف ${input.format.toUpperCase()}`,
          cause: out.verification.errors.join(' · '),
          actorId: req.session!.userId,
        });
        saveDatabase(db);
        throw new AppError(
          'INTERNAL_ERROR',
          'فشل التحقق من مطابقة الملف المصدّر لبيانات الشاشة — تم إيقاف التصدير',
          out.verification.errors.join(' · '),
          ['تم تسجيل الخطأ في سجل الأخطاء للمراجعة'],
          500
        );
      }

      const prevVersions = db.reportArchive.filter(
        (r) => r.kind === 'equipment_daily' && r.dateOrPeriod === input.date
      );
      const version = prevVersions.length + 1;
      const ext = input.format;
      const fileName = `تقرير_عمل_الآليات_${input.date}_v${version}.${ext}`;
      const title = `${model.title} — ${input.date} (${ext.toUpperCase()} · v${version})${
        model.isDraft ? ' [غير نهائي]' : ''
      }`;
      const base64 = out.buffer.toString('base64');

      const archiveEntry = {
        id: crypto.randomUUID(),
        kind: 'equipment_daily' as const,
        dateOrPeriod: input.date,
        title,
        fingerprint: out.verification.fingerprint,
        rowCount: out.verification.rowCount,
        verified: true,
        isDraft: model.isDraft,
        version,
        format: ext,
        fileName,
        fileBase64: base64,
        reportModelJson: model,
        createdBy: req.session!.displayName,
        createdAt: new Date().toISOString(),
      };
      db.reportArchive.push(archiveEntry);

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: `report.equipment_daily.export.${ext}`,
        entity: 'ReportArchive',
        entityId: archiveEntry.id,
        before: null,
        after: {
          title,
          version,
          format: ext,
          fingerprint: archiveEntry.fingerprint,
          rowCount: archiveEntry.rowCount,
        },
      });
      saveDatabase(db);

      sendOk(res, {
        archiveId: archiveEntry.id,
        version,
        fileName,
        base64,
        verification: out.verification,
      });
    })
  );

  app.post(
    '/api/equipment-reports/period/preview',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'equipment.read');
      const input = z
        .object({
          from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          equipmentIds: z.array(z.string()).optional(),
          contractorIds: z.array(z.string()).optional(),
          types: z.array(z.string()).optional(),
        })
        .parse(req.body);
      const report = computeEquipmentPeriodReport(db, input);
      sendOk(res, report);
    })
  );

  app.post(
    '/api/equipment-reports/period/export',
    authMiddleware,
    asyncHandler(async (req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'reports.export');
      const input = z
        .object({
          from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          equipmentIds: z.array(z.string()).optional(),
          contractorIds: z.array(z.string()).optional(),
          types: z.array(z.string()).optional(),
        })
        .parse(req.body);
      const report = computeEquipmentPeriodReport(db, input);
      const out = await generateEquipmentPeriodExcel(db, report);
      if (!out.verification.verified) {
        db.errorLogs.push({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          requestId: req.requestId ?? '',
          code: 'REPORT_VERIFICATION_FAILED',
          message: 'فشل التحقق من تقرير الفترة للآليات',
          cause: out.verification.errors.join(' · '),
          actorId: req.session!.userId,
        });
        saveDatabase(db);
        throw new AppError(
          'INTERNAL_ERROR',
          'فشل التحقق من تقرير الفترة للآليات',
          out.verification.errors.join(' · '),
          [],
          500
        );
      }

      const periodKey = `${report.from}_${report.to}`;
      const version =
        db.reportArchive.filter((r) => r.kind === 'equipment_period' && r.dateOrPeriod === periodKey)
          .length + 1;
      const fileName = `تقرير_فترة_الآليات_${report.from}_${report.to}_v${version}.xlsx`;
      const base64 = out.buffer.toString('base64');
      const archiveEntry = {
        id: crypto.randomUUID(),
        kind: 'equipment_period' as const,
        dateOrPeriod: periodKey,
        title: `تقرير فترة الآليات (${report.from} إلى ${report.to}) — v${version}`,
        fingerprint: out.verification.fingerprint,
        rowCount: out.verification.rowCount,
        verified: true,
        isDraft: false,
        version,
        format: 'xlsx' as const,
        fileName,
        fileBase64: base64,
        reportModelJson: report,
        createdBy: req.session!.displayName,
        createdAt: new Date().toISOString(),
      };
      db.reportArchive.push(archiveEntry);
      saveDatabase(db);

      sendOk(res, {
        archiveId: archiveEntry.id,
        version,
        fileName,
        base64,
        verification: out.verification,
      });
    })
  );

  app.get(
    '/api/equipment-reports/archive/:id/download',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'reports.export');
      const entry = db.reportArchive.find((r) => r.id === req.params.id);
      if (!entry) {
        throw new AppError('NOT_FOUND', 'النسخة المؤرشفة غير موجودة', '', [], 404);
      }
      sendOk(res, {
        id: entry.id,
        fileName: entry.fileName ?? `${entry.kind}_${entry.dateOrPeriod}.xlsx`,
        base64: entry.fileBase64 ?? '',
        fingerprint: entry.fingerprint,
        reportModelJson: entry.reportModelJson,
      });
    })
  );

  app.get(
    '/api/equipment-reports/archive/compare',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'reports.export');
      const idA = String(req.query.a ?? '');
      const idB = String(req.query.b ?? '');
      const a = db.reportArchive.find((r) => r.id === idA);
      const b = db.reportArchive.find((r) => r.id === idB);
      if (!a || !b) {
        throw new AppError('NOT_FOUND', 'أحد التقريرين المختارين للمقارنة غير موجود', '', [], 404);
      }
      const modA = a.reportModelJson as { rows?: any[] } | undefined;
      const modB = b.reportModelJson as { rows?: any[] } | undefined;
      const rowsA = modA?.rows ?? [];
      const rowsB = modB?.rows ?? [];
      const mapA = new Map(rowsA.map((r) => [r.equipmentId, r]));
      const mapB = new Map(rowsB.map((r) => [r.equipmentId, r]));
      const allIds = Array.from(new Set([...mapA.keys(), ...mapB.keys()]));

      const diffs: {
        equipmentId: string;
        equipmentName: string;
        field: string;
        before: string;
        after: string;
      }[] = [];

      for (const eqId of allIds) {
        const ra = mapA.get(eqId);
        const rb = mapB.get(eqId);
        if (!ra) {
          diffs.push({
            equipmentId: eqId,
            equipmentName: rb.equipmentName,
            field: 'إضافة آلية',
            before: 'غير موجودة',
            after: rb.workStateLabelAr,
          });
          continue;
        }
        if (!rb) {
          diffs.push({
            equipmentId: eqId,
            equipmentName: ra.equipmentName,
            field: 'إزالة آلية',
            before: ra.workStateLabelAr,
            after: 'غير موجودة',
          });
          continue;
        }
        for (const [fKey, fLabel] of [
          ['workStateLabelAr', 'الحالة'],
          ['startTime', 'دخول'],
          ['breakStart', 'بدء استراحة'],
          ['breakEnd', 'نهاية استراحة'],
          ['endTime', 'خروج'],
          ['netFormatted', 'الصافي'],
          ['notes', 'ملاحظات'],
        ] as const) {
          const va = String(ra[fKey] ?? '');
          const vb = String(rb[fKey] ?? '');
          if (va !== vb) {
            diffs.push({
              equipmentId: eqId,
              equipmentName: rb.equipmentName || ra.equipmentName,
              field: fLabel,
              before: va || '—',
              after: vb || '—',
            });
          }
        }
      }

      sendOk(res, {
        a: { id: a.id, title: a.title, fingerprint: a.fingerprint, createdAt: a.createdAt },
        b: { id: b.id, title: b.title, fingerprint: b.fingerprint, createdAt: b.createdAt },
        diffs,
      });
    })
  );

  // --- REPORTS, HOURS SUMMARY & VERIFICATION ---
  const hoursSummaryQuerySchema = z.object({
    type: z.enum(['worker', 'group', 'contractor', 'equipment', 'area', 'project']),
    targetIds: z.array(z.string()).default([]),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    includeEquipment: z.boolean().optional(),
  });

  app.post(
    '/api/hours-summary/preview',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.read');
      const input = hoursSummaryQuerySchema.parse(req.body);
      const result = computeHoursSummary(db, input);
      sendOk(res, result);
    })
  );

  app.post(
    '/api/hours-summary/export',
    authMiddleware,
    asyncHandler(async (req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'reports.export');
      const input = hoursSummaryQuerySchema.parse(req.body);
      const summary = computeHoursSummary(db, input);
      const out = await generateHoursSummaryExcel(db, summary, req.session!.displayName);
      const title = `ملخص الحضور والساعات (${summary.scopeLabelAr}) — ${summary.from} إلى ${summary.to}`;

      db.reportArchive.push({
        id: crypto.randomUUID(),
        kind: 'hours_summary',
        dateOrPeriod: `${summary.from}_${summary.to}`,
        title,
        fingerprint: out.verification.fingerprint,
        rowCount: out.verification.rowCount,
        verified: out.verification.verified,
        isDraft: summary.openDaysInRange.length > 0,
        createdBy: req.session!.displayName,
        createdAt: new Date().toISOString(),
      });
      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'report.hours_summary.export',
        entity: 'ReportArchive',
        entityId: out.verification.fingerprint,
        before: null,
        after: { title, verified: out.verification.verified, rowCount: out.verification.rowCount },
      });
      saveDatabase(db);

      sendOk(res, {
        fileName: `ملخص_الحضور_والساعات_${summary.from}_${summary.to}.xlsx`,
        base64: out.buffer.toString('base64'),
        verification: out.verification,
      });
    })
  );

  app.get(
    '/api/reports/daily-roster/preview',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'reports.export');
      const date = typeof req.query.date === 'string' ? req.query.date : todayDamascus();
      const showEmptyGroups =
        req.query.showEmptyGroups === 'true'
          ? true
          : req.query.showEmptyGroups === 'false'
          ? false
          : undefined;
      const model = buildDayReportModelFromDb(db, date, { showEmptyGroups });
      const invariants = checkDayInvariants(model);
      sendOk(res, { model, invariants });
    })
  );

  app.post(
    '/api/reports/export',
    authMiddleware,
    asyncHandler(async (req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'reports.export');
      const schema = z.object({
        kind: z.enum(['daily_roster', 'equipment_timesheet']),
        date: z.string().optional(),
        showEmptyGroups: z.boolean().optional(),
      });
      const input = schema.parse(req.body);
      const date = input.date ?? todayDamascus();

      let fileName = `asik_report_${date}.xlsx`;
      let title = '';
      let buffer: Buffer;
      let verification;

      if (input.kind === 'daily_roster') {
        const model = buildDayReportModelFromDb(db, date, { showEmptyGroups: input.showEmptyGroups });
        const out = await generateDailyRosterWorkbook(model);
        buffer = out.buffer;
        verification = out.verification;
        fileName = `توزيع_العمال_${date}.xlsx`;
        title = `تقرير التوزيع اليومي — ${date}`;
      } else {
        if (db.dayLifecycles[date]?.state !== 'closed') {
          ensureDailyEquipmentLogs(db, date, req.session!.userId);
        }
        const out = await generateEquipmentTimesheetExcel(db, date);
        buffer = out.buffer;
        verification = out.verification;
        if (!verification.verified) {
          throw new AppError(
            'INTERNAL_ERROR',
            'فشل التحقق من ملف الآليات المصدّر',
            verification.errors.join(' · '),
            [],
            500
          );
        }
        fileName = `استمارة_الآليات_${date}.xlsx`;
        title = `استمارة الآليات اليومية — ${date}`;
      }

      const base64 = buffer.toString('base64');
      db.reportArchive.push({
        id: crypto.randomUUID(),
        kind: input.kind,
        dateOrPeriod: date,
        title,
        fingerprint: verification.fingerprint,
        rowCount: verification.rowCount,
        verified: verification.verified,
        isDraft: db.dayLifecycles[date]?.state !== 'closed',
        fileName,
        fileBase64: base64,
        createdBy: req.session!.displayName,
        createdAt: new Date().toISOString(),
      });
      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'report.export',
        entity: 'ReportArchive',
        entityId: verification.fingerprint,
        before: null,
        after: { kind: input.kind, title, verified: verification.verified, rowCount: verification.rowCount },
      });
      saveDatabase(db);

      sendOk(res, {
        fileName,
        base64,
        verification,
      });
    })
  );

  // --- SETTINGS, USERS, AUDIT, BACKUP, IMPORTER ---
  app.patch(
    '/api/settings',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'settings.write');
      const before = structuredClone(db.settings);
      const body = req.body as Partial<typeof db.settings>;
      Object.assign(db.settings, {
        ...(body.companyName ? { companyName: String(body.companyName).trim() } : {}),
        ...(body.projectName ? { projectName: String(body.projectName).trim() } : {}),
        ...(body.siteName ? { siteName: String(body.siteName).trim() } : {}),
        ...(body.reportFooterNote !== undefined ? { reportFooterNote: String(body.reportFooterNote) } : {}),
        ...(typeof body.dormancyThresholdDays === 'number' ? { dormancyThresholdDays: body.dormancyThresholdDays } : {}),
        ...(typeof body.permitAlertLeadDays === 'number' ? { permitAlertLeadDays: body.permitAlertLeadDays } : {}),
        ...(typeof body.maxEquipmentDailyMinutes === 'number'
          ? { maxEquipmentDailyMinutes: body.maxEquipmentDailyMinutes }
          : {}),
        ...(typeof body.requireExplicitTimesToClose === 'boolean'
          ? { requireExplicitTimesToClose: body.requireExplicitTimesToClose }
          : {}),
        ...(typeof body.autoResolveAmbiguity === 'boolean' ? { autoResolveAmbiguity: body.autoResolveAmbiguity } : {}),
        ...(typeof body.showEmptyGroupsInReport === 'boolean'
          ? { showEmptyGroupsInReport: body.showEmptyGroupsInReport }
          : {}),
        ...(typeof body.autoBackupEnabled === 'boolean' ? { autoBackupEnabled: body.autoBackupEnabled } : {}),
        ...(typeof body.autoBackupIntervalHours === 'number'
          ? { autoBackupIntervalHours: body.autoBackupIntervalHours }
          : {}),
      });
      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'settings.update',
        entity: 'SystemSettings',
        entityId: 'global',
        before,
        after: db.settings,
      });
      saveDatabase(db);
      sendOk(res, db.settings);
    })
  );

  app.post(
    '/api/shift-templates',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'settings.write');
      const input = z
        .object({
          name: z.string().min(2),
          effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          start: z.string().regex(/^\d{2}:\d{2}$/),
          end: z.string().regex(/^\d{2}:\d{2}$/),
          lunchStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
          lunchEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
          graceMinutes: z.number().int().nonnegative().default(15),
          autoLunchDeduct: z.boolean().default(true),
          maxMinutes: z.number().int().positive().default(720),
        })
        .parse(req.body);
      const tmpl = { id: crypto.randomUUID(), ...input };
      db.shiftTemplates.push(tmpl);
      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'shiftTemplate.create',
        entity: 'ShiftTemplate',
        entityId: tmpl.id,
        before: null,
        after: tmpl,
      });
      saveDatabase(db);
      sendOk(res, tmpl, 201);
    })
  );

  app.post(
    '/api/day-type-overrides',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'settings.write');
      const input = z
        .object({
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          dayType: z.enum(['normal', 'friday', 'holiday', 'ramadan', 'stop_work']),
          label: z.string().min(2),
        })
        .parse(req.body);
      db.dayTypeOverrides = db.dayTypeOverrides.filter((d) => d.date !== input.date);
      db.dayTypeOverrides.push(input);
      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'dayTypeOverride.upsert',
        entity: 'DayTypeOverride',
        entityId: input.date,
        before: null,
        after: input,
      });
      saveDatabase(db);
      sendOk(res, input, 201);
    })
  );

  app.get(
    '/api/users',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'settings.write');
      sendOk(
        res,
        db.users.map((u) => ({
          id: u.id,
          username: u.username,
          displayName: u.displayName,
          role: coerceOperationalRole(u.role),
          active: u.active,
          createdAt: u.createdAt,
        }))
      );
    })
  );

  app.post(
    '/api/users',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'settings.write');
      const input = z
        .object({
          username: z.string().min(2).max(40),
          displayName: z.string().min(2).max(80),
          role: z.enum(['admin', 'site_entry', 'viewer', 'auditor']),
          password: z.string().min(6).max(128),
        })
        .parse(req.body);
      const uname = input.username.trim().toLowerCase();
      if (db.users.some((u) => u.username === uname)) {
        throw new AppError('CONFLICT', 'اسم المستخدم مسجل مسبقاً', '', [], 409);
      }
      const user: UserAccount = {
        id: crypto.randomUUID(),
        username: uname,
        displayName: input.displayName.trim(),
        role: input.role as RoleName,
        passwordHash: hashPassword(input.password),
        active: true,
        createdAt: new Date().toISOString(),
      };
      db.users.push(user);
      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'user.create',
        entity: 'UserAccount',
        entityId: user.id,
        before: null,
        after: { username: user.username, role: user.role },
      });
      saveDatabase(db);
      sendOk(res, { id: user.id, username: user.username, displayName: user.displayName, role: user.role }, 201);
    })
  );

  app.get(
    '/api/audit',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'audit.read');
      const chainVerification = verifyAuditChain(db.auditLogs);
      sendOk(res, {
        chainVerification,
        auditLogs: db.auditLogs.slice(-100).reverse(),
        errorLogs: db.errorLogs.slice(-50).reverse(),
        mergeLogs: db.mergeLogs.slice(-50).reverse(),
        domainEvents: db.domainEvents.slice(-50).reverse(),
      });
    })
  );

  // --- ENTITY LIFECYCLE, DISABLE WIZARD, MERGE ---
  app.get(
    '/api/lifecycle/references',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'workers.read');
      const entityType = String(req.query.entityType ?? 'worker') as LifecycleEntityType;
      const entityId = String(req.query.entityId ?? '');
      sendOk(res, inspectEntityReferences(db, entityType, entityId));
    })
  );

  app.post(
    '/api/lifecycle/state',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'workers.write');
      const input = z
        .object({
          entityType: z.enum(['worker', 'group', 'contractor', 'equipment', 'work_area']),
          entityId: z.string().min(1),
          targetState: z.enum(['active', 'disabled', 'archived']),
          reason: z.string().min(2, 'سبب تغيير الحالة مطلوب'),
          effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
        .parse(req.body);
      setEntityLifecycle(db, {
        entityType: input.entityType,
        entityId: input.entityId,
        targetState: input.targetState,
        reason: input.reason,
        effectiveDate: input.effectiveDate,
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
      });
      saveDatabase(db);
      sendOk(res, { updated: true });
    })
  );

  app.delete(
    '/api/lifecycle/:entityType/:entityId',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'workers.write');
      const entityType = z
        .enum(['worker', 'group', 'contractor', 'equipment', 'work_area'])
        .parse(req.params.entityType);
      hardDeleteEntity(db, {
        entityType,
        entityId: req.params.entityId,
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
      });
      saveDatabase(db);
      sendOk(res, { deleted: true });
    })
  );

  app.get(
    '/api/groups/:id/disable-preview',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'workers.write');
      sendOk(res, previewGroupDisable(db, req.params.id));
    })
  );

  app.post(
    '/api/groups/:id/disable',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'workers.write');
      const input = z
        .object({
          standingAction: z.enum(['reassign', 'end']),
          reassignGroupId: z.string().optional(),
          openDaysAction: z.enum(['move', 'unassign']),
          openDaysTargetGroupId: z.string().optional(),
          subGroupAction: z.enum(['disable_all', 'promote', 'move']),
          subGroupTargetParentId: z.string().optional(),
          reason: z.string().min(2, 'سبب التعطيل مطلوب'),
        })
        .parse(req.body);
      const grp = executeGroupDisable(db, {
        groupId: req.params.id,
        ...input,
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
      });
      saveDatabase(db);
      sendOk(res, grp);
    })
  );

  app.post(
    '/api/workers/merge',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'workers.write');
      const input = z
        .object({
          sourceWorkerId: z.string().min(1),
          targetWorkerId: z.string().min(1),
          reason: z.string().min(2, 'سبب الدمج مطلوب'),
        })
        .parse(req.body);
      const merged = mergeWorkers(db, {
        ...input,
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
      });
      saveDatabase(db);
      sendOk(res, merged);
    })
  );

  app.post(
    '/api/groups/merge',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'workers.write');
      const input = z
        .object({
          sourceGroupId: z.string().min(1),
          targetGroupId: z.string().min(1),
          reason: z.string().min(2, 'سبب الدمج مطلوب'),
        })
        .parse(req.body);
      const merged = mergeGroups(db, {
        ...input,
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
      });
      saveDatabase(db);
      sendOk(res, merged);
    })
  );

  // --- EXTENDABLE VOCABULARIES ---
  app.patch(
    '/api/settings/vocabularies',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'settings.write');
      const before = structuredClone(db.settings.vocabularies);
      const body = req.body as Partial<typeof db.settings.vocabularies> & {
        maxFutureDays?: number;
        maxEquipmentDailyMinutes?: number;
      };
      if (Array.isArray(body.attendanceStatuses)) db.settings.vocabularies.attendanceStatuses = body.attendanceStatuses;
      if (Array.isArray(body.breakKinds)) db.settings.vocabularies.breakKinds = body.breakKinds;
      if (Array.isArray(body.groupKinds)) db.settings.vocabularies.groupKinds = body.groupKinds;
      if (Array.isArray(body.notWorkedReasons)) db.settings.vocabularies.notWorkedReasons = body.notWorkedReasons;
      if (Array.isArray(body.equipmentTypes)) db.settings.vocabularies.equipmentTypes = body.equipmentTypes;
      if (Array.isArray(body.customFieldDefs)) db.settings.vocabularies.customFieldDefs = body.customFieldDefs;
      if (typeof body.maxFutureDays === 'number') db.settings.maxFutureDays = body.maxFutureDays;
      if (typeof body.maxEquipmentDailyMinutes === 'number') {
        db.settings.maxEquipmentDailyMinutes = body.maxEquipmentDailyMinutes;
      }

      appendAuditLog(db, {
        actorId: req.session!.userId,
        actorName: req.session!.displayName,
        actorRole: req.session!.role,
        action: 'settings.vocabularies.update',
        entity: 'SystemSettings',
        entityId: 'vocabularies',
        before,
        after: db.settings.vocabularies,
      });
      saveDatabase(db);
      sendOk(res, db.settings);
    })
  );

  app.get(
    '/api/admin/data-health',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      if (
        !db.settings.rolePermissions[req.session!.role]?.includes('audit.read') &&
        !db.settings.rolePermissions[req.session!.role]?.includes('settings.write')
      ) {
        throw new AppError('FORBIDDEN', 'ليست لديك صلاحية عرض فحص سلامة البيانات', '', [], 403);
      }
      const report = runDataHealthCheck(db, todayDamascus());
      sendOk(res, report);
    })
  );

  app.post(
    '/api/backup/export',
    authMiddleware,
    asyncHandler(async (req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'settings.write');
      const format = req.body?.format === 'zip' ? 'zip' : 'json';
      if (format === 'zip') {
        const zipOut = await createBackupZipBuffer(db, req.session!.displayName);
        const snap = createBackupSnapshot(db, 'manual_zip', {
          createdBy: req.session!.displayName,
          format: 'zip',
        });
        saveDatabase(db);
        sendOk(res, {
          format: 'zip',
          fileName: zipOut.fileName,
          sha256: zipOut.sha256,
          zipBase64: zipOut.buffer.toString('base64'),
          entry: snap.entry,
        });
        return;
      }
      const snap = createBackupSnapshot(db, req.session!.username, {
        createdBy: req.session!.displayName,
        format: 'json',
      });
      saveDatabase(db);
      sendOk(res, {
        format: 'json',
        ...snap,
        backupJson: JSON.stringify(db, null, 2),
      });
    })
  );

  const extractBackupDbFromPayload = async (body: Record<string, unknown>): Promise<DatabaseState> => {
    let rawJson = typeof body?.backupJson === 'string' ? body.backupJson : '';
    if (!rawJson && typeof body?.zipBase64 === 'string' && body.zipBase64.trim()) {
      const buf = Buffer.from(body.zipBase64, 'base64');
      const zip = await JSZip.loadAsync(buf);
      const dbEntry =
        zip.file('asik_workforce_db.json') ??
        Object.values(zip.files).find((f) => !f.dir && f.name.endsWith('.json') && f.name !== 'manifest.json');
      if (!dbEntry) {
        throw new AppError('VALIDATION_ERROR', 'ملف ZIP لا يحتوي على ملف قاعدة البيانات JSON', '', [], 400);
      }
      rawJson = await dbEntry.async('string');
    }
    let parsed: DatabaseState;
    try {
      parsed = JSON.parse(rawJson || '{}') as DatabaseState;
    } catch {
      throw new AppError('VALIDATION_ERROR', 'تعذر قراءة بيانات النسخة الاحتياطية', '', [], 400);
    }
    if (!parsed.settings || !Array.isArray(parsed.workers) || !Array.isArray(parsed.users)) {
      throw new AppError('VALIDATION_ERROR', 'ملف النسخة الاحتياطية غير مكتمل أو تالف', '', [], 400);
    }
    return parsed;
  };

  app.post(
    '/api/backup/restore/preview',
    authMiddleware,
    asyncHandler(async (req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'settings.write');
      const parsed = await extractBackupDbFromPayload((req.body ?? {}) as Record<string, unknown>);
      const preview = previewRestoreDiff(db, parsed);
      sendOk(res, preview);
    })
  );

  app.post(
    '/api/backup/restore',
    authMiddleware,
    asyncHandler(async (req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'settings.write');
      const body = (req.body ?? {}) as Record<string, unknown>;
      const confirmToken = String(body.confirmToken ?? '').trim();
      if (confirmToken !== 'إعادة' && confirmToken !== 'RESTORE') {
        throw new AppError(
          'VALIDATION_ERROR',
          'يجب كتابة كلمة التأكيد «إعادة» لإتمام استرجاع النسخة الاحتياطية',
          '',
          ['اكتب كلمة إعادة في حقل التأكيد بعد مراجعة الفروقات'],
          400
        );
      }
      const parsed = await extractBackupDbFromPayload(body);
      const preSnap = createBackupSnapshot(db, 'pre_restore_safety', {
        createdBy: req.session!.displayName,
      });
      saveDatabase(db);
      restoreFromBackupObject(parsed);
      sendOk(res, { restored: true, safetySnapshot: preSnap.fileName });
    })
  );

  app.post(
    '/api/aborted-works',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.write');
      const input = z
        .object({
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          area: z.string().min(2),
          description: z.string().min(2),
          reason: z.string().min(2),
          lostHours: z.number().nonnegative(),
          workersCount: z.number().int().nonnegative(),
        })
        .parse(req.body);
      const item = { id: crypto.randomUUID(), ...input, createdBy: req.session!.displayName };
      db.abortedWorks.push(item);
      saveDatabase(db);
      sendOk(res, item, 201);
    })
  );

  app.post(
    '/api/aborted-works/:id/soft-delete',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.write');
      const item = db.abortedWorks.find((x) => x.id === req.params.id && !x.deletedAt);
      if (!item) throw new AppError('NOT_FOUND', 'سجل العمل الملغى غير موجود', '', [], 404);
      if (db.dayLifecycles[item.date]?.state === 'closed') {
        throw new AppError('DAY_LOCKED', `اليوم ${item.date} مغلق`, '', ['أعد فتح اليوم أولاً'], 409);
      }
      item.deletedAt = new Date().toISOString();
      item.deletedBy = req.session!.displayName;
      item.deleteReason = typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim()
        : 'حذف من اليوم';
      saveDatabase(db);
      sendOk(res, { deleted: true, id: item.id });
    })
  );

  app.post(
    '/api/aborted-works/:id/restore',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'attendance.write');
      const item = db.abortedWorks.find((x) => x.id === req.params.id && Boolean(x.deletedAt));
      if (!item) throw new AppError('NOT_FOUND', 'السجل المحذوف غير موجود', '', [], 404);
      if (db.dayLifecycles[item.date]?.state === 'closed') {
        throw new AppError('DAY_LOCKED', `اليوم ${item.date} مغلق`, '', ['أعد فتح اليوم أولاً'], 409);
      }
      item.deletedAt = undefined;
      item.deletedBy = undefined;
      item.deleteReason = undefined;
      saveDatabase(db);
      sendOk(res, { restored: true, item });
    })
  );

  // --- ONE-WAY IMPORTER ---
  app.post(
    '/api/imports/dry-run',
    authMiddleware,
    asyncHandler(async (req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'import.execute');
      const input = z
        .object({
          fileName: z.string().min(1),
          contentBase64: z.string().optional(),
          jsonText: z.string().optional(),
        })
        .parse(req.body);
      const dryRun = await analyzeImportPayload(db, input);
      sendOk(res, dryRun);
    })
  );

  app.post(
    '/api/imports/commit',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'import.execute');
      const dryRun = req.body?.dryRun;
      if (!dryRun || typeof dryRun !== 'object') {
        throw new AppError('VALIDATION_ERROR', 'بيانات المعاينة غير متوفرة', '', [], 400);
      }
      const batch = commitImportDryRun(
        db,
        dryRun,
        req.session!.userId,
        req.session!.displayName,
        req.session!.role
      );
      saveDatabase(db);
      sendOk(res, batch, 201);
    })
  );

  app.post(
    '/api/imports/:id/rollback',
    authMiddleware,
    asyncHandler((req, res) => {
      const db = loadDatabase();
      requirePermission(db, req.session!.role, 'import.execute');
      const batch = rollbackImportBatch(
        db,
        req.params.id,
        req.session!.userId,
        req.session!.displayName,
        req.session!.role
      );
      saveDatabase(db);
      sendOk(res, batch);
    })
  );

  // Explicit 404 JSON for unmatched /api routes (including removed financial APIs)
  app.use('/api', (req: AuthedRequest, res: Response) => {
    sendErr(
      res,
      new AppError(
        'NOT_FOUND',
        'نقطة النهاية المطلوبة غير موجودة أو غير متاحة في الإصدار التشغيلي',
        `المسار ${req.originalUrl} غير معرف`,
        ['راجع واجهة التطبيق أو التقارير التشغيلية المتاحة'],
        404
      ),
      req.requestId ?? ''
    );
  });

  // --- VITE / STATIC SERVING ---
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ASIK Workforce running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ASIK Workforce:', err);
  process.exit(1);
});
