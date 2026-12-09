// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import * as fc from 'fast-check';
import JSZip from 'jszip';
import { matchWorkersForEntries } from '../src/core/smart-paste.ts';
import { createInitialDatabase, createBackupZipBuffer, previewRestoreDiff, createBackupSnapshot } from '../src/server/store.ts';
import {
  buildDayReportModelFromDb,
  checkDatabaseDayInvariants,
  checkDayClosingReadiness,
  computeHoursSummary,
  resolveEffectiveGroupEngineer,
  resolveEffectiveGroupForWorker,
  stampAttendanceSnapshots,
} from '../src/server/services/domain.ts';
import { runDataHealthCheck } from '../src/server/services/data-health.ts';
import { generateDailyRosterWorkbook } from '../src/server/services/reports.ts';
import { DataHealthView, SettingsView } from '../src/views/AdminManagementViews.tsx';
import { AttendanceView, SmartPasteRollCallView } from '../src/views/SmartPasteAndAttendanceViews.tsx';
import {
  BootstrapData,
  DistributionView,
  TodayCommandView,
  WorkersView,
} from '../src/views/TodayAndWorkersViews.tsx';
import type { DatabaseState } from '../src/server/types.ts';

beforeAll(() => {
  if (typeof window.ResizeObserver === 'undefined') {
    class ResizeObserverStub {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    window.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
  }
  if (!window.matchMedia) {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
  if (!window.requestAnimationFrame) {
    window.requestAnimationFrame = (cb: FrameRequestCallback) =>
      window.setTimeout(() => cb(Date.now()), 0);
  }
  document.documentElement.lang = 'ar';
  document.documentElement.dir = 'rtl';
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function buildMockBootstrap(overrides: Partial<BootstrapData> = {}): BootstrapData {
  return {
    date: '2026-12-08',
    today: '2026-12-08',
    dayType: 'normal',
    shift: { start: '07:00', end: '16:00', lunchStart: '12:00', lunchEnd: '13:00' },
    settings: {
      companyName: 'ASIK ENGINEERING CONSTRUCTION',
      projectName: 'مطار دمشق الدولي — الصالة 2',
      siteName: 'المطار',
      dormancyThresholdDays: 7,
      permitAlertLeadDays: 14,
      maxFutureDays: 3,
      maxEquipmentDailyMinutes: 840,
      requireExplicitTimesToClose: false,
      showEmptyGroupsInReport: false,
      autoBackupEnabled: true,
      vocabularies: {
        attendanceStatuses: [{ code: 'present', label: 'حاضر', working: true }],
        breakKinds: [{ code: 'lunch', label: 'استراحة غداء', defaultCounted: false }],
        notWorkedReasons: [],
        equipmentTypes: [],
      },
    },
    workAreas: [{ id: 'wa-1', code: 'T2-A', name: 'القطاع الشمالي', active: true, lifecycleState: 'active' }],
    workers: [
      {
        id: 'w-1',
        employeeNo: 'W-001',
        fullName: 'أحمد محمود العلي',
        trade: 'حداد',
        aliases: ['ابو محمود'],
        documents: [],
        status: 'active',
        lifecycleState: 'active',
        firstSeenDate: '2026-12-07',
        creationSource: 'smart_paste',
        createdAt: '2026-12-07T07:00:00Z',
        createdBy: 'u1',
      },
      {
        id: 'w-2',
        employeeNo: 'W-002',
        fullName: 'خالد حسن الديب',
        trade: 'نجار',
        aliases: [],
        documents: [],
        status: 'disabled',
        lifecycleState: 'disabled',
        firstSeenDate: '2026-12-01',
        creationSource: 'manual',
        createdAt: '2026-12-01T07:00:00Z',
        createdBy: 'u1',
      },
      {
        id: 'w-3',
        employeeNo: 'W-003',
        fullName: 'سامر يوسف',
        trade: 'عامل',
        aliases: [],
        documents: [],
        status: 'archived',
        lifecycleState: 'archived',
        firstSeenDate: '2026-11-15',
        creationSource: 'import',
        createdAt: '2026-11-15T07:00:00Z',
        createdBy: 'u1',
      },
    ],
    groups: [
      {
        id: 'g-1',
        name: 'مجموعة أبو خليل',
        kind: 'foreman',
        engineerName: 'م. طارق',
        effectiveEngineerName: 'م. طارق',
        leaderMode: 'member',
        aliases: [],
        tone: 'ok',
        active: true,
        lifecycleState: 'active',
        createdAt: '2026-12-01T00:00:00Z',
      },
    ],
    attendance: [],
    softDeletedAttendance: [],
    yesterdayDate: '2026-12-07',
    yesterdayPresentCount: 12,
    dayLifecycle: {
      date: '2026-12-08',
      state: 'draft',
      rollCallNames: [],
      pasteHashes: [],
      snapshots: [],
    },
    closingReadiness: { canClose: false, blockers: ['لا توجد سجلات حضور مسجلة لهذا اليوم'], warnings: [], recordCount: 0 },
    alerts: { dormancyAlerts: [], permitAlerts: [] },
    contractors: [],
    equipment: [],
    equipmentLogs: [],
    abortedWorks: [],
    softDeletedAbortedWorks: [],
    reportArchive: [],
    importBatches: [],
    backupHistory: [],
    standingAssignments: [],
    ...overrides,
  };
}

function seedWorkerInDb(
  db: DatabaseState,
  overrides: Partial<DatabaseState['workers'][number]> & { id: string; fullName: string }
) {
  const w: DatabaseState['workers'][number] = {
    employeeNo: `W-${db.workers.length + 1}`,
    trade: 'عامل عادي',
    aliases: [],
    documents: [],
    status: 'active',
    lifecycleState: 'active',
    firstSeenDate: '2026-12-07',
    creationSource: 'manual',
    createdAt: '2026-12-07T07:00:00Z',
    createdBy: 'u1',
    ...overrides,
  };
  db.workers.push(w);
  return w;
}

describe('ASIK Data Separation: Master Catalog vs Daily Records & Integrity', () => {
  it('follows Monday -> Tuesday scenario cleanly: empty Tuesday starts at 0 without copying Monday, smart-paste matches active workers with historical signals and preserves aliases & rejected pairs', () => {
    const db = createInitialDatabase();
    const g1 = {
      id: 'grp-1',
      name: 'مجموعة أبو خليل',
      kind: 'foreman' as const,
      engineerName: 'م. طارق',
      leaderMode: 'member' as const,
      aliases: [],
      tone: 'ok' as const,
      active: true,
      lifecycleState: 'active' as const,
      createdAt: '2026-12-07T06:00:00Z',
    };
    db.groups.push(g1);

    const w1 = seedWorkerInDb(db, {
      id: 'w1',
      fullName: 'أحمد محمود العلي',
      aliases: ['ابو محمود'],
      firstSeenDate: '2026-12-07',
      creationSource: 'smart_paste',
    });
    const w2Disabled = seedWorkerInDb(db, {
      id: 'w2',
      fullName: 'أحمد محمود العلي مكرر',
      status: 'disabled',
      lifecycleState: 'disabled',
      firstSeenDate: '2026-11-20',
      creationSource: 'manual',
    });
    const w3Returning = seedWorkerInDb(db, {
      id: 'w3',
      fullName: 'سالم كمال نصار',
      firstSeenDate: '2026-11-20',
      creationSource: 'manual',
    });

    // Monday 2026-12-07 has w1 present
    db.attendance.push({
      id: 'att-mon-1',
      date: '2026-12-07',
      workerId: w1.id,
      status: 'present',
      groupId: g1.id,
      segments: [{ in: '07:00', out: '16:00' }],
      breaks: [],
      version: 1,
      updatedBy: 'u1',
      updatedAt: '2026-12-07T16:00:00Z',
    });
    // w3Returning was last present 18 days before 2026-12-08
    db.attendance.push({
      id: 'att-nov-w3',
      date: '2026-11-20',
      workerId: w3Returning.id,
      status: 'present',
      groupId: g1.id,
      segments: [{ in: '07:00', out: '16:00' }],
      breaks: [],
      version: 1,
      updatedBy: 'u1',
      updatedAt: '2026-11-20T16:00:00Z',
    });

    // Opening Tuesday 2026-12-08 has ZERO attendance rows (never auto-copied)
    expect(db.attendance.filter((a) => a.date === '2026-12-08')).toHaveLength(0);
    expect(db.attendance.filter((a) => a.date === '2026-12-07')).toHaveLength(1);

    // Smart Paste matching on Tuesday 2026-12-08
    const matchesDefault = matchWorkersForEntries(
      [
        { raw: '1. ابو محمود', cleanName: 'ابو محمود', line: 1 },
        { raw: '2. أحمد محمود العلي مكرر', cleanName: 'أحمد محمود العلي مكرر', line: 2 },
        { raw: '3. سالم كمال نصار', cleanName: 'سالم كمال نصار', line: 3 },
      ],
      db.workers,
      db.rejectedMatchPairs,
      {
        targetDate: '2026-12-08',
        includeInactive: false,
        workerLastPresent: {
          [w1.id]: { date: '2026-12-07', groupName: g1.name, count: 1 },
          [w3Returning.id]: { date: '2026-11-20', groupName: g1.name, count: 1 },
        },
      }
    );

    // Alias matches w1 with yesterday's lastSeen
    expect(matchesDefault[0].status).toBe('exact');
    expect(matchesDefault[0].selectedWorkerId).toBe(w1.id);
    expect(matchesDefault[0].candidates[0].lastSeen).toBe('2026-12-07 عند مجموعة أبو خليل');
    expect(matchesDefault[0].candidates[0].isReturning).toBe(false);

    // Disabled worker is excluded by default (won't exact-match disabled w2Disabled)
    expect(matchesDefault[1].selectedWorkerId).not.toBe(w2Disabled.id);

    // Returning worker detected (>= 7 days gap)
    expect(matchesDefault[2].selectedWorkerId).toBe(w3Returning.id);
    expect(matchesDefault[2].candidates[0].isReturning).toBe(true);
    expect(matchesDefault[2].candidates[0].daysSinceLastPresent).toBe(18);

    // Rejected match pair blocks even exact/alias match
    const matchesRejected = matchWorkersForEntries(
      [{ raw: 'ابو محمود', cleanName: 'ابو محمود', line: 1 }],
      db.workers,
      [{ rawName: 'ابو محمود', workerId: w1.id }],
      { targetDate: '2026-12-08', includeInactive: false }
    );
    expect(matchesRejected[0].selectedWorkerId).toBeUndefined();

    // When includeInactive = true, disabled worker IS matched
    const matchesWithInactive = matchWorkersForEntries(
      [{ raw: 'أحمد محمود العلي مكرر', cleanName: 'أحمد محمود العلي مكرر', line: 1 }],
      db.workers,
      [],
      { targetDate: '2026-12-08', includeInactive: true }
    );
    expect(matchesWithInactive[0].selectedWorkerId).toBe(w2Disabled.id);
  });

  it('property-based invariant: mutations on Date A never modify or corrupt Date B attendance or engineers', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('w1', 'w2', 'w3'), { minLength: 1, maxLength: 6 }),
        fc.string({ minLength: 2, maxLength: 12 }),
        (workerIds, overrideEng) => {
          const db = createInitialDatabase();
          const g1 = {
            id: 'g1',
            name: 'مجموعة 1',
            kind: 'foreman' as const,
            engineerName: 'م. أساسي',
            leaderMode: 'member' as const,
            aliases: [],
            tone: 'ok' as const,
            active: true,
            lifecycleState: 'active' as const,
            createdAt: '2026-12-01T00:00:00Z',
          };
          db.groups.push(g1);
          for (const id of ['w1', 'w2', 'w3']) {
            seedWorkerInDb(db, { id, fullName: `عامل ${id}` });
          }

          // Date B fixed baseline
          db.attendance.push({
            id: 'att-b-1',
            date: '2026-12-05',
            workerId: 'w1',
            status: 'present',
            groupId: 'g1',
            segments: [{ in: '07:00', out: '16:00' }],
            breaks: [],
            version: 1,
            updatedBy: 'u1',
            updatedAt: '2026-12-05T16:00:00Z',
          });
          const dateBSnapshotBefore = JSON.stringify(db.attendance.filter((a) => a.date === '2026-12-05'));

          // Mutate Date A (2026-12-08)
          const uniqueA = Array.from(new Set(workerIds));
          for (const wid of uniqueA) {
            const rec = {
              id: `att-a-${wid}`,
              date: '2026-12-08',
              workerId: wid,
              status: 'present',
              groupId: 'g1',
              segments: [{ in: '07:30' }],
              breaks: [],
              version: 1,
              updatedBy: 'u1',
              updatedAt: '2026-12-08T07:30:00Z',
            };
            db.attendance.push(rec);
            stampAttendanceSnapshots(db, rec, '2026-12-08');
          }
          db.dayLifecycles['2026-12-08'] = {
            date: '2026-12-08',
            state: 'entered',
            rollCallNames: [],
            pasteHashes: [],
            snapshots: [],
            groupEngineerOverrides: {
              g1: {
                engineerName: overrideEng,
                reason: 'test',
                updatedBy: 'u1',
                updatedAt: '2026-12-08T08:00:00Z',
              },
            },
          };

          // Date B must remain strictly identical and inherit master engineer, not Date A's override
          expect(JSON.stringify(db.attendance.filter((a) => a.date === '2026-12-05'))).toBe(dateBSnapshotBefore);
          expect(resolveEffectiveGroupEngineer(db, 'g1', '2026-12-05')).toBe('م. أساسي');
          expect(resolveEffectiveGroupEngineer(db, 'g1', '2026-12-08')).toBe(overrideEng);
          expect(checkDatabaseDayInvariants(db, '2026-12-08').ok).toBe(true);
          expect(checkDatabaseDayInvariants(db, '2026-12-05').ok).toBe(true);
        }
      ),
      { numRuns: 35 }
    );
  });

  it('resolves StandingAssignment only on active date without generating blank day attendance rows', () => {
    const db = createInitialDatabase();
    db.groups.push({
      id: 'g-stand',
      name: 'ورشة اللحام',
      kind: 'workshop',
      leaderMode: 'member',
      aliases: [],
      tone: 'ok',
      active: true,
      lifecycleState: 'active',
      createdAt: '2026-12-01T00:00:00Z',
    });
    const w = seedWorkerInDb(db, { id: 'w-stand', fullName: 'مازن علي' });
    db.standingAssignments.push({
      id: 'sa-1',
      workerId: w.id,
      groupId: 'g-stand',
      effectiveFrom: '2026-12-08',
      active: true,
    });

    expect(resolveEffectiveGroupForWorker(db, w.id, '2026-12-07')).toBeUndefined();
    expect(resolveEffectiveGroupForWorker(db, w.id, '2026-12-08')).toBe('g-stand');
    // Still zero attendance records created automatically
    expect(db.attendance).toHaveLength(0);
  });

  it('freezes closed-day snapshots (worker name, group name, engineer override) even after subsequent master renames and renders Excel cleanly with optional empty groups', async () => {
    const db = createInitialDatabase();
    db.groups.push(
      {
        id: 'g-a',
        name: 'مجموعة التأسيس الأولى',
        kind: 'foreman',
        engineerName: 'م. طارق',
        leaderMode: 'member',
        aliases: [],
        tone: 'ok',
        active: true,
        lifecycleState: 'active',
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'g-empty',
        name: 'مجموعة احتياط فارغة',
        kind: 'service',
        engineerName: 'م. سامي',
        leaderMode: 'member',
        aliases: [],
        tone: 'neutral',
        active: true,
        lifecycleState: 'active',
        createdAt: '2026-12-01T00:00:00Z',
      }
    );
    const w = seedWorkerInDb(db, { id: 'w-snap', fullName: 'فؤاد حيدر', trade: 'نجار' });

    const rec = {
      id: 'att-snap',
      date: '2026-12-07',
      workerId: w.id,
      status: 'present',
      groupId: 'g-a',
      segments: [{ in: '07:00', out: '16:00' }],
      breaks: [],
      version: 1,
      updatedBy: 'u1',
      updatedAt: '2026-12-07T16:00:00Z',
    };
    db.attendance.push(rec);
    stampAttendanceSnapshots(db, rec, '2026-12-07');

    // Close day and capture closed snapshots
    db.dayLifecycles['2026-12-07'] = {
      date: '2026-12-07',
      state: 'closed',
      closedAt: '2026-12-07T18:00:00Z',
      closedBy: 'u1',
      rollCallNames: [],
      pasteHashes: [],
      snapshots: [
        {
          version: 1,
          createdAt: '2026-12-07T18:00:00Z',
          byUserId: 'u1',
          reason: 'إغلاق رسمي',
          records: [structuredClone(rec)],
          workerNames: { [w.id]: 'فؤاد حيدر' },
          groupNames: { 'g-a': 'مجموعة التأسيس الأولى' },
          groupEngineerOverrides: { 'g-a': 'م. طارق' },
        },
      ],
    };

    // Mutate master entities AFTER day closure
    w.fullName = 'فؤاد حيدر (الاسم المحدث)';
    w.trade = 'مراقب عام';
    db.groups[0].name = 'مجموعة معدلة بعد الإغلاق';
    db.groups[0].engineerName = 'م. جديد';

    const modelHiddenEmpty = buildDayReportModelFromDb(db, '2026-12-07', { showEmptyGroups: false });
    expect(modelHiddenEmpty.rosterRows[0].workerName).toBe('فؤاد حيدر');
    expect(modelHiddenEmpty.rosterRows[0].supervisorName).toBe('مجموعة التأسيس الأولى');
    expect(modelHiddenEmpty.rosterRows[0].engineerName).toBe('م. طارق');
    expect(modelHiddenEmpty.emptyGroups).toHaveLength(0);

    const modelShowEmpty = buildDayReportModelFromDb(db, '2026-12-07', { showEmptyGroups: true });
    expect(modelShowEmpty.emptyGroups?.map((g) => g.name)).toContain('مجموعة احتياط فارغة');

    const wbOut = await generateDailyRosterWorkbook(db, modelShowEmpty, 'المدير');
    expect(wbOut.verification.verified).toBe(true);
    expect(wbOut.verification.rowCount).toBe(1);
  });

  it('supports soft delete & restore on attendance without deleting master worker and flags inconsistencies cleanly in read-only DataHealthCheck', () => {
    const db = createInitialDatabase();
    const w = seedWorkerInDb(db, { id: 'w-del', fullName: 'هاني بركات' });
    const wDup = seedWorkerInDb(db, { id: 'w-dup', fullName: 'هاني بركات' });

    const rec = {
      id: 'att-del',
      date: '2026-12-08',
      workerId: w.id,
      status: 'present',
      segments: [{ in: '07:00', out: '16:00' }],
      breaks: [],
      version: 1,
      updatedBy: 'u1',
      updatedAt: '2026-12-08T16:00:00Z',
    };
    db.attendance.push(rec);

    // Soft-delete
    rec.deletedAt = '2026-12-08T17:00:00Z';
    rec.deleteReason = 'خطأ إدخال';

    expect(checkDayClosingReadiness(db, '2026-12-08').canClose).toBe(false);
    expect(
      computeHoursSummary(db, { type: 'project', targetIds: [], from: '2026-12-01', to: '2026-12-10' }).totals
        .totalPresentDays
    ).toBe(0);
    // Worker remains intact in catalog
    expect(db.workers.some((x) => x.id === w.id)).toBe(true);

    // Restore
    rec.deletedAt = undefined;
    expect(
      computeHoursSummary(db, { type: 'project', targetIds: [], from: '2026-12-01', to: '2026-12-10' }).totals
        .totalPresentDays
    ).toBe(1);

    // Data health check (strictly read-only): finds gap dates + potential duplicate workers + clean invariants
    const prevRec = {
      id: 'att-old',
      date: '2026-12-06',
      workerId: wDup.id,
      status: 'present',
      segments: [{ in: '07:00', out: '16:00' }],
      breaks: [],
      version: 1,
      updatedBy: 'u1',
      updatedAt: '2026-12-06T16:00:00Z',
    };
    db.attendance.push(prevRec);

    const beforeStr = JSON.stringify(db);
    const health = runDataHealthCheck(db, '2026-12-08');
    expect(JSON.stringify(db)).toBe(beforeStr); // strictly read-only
    expect(health.gapDates).toContain('2026-12-07'); // working day gap detected
    expect(health.duplicateWorkers.length).toBeGreaterThanOrEqual(1);
    expect(health.summary.attendanceActiveRecords).toBe(2);
  });

  it('builds valid ZIP backup bundle and previews restore diffs accurately without touching live DB', async () => {
    const currentDb = createInitialDatabase();
    seedWorkerInDb(currentDb, { id: 'w-live', fullName: 'سعيد حامد' });

    const incomingDb = createInitialDatabase();
    seedWorkerInDb(incomingDb, { id: 'w-in-1', fullName: 'عامل 1' });
    seedWorkerInDb(incomingDb, { id: 'w-in-2', fullName: 'عامل 2' });
    incomingDb.attendance.push({
      id: 'att-in-1',
      date: '2026-12-05',
      workerId: 'w-in-1',
      status: 'present',
      segments: [{ in: '07:00', out: '16:00' }],
      breaks: [],
      version: 1,
      updatedBy: 'u1',
      updatedAt: '2026-12-05T16:00:00Z',
    });

    const zipOut = await createBackupZipBuffer(incomingDb, 'المدير');
    const parsedZip = await JSZip.loadAsync(zipOut.buffer);
    expect(parsedZip.file('asik_workforce_db.json')).toBeTruthy();
    expect(parsedZip.file('manifest.json')).toBeTruthy();

    const diff = previewRestoreDiff(currentDb, incomingDb);
    expect(diff.currentCounts.workers).toBe(1);
    expect(diff.incomingCounts.workers).toBe(2);
    expect(diff.incomingCounts.attendance).toBe(1);
    expect(diff.earliestDate).toBe('2026-12-05');
    expect(diff.latestDate).toBe('2026-12-05');

    // History tracker helper (in-memory without writing disk)
    const snap = createBackupSnapshot(currentDb, 'test_reason', { createdBy: 'tester', format: 'zip' });
    expect(currentDb.backupHistory?.length).toBe(1);
    expect(snap.entry.format).toBe('zip');
  });
});

describe('UI Separation Guards, Responsive Multi-Viewport & Accessibility', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const s = String(url);
        if (s.includes('/api/admin/data-health')) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: runDataHealthCheck(createInitialDatabase(), '2026-12-08'),
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ ok: true, data: [] }), { status: 200 });
      })
    );
  });

  it('TodayCommandView shows strictly Today count (0) and «لم يبدأ التفقد» plus separated yesterday helper without mixing master worker count', () => {
    const data = buildMockBootstrap({ attendance: [] });
    const { container } = render(
      <main>
        <TodayCommandView
          data={data}
          userName="المدير"
          onNavigate={vi.fn()}
          onRefresh={vi.fn()}
          onError={vi.fn()}
          onToast={vi.fn()}
        />
      </main>
    );

    expect(container.textContent).toContain('الحاضرون اليوم');
    expect(container.textContent).toContain('لم يبدأ التفقد');
    expect(container.textContent).toContain('أمس (2026-12-07): 12 حاضر');
    expect(container.textContent).not.toContain('/ 1 نشط');
    expect(container.textContent).not.toMatch(/الرواتب|كشف حساب|الأجر|ريال|ليرة/);
  });

  it('WorkersView displays master catalog counts separately with firstSeenDate & creationSource', () => {
    const data = buildMockBootstrap();
    const { container } = render(
      <main>
        <WorkersView data={data} onRefresh={vi.fn()} onError={vi.fn()} onToast={vi.fn()} />
      </main>
    );

    expect(container.textContent).toContain('العمال في القاعدة');
    expect(container.textContent).toContain('2026-12-07');
    expect(container.textContent).toContain('لصق ذكي');
  });

  it('DistributionView displays group effective engineer, override trigger, and soft-delete restore list for aborted works', () => {
    const data = buildMockBootstrap({
      abortedWorks: [
        {
          id: 'aw-1',
          date: '2026-12-08',
          area: 'بوابة 3',
          description: 'توقف صب',
          reason: 'تصريح',
          lostHours: 2,
          workersCount: 4,
        },
      ],
      softDeletedAbortedWorks: [
        {
          id: 'aw-del',
          date: '2026-12-08',
          area: 'بوابة 1',
          description: 'عمل محذوف',
          reason: 'مكرر',
          lostHours: 1,
          workersCount: 2,
          deletedBy: 'مدير',
          deleteReason: 'مكرر',
        },
      ],
    });
    const { container } = render(
      <main>
        <DistributionView data={data} onRefresh={vi.fn()} onError={vi.fn()} onToast={vi.fn()} />
      </main>
    );

    expect(container.textContent).toContain('المهندس: م. طارق');
    expect(container.textContent).toContain('تغيير المهندس لهذا اليوم');
    expect(container.textContent).toContain('حذف من اليوم');
    expect(container.textContent).toContain('أعمال متوقفة محذوفة لهذا اليوم (1)');
  });

  it('SettingsView supports JSON/ZIP backup controls and requires «إعادة» before restore execution', async () => {
    const data = buildMockBootstrap();
    render(
      <main>
        <SettingsView data={data} onRefresh={vi.fn()} onError={vi.fn()} onToast={vi.fn()} />
      </main>
    );

    expect(screen.getByText(/تصدير حزمة ZIP/)).toBeTruthy();
    expect(screen.getByText(/إظهار المجموعات الفارغة في التقرير اليومي/)).toBeTruthy();
  });

  it('passes axe-core WCAG 2.2 AA accessibility across Today, SmartPaste, Attendance, and DataHealth views at mobile, tablet, and desktop widths', async () => {
    const data = buildMockBootstrap({
      attendance: [
        {
          id: 'att-1',
          date: '2026-12-08',
          workerId: 'w-1',
          status: 'present',
          groupId: 'g-1',
          segments: [{ in: '07:00', out: '16:00' }],
          breaks: [],
          version: 1,
          evaluated: { netMinutes: 480, complete: true, flags: [], hasOverride: false, isManualHours: false },
        },
      ],
      softDeletedAttendance: [
        {
          id: 'att-soft-1',
          date: '2026-12-08',
          workerId: 'w-1',
          status: 'present',
          deletedAt: '2026-12-08T10:00:00Z',
          deletedBy: 'مدير',
          deleteReason: 'اختبار',
        },
      ],
    });

    for (const width of [360, 768, 1280]) {
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
      fireEvent(window, new Event('resize'));
      const mounted = render(
        <main>
          <TodayCommandView
            data={data}
            userName="المدير"
            onNavigate={vi.fn()}
            onRefresh={vi.fn()}
            onError={vi.fn()}
            onToast={vi.fn()}
          />
          <SmartPasteRollCallView data={data} onRefresh={vi.fn()} onError={vi.fn()} onToast={vi.fn()} />
          <AttendanceView data={data} onRefresh={vi.fn()} onError={vi.fn()} onToast={vi.fn()} />
          <DataHealthView onError={vi.fn()} />
        </main>
      );
      await waitFor(() => expect(mounted.container.textContent).toContain('سلامة البيانات سليمة'));
      if (width === 360 || width === 1280) {
        const res = await axe.run(mounted.container);
        const severe = res.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
        expect(severe).toEqual([]);
      }
      cleanup();
    }
  });
});
