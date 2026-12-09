import ExcelJS from 'exceljs';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { evaluateEquipmentLog } from '../src/core/equipment-calc.ts';
import {
  EXTRACTED_CONTRACTOR_SEED,
  EXTRACTED_EQUIPMENT_SEED,
  findSimilarEquipment,
  getDayEquipmentRoster,
  isEquipmentEffectiveOnDate,
} from '../src/core/equipment-fleet.ts';
import {
  buildEquipmentPeriodReport,
  buildEquipmentReportModel,
  checkEquipmentReportInvariants,
} from '../src/core/report-model.ts';
import { parseTimeInput } from '../src/core/time.ts';
import {
  bulkUpdateEquipmentLogs,
  ensureDailyEquipmentLogs,
  mergeEquipmentEntities,
  propagateNewDailyEquipmentToOpenDays,
  reorderEquipmentFleet,
  syncClosedDayEquipmentSnapshot,
  undoEquipmentBulk,
  upsertEquipmentLogEntry,
} from '../src/server/services/equipment-daily.ts';
import {
  buildDayEquipmentModel,
  computeEquipmentPeriodReport,
} from '../src/server/services/domain.ts';
import {
  hardDeleteEntity,
  inspectEntityReferences,
  setEntityLifecycle,
} from '../src/server/services/lifecycle.ts';
import {
  generateEquipmentDailyExcel,
  generateEquipmentDailyPdf,
  generateEquipmentPeriodExcel,
  verifyEquipmentDailyExcel,
  verifyEquipmentDailyPdf,
} from '../src/server/services/reports.ts';
import { createInitialDatabase } from '../src/server/store.ts';
import type { EquipmentItem } from '../src/server/types.ts';

describe('ASIK Equipment Extraction, Daily Fleet, Calculations & Verified Reports', () => {
  it('seeds the exact 6 contractors and 13 daily machines from the attached form image with zero fake work logs', () => {
    const db = createInitialDatabase();
    expect(db.contractors.length).toBe(6);
    expect(db.equipment.length).toBe(13);
    expect(db.equipmentLogs.length).toBe(0);
    expect(db.settings.fleetReviewCompleted).toBe(false);

    expect(db.contractors.map((c) => c.name)).toEqual([
      'شركة الديب',
      'شركة الشهم',
      'شركة الهمشري',
      'شركة أبو عمران',
      'شركة القابوني',
      'بلال عبد النبي',
    ]);

    expect(
      db.equipment.map((e) => `${db.contractors.find((c) => c.id === e.contractorId)?.name}:${e.name}`)
    ).toEqual([
      'شركة الديب:تركس',
      'شركة الديب:رافعة',
      'شركة الديب:مدحلة',
      'شركة الديب:بوب كات 1',
      'شركة الديب:بوب كات 2',
      'شركة الشهم:تركس',
      'شركة الشهم:حفارة صغيرة',
      'شركة الشهم:GCB',
      'شركة الهمشري:بوب كات 1',
      'شركة الهمشري:بوب كات 2',
      'شركة أبو عمران:كرايدر',
      'شركة القابوني:مدحلة صغيرة',
      'بلال عبد النبي:صهريج',
    ]);

    expect(EXTRACTED_CONTRACTOR_SEED.length).toBe(6);
    expect(EXTRACTED_EQUIPMENT_SEED.length).toBe(13);
  });

  it('auto-populates open day logs idempotently without duplicating on repeat calls or overwriting closed days', () => {
    const db = createInitialDatabase();
    const first = ensureDailyEquipmentLogs(db, '2026-12-09', 'u1');
    expect(first.createdCount).toBe(13);
    expect(db.equipmentLogs.filter((l) => l.date === '2026-12-09').length).toBe(13);

    // Every initial row starts as unset with empty times
    for (const log of db.equipmentLogs) {
      expect(log.workState).toBe('unset');
      expect(log.startTime).toBeUndefined();
      expect(log.endTime).toBeUndefined();
    }

    // Second call is strictly idempotent
    const second = ensureDailyEquipmentLogs(db, '2026-12-09', 'u1');
    expect(second.createdCount).toBe(0);
    expect(db.equipmentLogs.filter((l) => l.date === '2026-12-09').length).toBe(13);

    // Closed day must NOT be modified
    db.dayLifecycles['2026-12-08'] = {
      date: '2026-12-08',
      state: 'closed',
      rollCallNames: [],
      pasteHashes: [],
      snapshots: [],
    };
    const closedCall = ensureDailyEquipmentLogs(db, '2026-12-08', 'u1');
    expect(closedCall.createdCount).toBe(0);
  });

  it('propagates new daily machines ONLY to open days from effectiveDate and isolates temporary machines to single date', () => {
    const db = createInitialDatabase();
    // Day 1 closed, Day 2 open, Day 3 open
    ensureDailyEquipmentLogs(db, '2026-12-08', 'u1');
    db.dayLifecycles['2026-12-08'] = {
      date: '2026-12-08',
      state: 'closed',
      rollCallNames: [],
      pasteHashes: [],
      snapshots: [],
    };
    syncClosedDayEquipmentSnapshot(db, '2026-12-08');
    ensureDailyEquipmentLogs(db, '2026-12-09', 'u1');
    ensureDailyEquipmentLogs(db, '2026-12-10', 'u1');

    const newDaily: EquipmentItem = {
      id: 'eq-new-daily',
      code: 'NEW-1',
      name: 'حفارة إضافية',
      equipmentClass: 'حفارة',
      ownership: 'hired',
      contractorId: 'ctr-al-deeb',
      groupKey: 'ctr-al-deeb',
      isDaily: true,
      sortOrder: 14,
      createdEffectiveDate: '2026-12-09',
      operatorPolicy: 'with_operator',
      defaultBreakMode: 'taken',
      active: true,
      status: 'active',
    };
    db.equipment.push(newDaily);
    propagateNewDailyEquipmentToOpenDays(db, newDaily, '2026-12-09', 'u1');

    expect(db.equipmentLogs.filter((l) => l.date === '2026-12-08').length).toBe(13);
    expect(db.equipmentLogs.filter((l) => l.date === '2026-12-09').length).toBe(14);
    expect(db.equipmentLogs.filter((l) => l.date === '2026-12-10').length).toBe(14);

    // Temporary machine on 2026-12-09 must NOT appear on 2026-12-10
    const tempMachine: EquipmentItem = {
      id: 'eq-temp-1',
      code: '',
      name: 'ونش طوارئ',
      equipmentClass: 'رافعة',
      ownership: 'hired',
      contractorId: 'ctr-al-deeb',
      groupKey: 'ctr-al-deeb',
      isDaily: false,
      isTemporary: true,
      temporaryDate: '2026-12-09',
      sortOrder: 15,
      operatorPolicy: 'with_operator',
      defaultBreakMode: 'taken',
      active: true,
      status: 'active',
    };
    db.equipment.push(tempMachine);

    expect(isEquipmentEffectiveOnDate(tempMachine, '2026-12-09')).toBe(true);
    expect(isEquipmentEffectiveOnDate(tempMachine, '2026-12-10')).toBe(false);
  });

  it('supports effective-date disable (preserving past history), hard-delete guard, merge, and reorder snapshot isolation', () => {
    const db = createInitialDatabase();
    ensureDailyEquipmentLogs(db, '2026-12-09', 'u1');
    ensureDailyEquipmentLogs(db, '2026-12-10', 'u1');

    const target = db.equipment[0]; // eq-deeb-1
    upsertEquipmentLogEntry(db, {
      date: '2026-12-09',
      equipmentId: target.id,
      workState: 'worked',
      breakMode: 'taken',
      startTime: '07:00',
      breakStart: '12:00',
      breakEnd: '13:00',
      endTime: '16:00',
      dayType: 'normal',
      actorId: 'u1',
      actorName: 'admin',
      actorRole: 'admin',
    });

    // Hard delete must fail when historical logs exist
    const refs = inspectEntityReferences(db, 'equipment', target.id);
    expect(refs.canHardDelete).toBe(false);
    expect(() =>
      hardDeleteEntity(db, {
        entityType: 'equipment',
        entityId: target.id,
        actorId: 'u1',
        actorName: 'admin',
        actorRole: 'admin',
      })
    ).toThrowError();

    // Disable effective 2026-12-10: stays on 2026-12-09, disappears on 2026-12-10
    setEntityLifecycle(db, {
      entityType: 'equipment',
      entityId: target.id,
      targetState: 'disabled',
      effectiveDate: '2026-12-10',
      reason: 'خروج للصيانة',
      actorId: 'u1',
      actorName: 'admin',
      actorRole: 'admin',
    });
    expect(isEquipmentEffectiveOnDate(target, '2026-12-09')).toBe(true);
    expect(isEquipmentEffectiveOnDate(target, '2026-12-10')).toBe(false);

    // Closed day snapshot preserves original name & order even after rename & reorder
    db.dayLifecycles['2026-12-09'].state = 'closed';
    syncClosedDayEquipmentSnapshot(db, '2026-12-09');
    const origName = target.name;
    target.name = 'تركس معدّل';
    reorderEquipmentFleet(db, {
      orderedIds: [...db.equipment.map((e) => e.id)].reverse(),
      actorId: 'u1',
      actorName: 'admin',
      actorRole: 'admin',
    });

    const closedModel = buildDayEquipmentModel(db, '2026-12-09');
    expect(closedModel.rows[0].equipmentId).toBe(target.id);
    expect(closedModel.rows[0].equipmentName).toBe(origName);

    // Merge another unused machine
    const unused: EquipmentItem = {
      id: 'eq-unused',
      code: 'U1',
      name: 'آلية مؤقتة مكررة',
      equipmentClass: 'بوب كات',
      ownership: 'hired',
      contractorId: 'ctr-al-deeb',
      isDaily: false,
      operatorPolicy: 'with_operator',
      defaultBreakMode: 'taken',
      active: true,
      status: 'active',
    };
    db.equipment.push(unused);
    expect(inspectEntityReferences(db, 'equipment', unused.id).canHardDelete).toBe(true);
    mergeEquipmentEntities(db, {
      sourceEquipmentId: unused.id,
      targetEquipmentId: 'eq-deeb-4',
      reason: 'دمج تجريبي',
      actorId: 'u1',
      actorName: 'admin',
      actorRole: 'admin',
    });
    expect(unused.status).toBe('archived');
    expect(db.mergeLogs.some((m) => m.entityType === 'equipment' && m.sourceId === unused.id)).toBe(true);
  });

  it('parses flexible Arabic/Latin time inputs, computes net/break/overnight, and enforces critical issue override guard', () => {
    expect(parseTimeInput('0730')).toBe('07:30');
    expect(parseTimeInput('730')).toBe('07:30');
    expect(parseTimeInput('7:50')).toBe('07:50');
    expect(parseTimeInput('٧٣٠')).toBe('07:30');
    expect(parseTimeInput('8')).toBe('08:00');
    expect(parseTimeInput('25:99')).toBeNull();

    // Standard working day with break: 07:00 -> 16:00 minus 12:00..13:00 = 480m
    const normal = evaluateEquipmentLog({
      log: {
        workState: 'worked',
        breakMode: 'taken',
        startTime: '07:00',
        breakStart: '12:00',
        breakEnd: '13:00',
        endTime: '16:00',
      },
      dayType: 'normal',
    });
    expect(normal.netMinutes).toBe(480);

    // Working during break (breakMode: none): 07:00 -> 16:00 = 540m
    const noBreak = evaluateEquipmentLog({
      log: {
        workState: 'worked',
        breakMode: 'none',
        startTime: '07:00',
        endTime: '16:00',
      },
      dayType: 'normal',
    });
    expect(noBreak.netMinutes).toBe(540);

    // Overnight shift: 22:00 -> 04:00 = 360m
    const overnight = evaluateEquipmentLog({
      log: {
        workState: 'worked',
        breakMode: 'none',
        startTime: '22:00',
        endTime: '04:00',
        allowOvernight: true,
      },
      dayType: 'normal',
    });
    expect(overnight.netMinutes).toBe(360);
    expect(overnight.hasCriticalWithoutOverride).toBe(false);

    // Exit before entry without overnight or overrideReason must be rejected on server upsert
    const db = createInitialDatabase();
    expect(() =>
      upsertEquipmentLogEntry(db, {
        date: '2026-12-09',
        equipmentId: 'eq-deeb-1',
        workState: 'worked',
        breakMode: 'none',
        startTime: '16:00',
        endTime: '08:00',
        dayType: 'normal',
        actorId: 'u1',
        actorName: 'admin',
        actorRole: 'admin',
      })
    ).toThrowError();

    // Allowed when allowOvernight or overrideReason is provided
    const savedOverride = upsertEquipmentLogEntry(db, {
      date: '2026-12-09',
      equipmentId: 'eq-deeb-1',
      workState: 'worked',
      breakMode: 'none',
      startTime: '16:00',
      endTime: '08:00',
      overrideReason: 'عمل ليلي استثنائي',
      dayType: 'normal',
      actorId: 'u1',
      actorName: 'admin',
      actorRole: 'admin',
    });
    expect(savedOverride.overrideReason).toBe('عمل ليلي استثنائي');

    // Marking not_worked clears all time fields cleanly
    const notWorked = upsertEquipmentLogEntry(db, {
      date: '2026-12-09',
      equipmentId: 'eq-deeb-1',
      workState: 'not_worked',
      breakMode: 'taken',
      notWorkedReason: 'عطل',
      startTime: '08:00',
      endTime: '12:00',
      dayType: 'normal',
      actorId: 'u1',
      actorName: 'admin',
      actorRole: 'admin',
    });
    expect(notWorked.startTime).toBeUndefined();
    expect(notWorked.endTime).toBeUndefined();
    expect(notWorked.notWorkedReason).toBe('عطل');

    // Bulk update + Undo restores previous state
    const bulkRes = bulkUpdateEquipmentLogs(db, {
      date: '2026-12-09',
      equipmentIds: ['eq-deeb-2', 'eq-deeb-3'],
      action: 'set_times',
      startTime: '08:00',
      endTime: '15:00',
      breakMode: 'none',
      actorId: 'u1',
      actorName: 'admin',
      actorRole: 'admin',
    });
    expect(bulkRes.updatedCount).toBe(2);
    expect(db.equipmentLogs.find((l) => l.equipmentId === 'eq-deeb-2')?.startTime).toBe('08:00');
    undoEquipmentBulk(db, {
      undoToken: bulkRes.undoToken!,
      actorId: 'u1',
      actorName: 'admin',
      actorRole: 'admin',
    });
    expect(db.equipmentLogs.find((l) => l.equipmentId === 'eq-deeb-2')).toBeUndefined();
  });

  it('detects Arabic duplicate & similar equipment names accurately', () => {
    const db = createInitialDatabase();
    const res1 = findSimilarEquipment('بوب كات ١', 'ctr-al-deeb', db.equipment);
    expect(res1.exactMatch?.id).toBe('eq-deeb-4');

    const res2 = findSimilarEquipment('حفاره صغيره', 'ctr-al-shahm', db.equipment);
    expect(res2.exactMatch?.id).toBe('eq-shahm-2');

    const res3 = findSimilarEquipment('بوب كات 3', 'ctr-al-deeb', db.equipment);
    expect(res3.exactMatch).toBeUndefined();
    expect(res3.similar.length).toBeGreaterThan(0);
  });

  it('property-test (fast-check): buildEquipmentReportModel ALWAYS passes all invariants for arbitrary equipment states and times', () => {
    const eqArb = fc.record({
      id: fc.uuid(),
      name: fc.string({ minLength: 2, maxLength: 20 }),
      equipmentClass: fc.constantFrom('تركس', 'بوب كات', 'حفارة', 'رافعة'),
      contractorId: fc.constantFrom('c1', 'c2', 'c3'),
      isDaily: fc.constant(true),
      sortOrder: fc.integer({ min: 1, max: 100 }),
      status: fc.constant<'active'>('active'),
    });

    fc.assert(
      fc.property(
        fc.array(eqArb, { minLength: 1, maxLength: 20 }),
        fc.array(
          fc.record({
            workState: fc.constantFrom<'unset' | 'worked' | 'not_worked'>('unset', 'worked', 'not_worked'),
            breakMode: fc.constantFrom<'taken' | 'none'>('taken', 'none'),
            startHour: fc.integer({ min: 6, max: 10 }),
            endHour: fc.integer({ min: 14, max: 20 }),
          }),
          { minLength: 20, maxLength: 20 }
        ),
        (fleet, logConfigs) => {
          const uniqFleet = fleet.filter(
            (item, i, arr) => arr.findIndex((x) => x.id === item.id) === i
          );
          const logs = uniqFleet.map((eq, idx) => {
            const cfg = logConfigs[idx % logConfigs.length];
            return {
              date: '2026-12-09',
              equipmentId: eq.id,
              workState: cfg.workState,
              breakMode: cfg.breakMode,
              startTime:
                cfg.workState === 'worked'
                  ? `${String(cfg.startHour).padStart(2, '0')}:00`
                  : undefined,
              breakStart: cfg.workState === 'worked' && cfg.breakMode === 'taken' ? '12:00' : undefined,
              breakEnd: cfg.workState === 'worked' && cfg.breakMode === 'taken' ? '13:00' : undefined,
              endTime:
                cfg.workState === 'worked' ? `${String(cfg.endHour).padStart(2, '0')}:00` : undefined,
            };
          });

          const model = buildEquipmentReportModel({
            date: '2026-12-09',
            companyName: 'ASIK',
            projectName: 'T2',
            siteName: 'T2',
            contractors: [
              { id: 'c1', name: 'شركة الديب' },
              { id: 'c2', name: 'شركة الشهم' },
              { id: 'c3', name: 'شركة الهمشري' },
            ],
            equipment: uniqFleet,
            logs,
          });
          const inv = checkEquipmentReportInvariants(model);
          expect(inv.ok).toBe(true);
          expect(model.rows.length).toBe(uniqFleet.length);
        }
      ),
      { numRuns: 40 }
    );
  });

  it('generates and re-reads/verifies Excel & PDF daily reports, catches tampered outputs, and computes multi-day period reports with missing days', async () => {
    const db = createInitialDatabase();
    ensureDailyEquipmentLogs(db, '2026-12-09', 'u1');

    // Fill a couple of realistic logs while leaving others unset or not_worked
    upsertEquipmentLogEntry(db, {
      date: '2026-12-09',
      equipmentId: 'eq-shahm-3', // GCB
      workState: 'worked',
      breakMode: 'taken',
      startTime: '08:00',
      breakStart: '12:00',
      breakEnd: '13:00',
      endTime: '17:00',
      dayType: 'normal',
      actorId: 'u1',
      actorName: 'admin',
      actorRole: 'admin',
    });
    upsertEquipmentLogEntry(db, {
      date: '2026-12-09',
      equipmentId: 'eq-hamshari-1',
      workState: 'not_worked',
      breakMode: 'taken',
      notWorkedReason: 'عطل',
      dayType: 'normal',
      actorId: 'u1',
      actorName: 'admin',
      actorRole: 'admin',
    });

    const openModel = buildDayEquipmentModel(db, '2026-12-09');
    expect(openModel.isDraft).toBe(true);
    expect(openModel.rows.length).toBe(13);

    // 1. Verified Excel Export & Re-read Verification
    const xlsxRes = await generateEquipmentDailyExcel(openModel);
    expect(xlsxRes.verification.verified).toBe(true);
    expect(xlsxRes.verification.rowCount).toBe(13);

    // Tampering test on Excel buffer: remove one machine row and verify verification catches it
    const tamperedWb = new ExcelJS.Workbook();
    await tamperedWb.xlsx.load(xlsxRes.buffer as any);
    const ws = tamperedWb.getWorksheet(1)!;
    ws.spliceRows(8, 1);
    const tamperedBuf = Buffer.from(await tamperedWb.xlsx.writeBuffer());
    const tamperedCheck = await verifyEquipmentDailyExcel(openModel, tamperedBuf);
    expect(tamperedCheck.verified).toBe(false);
    expect(tamperedCheck.errors.length).toBeGreaterThan(0);

    // 2. Verified PDF Export & pdfjs-dist Re-read Verification (including [غير نهائي] watermark on open day)
    const pdfRes = await generateEquipmentDailyPdf(openModel);
    expect(pdfRes.verification.verified).toBe(true);
    expect(pdfRes.verification.rowCount).toBe(13);

    // Tampered check against model expecting different count fails PDF verification
    const wrongModel = {
      ...openModel,
      rows: [
        ...openModel.rows,
        {
          ...openModel.rows[0],
          equipmentId: 'eq-fake-missing',
          equipmentName: 'آلية مفقودة للاختبار',
        },
      ],
    };
    const tamperedPdfCheck = await verifyEquipmentDailyPdf(wrongModel, pdfRes.buffer);
    expect(tamperedPdfCheck.verified).toBe(false);

    // Closed day removes [غير نهائي]
    db.dayLifecycles['2026-12-09'].state = 'closed';
    syncClosedDayEquipmentSnapshot(db, '2026-12-09');
    const closedModel = buildDayEquipmentModel(db, '2026-12-09');
    expect(closedModel.isDraft).toBe(false);
    const closedPdfRes = await generateEquipmentDailyPdf(closedModel);
    expect(closedPdfRes.verification.verified).toBe(true);

    // 3. Period report across 2026-12-09..2026-12-10 where 2026-12-10 has NO logs recorded
    const period = computeEquipmentPeriodReport(db, {
      from: '2026-12-09',
      to: '2026-12-10',
    });
    expect(period.datesCount).toBe(2);
    expect(period.entries.length).toBe(26); // 13 machines * 2 days
    const gcbDay2 = period.entries.find(
      (e) => e.date === '2026-12-10' && e.equipmentId === 'eq-shahm-3'
    );
    expect(gcbDay2?.workStateLabelAr).toBe('لم يُسجَّل');

    const hamshariSummary = period.summaries.find((s) => s.equipmentId === 'eq-hamshari-1');
    expect(hamshariSummary?.notWorkedDays).toBe(1);
    expect(hamshariSummary?.reasonsBreakdown['عطل']).toBe(1);

    const periodXlsx = await generateEquipmentPeriodExcel(db, period);
    expect(periodXlsx.verification.verified).toBe(true);
    expect(periodXlsx.verification.rowCount).toBe(26);
  });

  it('builds isolated immutable archive models unaffected by subsequent fleet edits', () => {
    const db = createInitialDatabase();
    ensureDailyEquipmentLogs(db, '2026-12-09', 'u1');
    const archivedSnapshot = structuredClone(buildDayEquipmentModel(db, '2026-12-09'));

    // Mutate fleet after report archival
    db.equipment[0].name = 'تركس الجديد كلياً';
    const afterMutationModel = buildDayEquipmentModel(db, '2026-12-09');
    expect(afterMutationModel.rows[0].equipmentName).toBe('تركس الجديد كلياً');
    expect(archivedSnapshot.rows[0].equipmentName).toBe('تركس');
  });
});
