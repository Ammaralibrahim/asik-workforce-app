import { describe, expect, it } from 'vitest';
import { evaluateAttendance, ShiftTemplateRef } from '../attendance-calc.ts';
import { compactKey, jaroWinkler, normalizeArabic } from '../arabic.ts';
import { getDormancyAlerts } from '../dormancy.ts';
import { evaluateEquipmentLog } from '../equipment-calc.ts';
import { buildHoursSummary } from '../hours-summary.ts';
import { buildDayModel, checkDayInvariants, sanitizeExcelCell } from '../report-model.ts';
import { calibrateConfidence, matchWorkersForEntries, parseSmartPaste } from '../smart-paste.ts';
import { formatDuration, fromMinutes, parseTimeInput, toMinutes } from '../time.ts';
import { parseTimePhrase } from '../time-phrase.ts';
import { appendAuditLog, verifyAuditChain } from '../../server/audit.ts';
import { emitDomainEvent, subscribeDomainEvents } from '../../server/events.ts';
import { createInitialDatabase } from '../../server/store.ts';
import {
  executeGroupDisable,
  hardDeleteEntity,
  inspectEntityReferences,
  mergeGroups,
  mergeWorkers,
  previewGroupDisable,
} from '../../server/services/lifecycle.ts';
import { generateDailyRosterWorkbook, generateHoursSummaryExcel } from '../../server/services/reports.ts';

const SHIFT: ShiftTemplateRef = {
  start: '07:00',
  end: '16:00',
  lunchStart: '12:00',
  lunchEnd: '13:00',
  graceMinutes: 15,
  autoLunchDeduct: true,
  maxMinutes: 720,
};

describe('Core Time & Arabic', () => {
  it('normalizes Arabic text and digits', () => {
    expect(normalizeArabic('أَحْمَدْ إِبْرَاهِيم ٧:٣٠')).toBe('احمد ابراهيم 7:30');
    expect(compactKey('عبد الله المصري')).toBe('عبداللهالمصري');
  });

  it('computes Jaro-Winkler with prefix boost', () => {
    const samePrefix = jaroWinkler('عبدالله خليل', 'عبدالله خليفة');
    const diffPrefix = jaroWinkler('عبدالله خليل', 'محمود خليل');
    expect(samePrefix).toBeGreaterThan(diffPrefix);
  });

  it('parses and formats times', () => {
    expect(parseTimeInput('7:30')).toBe('07:30');
    expect(parseTimeInput('١٨:٠٥')).toBe('18:05');
    expect(toMinutes('07:30')).toBe(450);
    expect(fromMinutes(450)).toBe('07:30');
    expect(formatDuration(480)).toBe('8 س');
  });
});

describe('Attendance Evaluation (Flexibility, Manual Hours, Overrides & Breaks)', () => {
  it('allows present/absent/leave without arrivalTime segments', () => {
    const presentNoTime = evaluateAttendance({ status: 'present', segments: [], breaks: [], shift: SHIFT });
    expect(presentNoTime.flags.some((f) => f.code === 'ASSUMED_TIME')).toBe(true);
    expect(presentNoTime.flags.some((f) => f.level === 'error')).toBe(false);

    const absent = evaluateAttendance({ status: 'absent', segments: [], breaks: [], shift: SHIFT });
    expect(absent.complete).toBe(true);
    expect(absent.netMinutes).toBe(0);

    const leave = evaluateAttendance({ status: 'leave_approved', segments: [], breaks: [], shift: SHIFT });
    expect(leave.complete).toBe(true);
  });

  it('computes net minutes, auto lunch deduct, late minutes, and split shifts', () => {
    const res = evaluateAttendance({
      status: 'present',
      segments: [{ in: '07:00', out: '16:00' }],
      breaks: [],
      shift: SHIFT,
    });
    expect(res.grossMinutes).toBe(540);
    expect(res.breakMinutes).toBe(60);
    expect(res.netMinutes).toBe(480);
    expect(res.lateMinutes).toBe(0);

    const lateRes = evaluateAttendance({
      status: 'present',
      segments: [{ in: '07:30', out: '16:00' }],
      breaks: [],
      shift: SHIFT,
    });
    expect(lateRes.lateMinutes).toBe(30);

    const overnightRes = evaluateAttendance({
      status: 'present',
      segments: [{ in: '22:00', out: '06:00' }],
      breaks: [],
      shift: SHIFT,
      overnight: true,
    });
    expect(overnightRes.netMinutes).toBe(480);
    expect(overnightRes.complete).toBe(true);
  });

  it('supports direct manualHours, audited overrides, and multi counted/excluded breaks', () => {
    const manualRes = evaluateAttendance({
      status: 'present',
      segments: [],
      breaks: [],
      shift: SHIFT,
      manualMinutes: 360,
      manualReason: 'تقدير المهندس الميداني',
    });
    expect(manualRes.isManualHours).toBe(true);
    expect(manualRes.netMinutes).toBe(360);
    expect(manualRes.complete).toBe(true);
    expect(manualRes.flags.some((f) => f.code === 'MANUAL_HOURS')).toBe(true);

    const overriddenRes = evaluateAttendance({
      status: 'present',
      segments: [{ in: '07:00', out: '16:00' }],
      breaks: [
        { start: '10:00', end: '10:30', kind: 'prayer', countedAsWork: true },
        { start: '12:00', end: '13:00', kind: 'lunch', countedAsWork: false },
      ],
      shift: SHIFT,
      overrides: [
        {
          field: 'netMinutes',
          value: '540',
          reason: 'اعتماد وقت إضافي طارئ',
          byUserId: 'u1',
          at: '2026-12-07T10:00:00.000Z',
        },
      ],
    });
    expect(overriddenRes.hasOverride).toBe(true);
    expect(overriddenRes.netMinutes).toBe(540);
    expect(overriddenRes.flags.some((f) => f.code === 'OVERRIDDEN')).toBe(true);

    const breaksRes = evaluateAttendance({
      status: 'present',
      segments: [{ in: '07:00', out: '16:00' }],
      breaks: [
        { start: '10:00', end: '10:30', kind: 'prayer', countedAsWork: true },
        { start: '12:00', end: '12:45', kind: 'lunch', countedAsWork: false },
      ],
      shift: SHIFT,
    });
    expect(breaksRes.breakMinutes).toBe(75);
    expect(breaksRes.netMinutes).toBe(495);
  });
});

describe('Smart Paste, Arabic Time Phrases & IDF Calibration Matching', () => {
  it('parses diverse Arabic time phrases accurately', () => {
    const cases: [string, 'checkIn' | 'checkOut' | 'break', string][] = [
      ['دخلوا الساعة 7 صباحا', 'checkIn', '07:00'],
      ['دخلوا ٧:٣٠ ص', 'checkIn', '07:30'],
      ['السابعة والنصف صباحاً', 'checkIn', '07:30'],
      ['الساعة 7 ونص', 'checkIn', '07:30'],
      ['خروج 6 مساء', 'checkOut', '18:00'],
      ['انصراف الساعة 5 عصرا', 'checkOut', '17:00'],
      ['الثانية إلا ربع مساء', 'checkOut', '13:45'],
      ['الساعة العاشرة والربع صباحا', 'checkIn', '10:15'],
      ['منتصف الليل', 'checkOut', '00:00'],
    ];

    for (const [phrase, kind, expected] of cases) {
      const parsed = parseTimePhrase(phrase, kind);
      expect(parsed?.time).toBe(expected);
    }

    const br = parseTimePhrase('استراحة من 12 إلى 1', 'break');
    expect(br?.from).toBe('12:00');
    expect(br?.to).toBe('13:00');
  });

  it('splits multi-block pastes with above/all/except directives and matches workers', () => {
    const text = `
1. أحمد العلي
2. خالد الديب
دخلوا الساعة 7 صباحا

الكل استراحة من 12 إلى 1 ما عدا خالد الديب
`;
    const parsed = parseSmartPaste(text, []);
    expect(parsed.blocks.length).toBe(2);
    expect(parsed.blocks[0].entries.length).toBe(2);
    expect(parsed.blocks[0].directives[0].kind).toBe('checkIn');
    expect(parsed.blocks[1].directives[0].scope).toBe('all');
    expect(parsed.blocks[1].directives[0].exceptNames).toContain('خالد الديب');

    const matches = matchWorkersForEntries(parsed.blocks[0].entries, [
      { id: 'w1', fullName: 'أحمد العلي', aliases: [], status: 'active' },
      { id: 'w2', fullName: 'خالد الديب', aliases: [], status: 'active' },
    ]);
    expect(matches[0].status).toBe('exact');
    expect(matches[1].selectedWorkerId).toBe('w2');
  });

  it('applies IDF weighting, context priors, and monotonic confidence calibration', () => {
    expect(calibrateConfidence(0.95)).toBeGreaterThan(calibrateConfidence(0.8));
    expect(calibrateConfidence(0.8)).toBeGreaterThan(calibrateConfidence(0.55));

    const workers = [
      { id: 'w1', fullName: 'محمد الحلبي', aliases: [], status: 'active', groupId: 'g1', groupName: 'مجموعة 1' },
      { id: 'w2', fullName: 'محمد الشامي', aliases: [], status: 'active', groupId: 'g2', groupName: 'مجموعة 2' },
      { id: 'w3', fullName: 'محمد الصالح', aliases: [], status: 'active', groupId: 'g2', groupName: 'مجموعة 2' },
    ];
    const res = matchWorkersForEntries(
      [{ raw: 'محمد الحلبى', cleanName: 'محمد الحلبى', line: 1 }],
      workers,
      [],
      { targetGroupId: 'g1', yesterdayWorkerIds: ['w1'] }
    );
    expect(res[0].candidates[0].workerId).toBe('w1');
  });
});

describe('Operational Hours Summary (Project / Worker / Group / Contractor / Equipment / Area)', () => {
  it('computes multi-scope operational hours & verified Excel export without financial fields', async () => {
    const db = createInitialDatabase();
    db.groups.push({
      id: 'g1',
      name: 'مجموعة أبو خليل',
      kind: 'foreman',
      leaderMode: 'member',
      aliases: [],
      workAreaId: 'area-t2-main',
      active: true,
      lifecycleState: 'active',
      tone: 'ok',
    });
    db.workers.push(
      {
        id: 'w1',
        employeeNo: 'ASIK-1',
        fullName: 'طارق سليم',
        nameQuality: 'verified',
        aliases: [],
        trade: 'حداد',
        defaultGroupId: 'g1',
        hireDate: '2026-12-01',
        status: 'active',
        statusHistory: [],
        roleFlags: { leader: false, safety: false, supervision: false },
        documents: [],
        customFields: {},
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'w2',
        employeeNo: 'ASIK-2',
        fullName: 'سعيد حسن',
        nameQuality: 'verified',
        aliases: [],
        trade: 'نجار',
        defaultGroupId: 'grp-workshop',
        hireDate: '2026-12-01',
        status: 'active',
        statusHistory: [],
        roleFlags: { leader: false, safety: false, supervision: false },
        documents: [],
        customFields: {},
        createdAt: '2026-12-01T00:00:00Z',
      }
    );
    db.contractors.push({ id: 'c1', name: 'شركة الرافعات المتحدة', lifecycleState: 'active' });
    db.equipment.push({
      id: 'eq1',
      code: 'CR-01',
      name: 'رافعة برجية 1',
      equipmentClass: 'رافعة',
      ownership: 'hired',
      contractorId: 'c1',
      operatorPolicy: 'with_operator',
      defaultBreakMode: 'taken',
      active: true,
    });

    const summary = buildHoursSummary({
      query: { type: 'project', from: '2026-12-04', to: '2026-12-05' },
      projectName: db.settings.projectName,
      workers: db.workers,
      groups: db.groups.map((g) => ({ id: g.id, name: g.name, defaultAreaId: g.workAreaId })),
      workAreas: db.workAreas,
      contractors: db.contractors,
      equipments: db.equipment.map((e) => ({
        id: e.id,
        code: e.code,
        name: e.name,
        kind: e.equipmentClass,
        contractorId: e.contractorId ?? '',
      })),
      shifts: db.shiftTemplates,
      attendance: [
        {
          date: '2026-12-04',
          workerId: 'w1',
          groupId: 'g1',
          status: 'present',
          segments: [{ in: '07:00', out: '16:00' }],
          breaks: [{ start: '12:00', end: '13:00', kind: 'lunch', countedAsWork: false }],
        },
        {
          date: '2026-12-05',
          workerId: 'w2',
          groupId: 'grp-workshop',
          status: 'present',
          segments: [],
          breaks: [],
          manualMinutes: 300,
          manualReason: 'دوام ميداني مباشر',
        },
      ],
      equipmentLogs: [
        {
          date: '2026-12-04',
          equipmentId: 'eq1',
          workState: 'worked',
          breakMode: 'taken',
          startTime: '08:00',
          breakStart: '12:00',
          breakEnd: '13:00',
          endTime: '17:00',
          tripsCount: 6,
        },
      ],
      dayRecords: [
        { date: '2026-12-04', dayType: 'friday', status: 'closed' },
        { date: '2026-12-05', dayType: 'normal', status: 'open' },
      ],
    });

    expect(summary.workerRows.length).toBe(2);
    expect(summary.totals.totalWorkerNetMinutes).toBe(780);
    expect(summary.totals.totalFridayMinutes).toBe(480);
    expect(summary.openDaysInRange).toEqual(['2026-12-05']);
    expect(summary.equipmentRows[0].netMinutes).toBe(480);
    expect(summary.totals.totalTrips).toBe(6);

    const groupFiltered = buildHoursSummary({
      query: { type: 'group', targetIds: ['g1'], from: '2026-12-04', to: '2026-12-05' },
      projectName: db.settings.projectName,
      workers: db.workers,
      groups: db.groups.map((g) => ({ id: g.id, name: g.name, defaultAreaId: g.workAreaId })),
      workAreas: db.workAreas,
      contractors: db.contractors,
      equipments: [],
      shifts: db.shiftTemplates,
      attendance: [
        {
          date: '2026-12-04',
          workerId: 'w1',
          groupId: 'g1',
          status: 'present',
          segments: [{ in: '07:00', out: '16:00' }],
          breaks: [],
        },
        {
          date: '2026-12-05',
          workerId: 'w2',
          groupId: 'grp-workshop',
          status: 'present',
          segments: [{ in: '07:00', out: '15:00' }],
          breaks: [],
        },
      ],
      equipmentLogs: [],
      dayRecords: [{ date: '2026-12-04', dayType: 'friday', status: 'closed' }],
    });
    expect(groupFiltered.workerRows.length).toBe(1);
    expect(groupFiltered.workerRows[0].workerId).toBe('w1');

    const { verification } = await generateHoursSummaryExcel(db, summary, 'مدير');
    expect(verification.verified).toBe(true);
    expect(verification.sheetNames).toEqual(['ملخص الحضور والساعات', 'ملخص ساعات الآليات']);
    expect(verification.rowCount).toBe(3);
  });
});

describe('Entity Lifecycle, Group Disable Wizard & Merge Integrity', () => {
  it('blocks hard-delete when referenced, allows when unreferenced, preserves closed days on group disable, and logs merges', () => {
    const db = createInitialDatabase();
    db.groups.push(
      { id: 'g1', name: 'فرقة أ', kind: 'foreman', leaderMode: 'member', aliases: [], active: true, lifecycleState: 'active', tone: 'ok' },
      { id: 'g2', name: 'فرقة ب', kind: 'foreman', leaderMode: 'member', aliases: [], active: true, lifecycleState: 'active', tone: 'ok' }
    );
    db.workers.push(
      {
        id: 'w1',
        employeeNo: 'E1',
        fullName: 'طارق سليم',
        nameQuality: 'verified',
        aliases: [],
        trade: 'حداد',
        defaultGroupId: 'g1',
        hireDate: '2026-12-01',
        status: 'active',
        statusHistory: [],
        roleFlags: { leader: false, safety: false, supervision: false },
        documents: [],
        customFields: {},
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'w2',
        employeeNo: 'E2',
        fullName: 'طارق سليم مكرر',
        nameQuality: 'verified',
        aliases: [],
        trade: 'حداد',
        hireDate: '2026-12-01',
        status: 'active',
        statusHistory: [],
        roleFlags: { leader: false, safety: false, supervision: false },
        documents: [],
        customFields: {},
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'w_unused',
        employeeNo: 'E3',
        fullName: 'عامل غير مستخدم',
        nameQuality: 'verified',
        aliases: [],
        trade: 'عامل',
        hireDate: '2026-12-01',
        status: 'active',
        statusHistory: [],
        roleFlags: { leader: false, safety: false, supervision: false },
        documents: [],
        customFields: {},
        createdAt: '2026-12-01T00:00:00Z',
      }
    );
    db.attendance.push(
      {
        id: 'a_closed',
        date: '2026-12-01',
        workerId: 'w1',
        groupId: 'g1',
        status: 'present',
        segments: [{ in: '07:00', out: '16:00' }],
        breaks: [],
        source: 'manual',
        version: 1,
        updatedBy: 'u1',
        updatedAt: '2026-12-01T16:00:00Z',
      },
      {
        id: 'a_open',
        date: '2026-12-02',
        workerId: 'w2',
        groupId: 'g1',
        status: 'present',
        segments: [{ in: '07:00', out: '16:00' }],
        breaks: [],
        source: 'manual',
        version: 1,
        updatedBy: 'u1',
        updatedAt: '2026-12-02T16:00:00Z',
      }
    );
    db.dayLifecycles['2026-12-01'] = { date: '2026-12-01', state: 'closed', rollCallNames: [], pasteHashes: [], snapshots: [] };

    // Referential integrity check
    const refReport = inspectEntityReferences(db, 'worker', 'w1');
    expect(refReport.canHardDelete).toBe(false);
    expect(() =>
      hardDeleteEntity(db, {
        entityType: 'worker',
        entityId: 'w1',
        actorId: 'u1',
        actorName: 'مدير',
        actorRole: 'admin',
      })
    ).toThrow();

    // Unreferenced worker can be hard deleted
    hardDeleteEntity(db, {
      entityType: 'worker',
      entityId: 'w_unused',
      actorId: 'u1',
      actorName: 'مدير',
      actorRole: 'admin',
    });
    expect(db.workers.some((w) => w.id === 'w_unused')).toBe(false);

    // Group disable preview & execute: closed day stays g1, open day moves to g2
    const preview = previewGroupDisable(db, 'g1');
    expect(preview.closedDayRecordsCount).toBe(1);
    expect(preview.openDayRecordsCount).toBe(1);

    executeGroupDisable(db, {
      groupId: 'g1',
      standingAction: 'reassign',
      reassignGroupId: 'g2',
      openDaysAction: 'move',
      openDaysTargetGroupId: 'g2',
      subGroupAction: 'promote',
      reason: 'انتهاء المهمة',
      actorId: 'u1',
      actorName: 'مدير',
      actorRole: 'admin',
    });
    expect(db.attendance.find((a) => a.id === 'a_closed')?.groupId).toBe('g1');
    expect(db.attendance.find((a) => a.id === 'a_open')?.groupId).toBe('g2');

    // Merge workers & groups
    const mergedW = mergeWorkers(db, {
      sourceWorkerId: 'w2',
      targetWorkerId: 'w1',
      reason: 'اسم مكرر',
      actorId: 'u1',
      actorName: 'مدير',
      actorRole: 'admin',
    });
    expect(mergedW.aliases).toContain('طارق سليم مكرر');
    expect(db.workers.find((w) => w.id === 'w2')?.status).toBe('archived');
    expect(db.attendance.find((a) => a.id === 'a_open')?.workerId).toBe('w1');

    mergeGroups(db, {
      sourceGroupId: 'g1',
      targetGroupId: 'g2',
      reason: 'توحيد الفرقة',
      actorId: 'u1',
      actorName: 'مدير',
      actorRole: 'admin',
    });
    expect(db.mergeLogs.length).toBe(2);
  });
});

describe('Dormancy, Equipment Operations, Audit Chain, Events & Verified Excel Reports', () => {
  it('computes dormancy alerts excluding Fridays/holidays', () => {
    const alerts = getDormancyAlerts({
      workers: [{ id: 'w1', status: 'active', lastPresent: '2026-11-20' }],
      today: '2026-12-01',
      thresholdDays: 7,
      excludedDates: ['2026-11-20', '2026-11-27'],
    });
    expect(alerts.length).toBe(1);
    expect(alerts[0].daysAbsent).toBe(10);
  });

  it('evaluates equipment gross, break, net, and standby operational minutes', () => {
    const worked = evaluateEquipmentLog({
      log: {
        workState: 'worked',
        breakMode: 'taken',
        startTime: '08:00',
        breakStart: '12:00',
        breakEnd: '13:00',
        endTime: '17:00',
      },
      dayType: 'normal',
    });
    expect(worked.grossMinutes).toBe(540);
    expect(worked.breakMinutes).toBe(60);
    expect(worked.netMinutes).toBe(480);
    expect(worked.standbyMinutes).toBe(0);

    const standby = evaluateEquipmentLog({
      log: {
        workState: 'standby',
        breakMode: 'none',
        startTime: '08:00',
        endTime: '12:00',
      },
      dayType: 'normal',
    });
    expect(standby.netMinutes).toBe(240);
    expect(standby.standbyMinutes).toBe(240);

    const breakdown = evaluateEquipmentLog({
      log: {
        workState: 'breakdown',
        breakMode: 'none',
        startTime: '08:00',
        endTime: '12:00',
      },
      dayType: 'normal',
    });
    expect(breakdown.netMinutes).toBe(0);
    expect(breakdown.standbyMinutes).toBe(0);
  });

  it('detects tampering in hash-chained audit logs and emits domain events', () => {
    const db = createInitialDatabase();
    let seenEventType = '';
    const unsub = subscribeDomainEvents((ev) => {
      seenEventType = ev.type;
    });
    emitDomainEvent(db, 'test.event', 'u1', { ok: true });
    unsub();
    expect(seenEventType).toBe('test.event');
    expect(db.domainEvents.length).toBe(1);

    appendAuditLog(db, {
      actorId: 'u1',
      actorName: 'مدير',
      actorRole: 'admin',
      action: 'test.1',
      entity: 'Worker',
      entityId: 'w1',
      before: null,
      after: { name: 'A' },
    });
    appendAuditLog(db, {
      actorId: 'u1',
      actorName: 'مدير',
      actorRole: 'admin',
      action: 'test.2',
      entity: 'Worker',
      entityId: 'w1',
      before: { name: 'A' },
      after: { name: 'B' },
    });
    expect(verifyAuditChain(db.auditLogs).valid).toBe(true);
    db.auditLogs[0].action = 'tampered';
    expect(verifyAuditChain(db.auditLogs).valid).toBe(false);
  });

  it('sanitizes Excel formula injection and verifies generated 2-sheet roster workbook', async () => {
    expect(sanitizeExcelCell('=CMD()')).toBe("'=CMD()");
    const model = buildDayModel({
      date: '2026-12-07',
      companyName: 'ASIK ENGINEERING CONSTRUCTION',
      projectName: 'T2',
      siteName: 'T2',
      workers: [
        { id: 'w1', fullName: 'طارق سليم', trade: 'حداد' },
        { id: 'w2', fullName: 'سامي فهد', trade: 'نجار' },
      ],
      groups: [{ id: 'g1', name: 'مجموعة أبو خليل', kind: 'foreman', tone: 'ok' }],
      records: [
        { workerId: 'w1', status: 'present', groupId: 'g1', segments: [{ in: '07:00', out: '16:00' }] },
        { workerId: 'w2', status: 'present', segments: [] },
      ],
      rollCallNames: ['طارق سليم', 'سامي فهد'],
    });
    expect(checkDayInvariants(model).ok).toBe(true);
    const { verification } = await generateDailyRosterWorkbook(model);
    expect(verification.verified).toBe(true);
    expect(verification.rowCount).toBe(2);
    expect(verification.sheetNames).toEqual(['توزيع العمال اليومي', 'مطابقة التفقد الصباحي']);
  });
});
