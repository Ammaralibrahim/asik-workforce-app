import mongoose from 'mongoose';
import { supportsTransactions } from '@/lib/db/mongoose';
import { WorkerModel } from '@/lib/db/models/Worker';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import {
  DistributionAssignmentModel,
  DistributionGroupModel,
} from '@/lib/db/models/Distribution';
import {
  MachineryDailyRecordModel,
  MachineryModel,
} from '@/lib/db/models/Machinery';
import { MachineryTimesheetModel } from '@/lib/db/models/MachineryTimesheet';
import { getOrCreateSettings } from '@/lib/settings-service';
import { evaluateDistributionInvariants } from '@/lib/distribution-rules';
import { runOperationalValidation } from '@/lib/validation-engine';
import {
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
} from '@/lib/machinery-calc';
import { formatDamascusTimestamp, getWeekDates } from '@/lib/timezone';
import {
  computeAttendanceReport,
  computeDailyDistributionReport,
  computeDailyMachineryReport,
  computeWeeklyMachineryMatrixReport,
  isSupervisionCategory,
  type ReportBaseContext,
} from './report-services';
import type { ReportDataset, ReportExceptionItem } from './types';
import type {
  AttendanceStatusFilter,
  DistributionStatusFilter,
  ReportType,
} from '@/types/domain';

async function withConsistentReadSnapshot<T>(
  fn: (session: mongoose.ClientSession | null) => Promise<T>
): Promise<T> {
  if (!supportsTransactions()) {
    return fn(null);
  }
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(
      async () => {
        result = await fn(session);
      },
      { readConcern: { level: 'snapshot' } }
    );
    return result;
  } catch (err) {
    // Graceful fallback if MongoDB deployment/tier restricts snapshot transactions
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg.includes('transaction') ||
      msg.includes('Snapshot') ||
      msg.includes('readConcern') ||
      msg.includes('sharded cluster')
    ) {
      return fn(null);
    }
    throw err;
  } finally {
    await session.endSession();
  }
}

function computeRevisionHash(timestamps: Array<Date | string | undefined>): string {
  let maxMs = 0;
  for (const t of timestamps) {
    if (!t) continue;
    const ms = new Date(t).getTime();
    if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
  }
  return `rev-${timestamps.length}-${maxMs}`;
}

export interface BuildReportParams {
  reportType: ReportType;
  operationalDate: string;
  dateRangeEnd?: string;
  machineryId?: string;
  timesheetId?: string;
  company?: string;
  responsiblePerson?: string;
  attendanceStatus?: AttendanceStatusFilter;
  distributionStatus?: DistributionStatusFilter;
  preparedBy: string;
}

export async function buildReportDataset(
  params: BuildReportParams
): Promise<ReportDataset> {
  const settings = await getOrCreateSettings();
  const generatedAtText = formatDamascusTimestamp();

  const normalizedRangeEnd =
    params.dateRangeEnd && params.dateRangeEnd >= params.operationalDate
      ? params.dateRangeEnd
      : undefined;

  const base: ReportBaseContext = {
    reportType: params.reportType,
    companyName: settings.companyName,
    projectName: settings.projectName,
    shiftName: settings.shiftName,
    operationalDate: params.operationalDate,
    dateRangeEnd: normalizedRangeEnd,
    generatedAtText,
    preparedBy: params.preparedBy || settings.preparedByDefault,
  };

  return withConsistentReadSnapshot<ReportDataset>(
    async (session): Promise<ReportDataset> => {
      const opt = session ? { session } : undefined;

    if (params.reportType === 'daily_attendance') {
      const startDate = params.operationalDate;
      const endDate = normalizedRangeEnd || startDate;
      const dateQuery =
        startDate === endDate
          ? startDate
          : { $gte: startDate, $lte: endDate };

      const workers = await WorkerModel.find(
        { mergedIntoId: { $exists: false } },
        null,
        opt
      ).lean();
      const attendanceDocs = await AttendanceModel.find(
        { operationalDate: dateQuery },
        null,
        opt
      )
        .sort({ operationalDate: 1, createdAt: 1 })
        .lean();

      const dataRevision = computeRevisionHash(
        attendanceDocs.map((a) => a.updatedAt)
      );

      return computeAttendanceReport({
        base: { ...base, dataRevision },
        workers: workers.map((w) => ({
          _id: String(w._id),
          workerCode: w.workerCode,
          arabicName: w.arabicName,
          normalizedArabicName: w.normalizedArabicName,
          category: w.category,
          status: w.status,
        })),
        attendance: attendanceDocs.map((a) => ({
          _id: String(a._id),
          operationalDate: a.operationalDate,
          workerId: String(a.workerId),
          workerNameSnapshot: a.workerNameSnapshot,
          status: a.status,
          arrivalTime: a.arrivalTime,
          source: a.source,
          notes: a.notes,
        })),
        attendanceStatus: params.attendanceStatus,
      });
    }

    if (params.reportType === 'daily_distribution') {
      const workers = await WorkerModel.find(
        { mergedIntoId: { $exists: false } },
        null,
        opt
      ).lean();
      const attendanceDocs = await AttendanceModel.find(
        { operationalDate: params.operationalDate },
        null,
        opt
      )
        .sort({ createdAt: 1 })
        .lean();
      const groups = await DistributionGroupModel.find(
        { operationalDate: params.operationalDate },
        null,
        opt
      )
        .sort({ sortOrder: 1, createdAt: 1 })
        .lean();
      const assignments = await DistributionAssignmentModel.find(
        { operationalDate: params.operationalDate },
        null,
        opt
      )
        .sort({ assignedAt: 1, createdAt: 1 })
        .lean();

      const dataRevision = computeRevisionHash([
        ...attendanceDocs.map((a) => a.updatedAt),
        ...groups.map((g) => g.updatedAt),
        ...assignments.map((a) => a.updatedAt),
      ]);

      return computeDailyDistributionReport({
        base: { ...base, dataRevision },
        workers: workers.map((w) => ({
          _id: String(w._id),
          workerCode: w.workerCode,
          arabicName: w.arabicName,
          normalizedArabicName: w.normalizedArabicName,
          category: w.category,
          status: w.status,
        })),
        attendance: attendanceDocs.map((a) => ({
          _id: String(a._id),
          operationalDate: a.operationalDate,
          workerId: String(a.workerId),
          workerNameSnapshot: a.workerNameSnapshot,
          status: a.status,
          arrivalTime: a.arrivalTime,
          source: a.source,
          notes: a.notes,
        })),
        groups: groups.map((g) => ({
          _id: String(g._id),
          operationalDate: g.operationalDate,
          name: g.name,
          responsiblePerson: g.responsiblePerson,
          notes: g.notes,
          sortOrder: g.sortOrder,
        })),
        assignments: assignments.map((a) => ({
          _id: String(a._id),
          operationalDate: a.operationalDate,
          workerId: String(a.workerId),
          workerNameSnapshot: a.workerNameSnapshot,
          groupId: String(a.groupId),
          notes: a.notes,
        })),
        filters: {
          responsiblePerson: params.responsiblePerson,
          attendanceStatus: params.attendanceStatus,
          distributionStatus: params.distributionStatus,
        },
      });
    }

    if (params.reportType === 'undistributed_workers') {
      const workers = await WorkerModel.find(
        { mergedIntoId: { $exists: false } },
        null,
        opt
      ).lean();
      const attendanceDocs = await AttendanceModel.find(
        { operationalDate: params.operationalDate },
        null,
        opt
      ).lean();
      const groups = await DistributionGroupModel.find(
        { operationalDate: params.operationalDate },
        null,
        opt
      ).lean();
      const assignments = await DistributionAssignmentModel.find(
        { operationalDate: params.operationalDate },
        null,
        opt
      ).lean();

      const dataRevision = computeRevisionHash([
        ...attendanceDocs.map((a) => a.updatedAt),
        ...assignments.map((a) => a.updatedAt),
      ]);

      return computeDailyDistributionReport({
        base: { ...base, dataRevision },
        workers: workers.map((w) => ({
          _id: String(w._id),
          workerCode: w.workerCode,
          arabicName: w.arabicName,
          normalizedArabicName: w.normalizedArabicName,
          category: w.category,
          status: w.status,
        })),
        attendance: attendanceDocs.map((a) => ({
          _id: String(a._id),
          operationalDate: a.operationalDate,
          workerId: String(a.workerId),
          workerNameSnapshot: a.workerNameSnapshot,
          status: a.status,
          arrivalTime: a.arrivalTime,
          source: a.source,
          notes: a.notes,
        })),
        groups: groups.map((g) => ({
          _id: String(g._id),
          operationalDate: g.operationalDate,
          name: g.name,
          responsiblePerson: g.responsiblePerson,
          notes: g.notes,
          sortOrder: g.sortOrder,
        })),
        assignments: assignments.map((a) => ({
          _id: String(a._id),
          operationalDate: a.operationalDate,
          workerId: String(a.workerId),
          workerNameSnapshot: a.workerNameSnapshot,
          groupId: String(a.groupId),
          notes: a.notes,
        })),
        filters: {
          distributionStatus: 'undistributed',
        },
      });
    }

    if (params.reportType === 'daily_machinery') {
      const machines = await MachineryModel.find({}, null, opt).lean();
      const records = await MachineryDailyRecordModel.find(
        { operationalDate: params.operationalDate },
        null,
        opt
      )
        .sort({ owningCompanySnapshot: 1, createdAt: 1 })
        .lean();

      const dataRevision = computeRevisionHash(records.map((r) => r.updatedAt));

      return computeDailyMachineryReport({
        base: { ...base, dataRevision },
        machines: machines.map((m) => ({
          _id: String(m._id),
          machineryCode: m.machineryCode,
          name: m.name,
          owningCompany: m.owningCompany,
          category: m.category,
          driverName: m.driverName,
          defaultOperatorName: m.defaultOperatorName,
          status: m.status,
        })),
        records: records.map((r) => ({
          _id: String(r._id),
          operationalDate: r.operationalDate,
          machineryId: String(r.machineryId),
          machineryNameSnapshot: r.machineryNameSnapshot,
          owningCompanySnapshot: r.owningCompanySnapshot,
          driverNameSnapshot: r.driverNameSnapshot,
          sessionNumber: r.sessionNumber,
          dailyStatus: r.dailyStatus,
          entryTime: r.entryTime,
          break1Time: r.break1Time,
          break2Time: r.break2Time,
          exitTime: r.exitTime,
          startTime: r.startTime,
          endTime: r.endTime,
          breakMinutes: r.breakMinutes,
          netWorkingMinutes: r.netWorkingMinutes,
          isComplete: r.isComplete,
          validationNote: r.validationNote,
          operatorName: r.operatorName,
          notes: r.notes,
        })),
        company: params.company,
        machineryId: params.machineryId,
      });
    }

    if (params.reportType === 'weekly_timesheet') {
      if (params.timesheetId) {
        const ts = await MachineryTimesheetModel.findById(
          params.timesheetId,
          null,
          opt
        ).lean();
        if (!ts) {
          throw new Error('Selected weekly timesheet snapshot was not found.');
        }

        const recomputedTotal = ts.dailyRows.reduce(
          (sum, d) =>
            sum +
            (d.dailyStatus === 'working' && d.isComplete && d.netWorkingMinutes
              ? d.netWorkingMinutes
              : 0),
          0
        );

        const exceptions: ReportExceptionItem[] = [];
        if (recomputedTotal !== ts.totalWorkingMinutes) {
          exceptions.push({
            id: `ts-mismatch-${ts._id}`,
            severity: 'blocking',
            title: 'Timesheet total reconciliation mismatch',
            detail: `Stored weekly total (${formatMinutesToHHMM(ts.totalWorkingMinutes)}) differs from daily sum (${formatMinutesToHHMM(recomputedTotal)}). Regenerate timesheet in Machinery.`,
            actionHref: '/machinery',
          });
        }
        if ((ts.incompleteDaysCount ?? 0) > 0) {
          exceptions.push({
            id: `ts-incomplete-${ts._id}`,
            severity: 'warning',
            title: 'Incomplete working days in snapshot',
            detail: `${ts.incompleteDaysCount} day(s) in this weekly timesheet have incomplete Entry/Exit/Break bounds.`,
            actionHref: '/machinery',
          });
        }
        return {
          ...base,
          operationalDate: ts.weekStartDate,
          dateRangeEnd: ts.weekEndDate,
          preparedBy: ts.preparedBy,
          reviewedBy: ts.reviewedBy,
          approvedBy: ts.approvedBy,
          dataRevision: computeRevisionHash([ts.updatedAt]),
          title: `Weekly Machinery Timesheet (${ts.timesheetCode})`,
          subtitle: `${ts.machineryName}${ts.owningCompany ? ` · ${ts.owningCompany}` : ''} (${ts.weekStartDate} to ${ts.weekEndDate})`,
          summaryPairs: [
            {
              label: 'Machine',
              value: `${ts.machineryName}${ts.owningCompany ? ` (${ts.owningCompany})` : ''}`,
            },
            { label: 'Driver', value: ts.operatorName || '—' },
            {
              label: 'Weekly Total',
              value: `${formatMinutesToHHMM(recomputedTotal)} hrs`,
            },
            {
              label: 'Incomplete Days',
              value: String(ts.incompleteDaysCount ?? 0),
            },
          ],
          columns: [
            { key: 'date', header: 'Date', width: 13, align: 'center', dataType: 'date' },
            { key: 'dayLabel', header: 'Day', width: 13, align: 'center', dataType: 'text' },
            { key: 'dailyStatus', header: 'Status', width: 14, align: 'center', dataType: 'status' },
            { key: 'entryTime', header: 'Entry', width: 9, align: 'center', dataType: 'time' },
            { key: 'break1Time', header: 'Break 1', width: 9, align: 'center', dataType: 'time' },
            { key: 'break2Time', header: 'Break 2', width: 9, align: 'center', dataType: 'time' },
            { key: 'exitTime', header: 'Exit', width: 9, align: 'center', dataType: 'time' },
            { key: 'breakMinutes', header: 'Break (m)', width: 10, isNumeric: true, align: 'center', dataType: 'integer', numberFormat: '#,##0' },
            { key: 'netHours', header: 'Net Hours', width: 12, align: 'center', dataType: 'duration_minutes' },
            { key: 'decimalHours', header: 'Decimal Hrs', width: 12, isNumeric: true, align: 'right', dataType: 'decimal', numberFormat: '0.00' },
            { key: 'notes', header: 'Notes', width: 22, dataType: 'text' },
          ],
          rows: ts.dailyRows.map((d) => {
            const isUnrecorded = d.dailyStatus === 'no_record';
            return {
              date: d.date,
              dayLabel: d.dayLabel,
              dailyStatus: isUnrecorded
                ? 'NOT RECORDED'
                : d.dailyStatus.replace('_', ' ').toUpperCase(),
              entryTime: isUnrecorded ? '—' : d.entryTime || d.startTime || '—',
              break1Time: isUnrecorded ? '—' : d.break1Time || '—',
              break2Time: isUnrecorded ? '—' : d.break2Time || '—',
              exitTime: isUnrecorded ? '—' : d.exitTime || d.endTime || '—',
              breakMinutes: isUnrecorded ? '—' : d.breakMinutes,
              netHours: isUnrecorded
                ? '—'
                : d.isComplete
                  ? formatMinutesToHHMM(d.netWorkingMinutes)
                  : 'INCOMPLETE',
              decimalHours:
                !isUnrecorded && d.isComplete && d.netWorkingMinutes !== null
                  ? Number(formatMinutesToDecimalHours(d.netWorkingMinutes))
                  : '—',
              notes: d.notes || '',
            };
          }),
          exceptions,
          totalsRow: {
            date: 'WEEKLY TOTAL',
            dayLabel: '',
            dailyStatus: '',
            entryTime: '',
            break1Time: '',
            break2Time: '',
            exitTime: '',
            breakMinutes: '',
            netHours: formatMinutesToHHMM(recomputedTotal),
            decimalHours: Number(formatMinutesToDecimalHours(recomputedTotal)),
            notes: '',
          },
          includeSignatures: true,
          notes: `Timesheet Status: ${ts.status.toUpperCase()}`,
        };
      }

      // Live weekly matrix across all/filtered machinery for the week containing operationalDate
      const { weekStartDate, weekEndDate } = getWeekDates(params.operationalDate);
      const machines = await MachineryModel.find({}, null, opt)
        .sort({ owningCompany: 1, name: 1, machineryCode: 1 })
        .lean();
      const records = await MachineryDailyRecordModel.find(
        { operationalDate: { $gte: weekStartDate, $lte: weekEndDate } },
        null,
        opt
      ).lean();

      return computeWeeklyMachineryMatrixReport({
        base: {
          ...base,
          dataRevision: computeRevisionHash(records.map((r) => r.updatedAt)),
        },
        machines: machines.map((m) => ({
          _id: String(m._id),
          machineryCode: m.machineryCode,
          name: m.name,
          owningCompany: m.owningCompany,
          category: m.category,
          driverName: m.driverName,
          defaultOperatorName: m.defaultOperatorName,
          status: m.status,
        })),
        dailyRecords: records.map((r) => ({
          _id: String(r._id),
          operationalDate: r.operationalDate,
          machineryId: String(r.machineryId),
          machineryNameSnapshot: r.machineryNameSnapshot,
          owningCompanySnapshot: r.owningCompanySnapshot,
          driverNameSnapshot: r.driverNameSnapshot,
          sessionNumber: r.sessionNumber,
          dailyStatus: r.dailyStatus,
          entryTime: r.entryTime,
          break1Time: r.break1Time,
          break2Time: r.break2Time,
          exitTime: r.exitTime,
          startTime: r.startTime,
          endTime: r.endTime,
          breakMinutes: r.breakMinutes,
          netWorkingMinutes: r.netWorkingMinutes,
          isComplete: r.isComplete,
          validationNote: r.validationNote,
          operatorName: r.operatorName,
          notes: r.notes,
        })),
        company: params.company,
        machineryId: params.machineryId,
      });
    }

    if (params.reportType === 'machinery_hours_summary') {
      const startDate = params.operationalDate;
      const endDate =
        normalizedRangeEnd || getWeekDates(params.operationalDate).weekEndDate;

      const machineFilter: Record<string, unknown> = {};
      if (params.company && params.company !== 'all') {
        machineFilter.owningCompany = params.company;
      }
      if (params.machineryId && params.machineryId !== 'all') {
        machineFilter._id = params.machineryId;
      }

      const machines = await MachineryModel.find(machineFilter, null, opt)
        .sort({ owningCompany: 1, name: 1, machineryCode: 1 })
        .lean();
      const records = await MachineryDailyRecordModel.find(
        { operationalDate: { $gte: startDate, $lte: endDate } },
        null,
        opt
      ).lean();

      const agg = new Map<
        string,
        { workingDays: number; totalMinutes: number; incompleteCount: number }
      >();
      const exceptions: ReportExceptionItem[] = [];

      for (const r of records) {
        const mId = String(r.machineryId);
        const cur = agg.get(mId) ?? {
          workingDays: 0,
          totalMinutes: 0,
          incompleteCount: 0,
        };
        if (r.dailyStatus === 'working') {
          cur.workingDays++;
          if (r.isComplete && r.netWorkingMinutes !== null) {
            cur.totalMinutes += r.netWorkingMinutes;
          } else {
            cur.incompleteCount++;
              exceptions.push({
                id: `mh-inc-${r._id}`,
                severity: 'warning',
                title: 'Incomplete working log excluded from total',
                detail: `${r.machineryNameSnapshot || 'Machine'} on ${r.operationalDate}: ${r.validationNote || 'Missing time bounds.'}`,
                actionHref: '/machinery',
              });
          }
        }
        agg.set(mId, cur);
      }

      let grandTotalMinutes = 0;
      const rows = machines.map((m, idx) => {
        const stats = agg.get(String(m._id)) ?? {
          workingDays: 0,
          totalMinutes: 0,
          incompleteCount: 0,
        };
        grandTotalMinutes += stats.totalMinutes;
        return {
          seq: idx + 1,
          machineryCode: m.machineryCode,
          owningCompany: m.owningCompany || 'ASIK',
          name: m.name,
          category: m.category || 'General',
          driverName: m.driverName || m.defaultOperatorName || '—',
          workingDays: stats.workingDays,
          totalHHMM:
            stats.workingDays > 0 ? formatMinutesToHHMM(stats.totalMinutes) : '—',
          decimalHours:
            stats.workingDays > 0
              ? Number(formatMinutesToDecimalHours(stats.totalMinutes))
              : '—',
          incompleteLogs: stats.incompleteCount,
        };
      });

      return {
        ...base,
        dateRangeEnd: endDate,
        dataRevision: computeRevisionHash(records.map((r) => r.updatedAt)),
        title: 'Machinery Working Hours Summary',
        subtitle: `${startDate} to ${endDate} (Unrecorded days are not fabricated)`,
        summaryPairs: [
          { label: 'Total Machinery', value: String(machines.length) },
          {
            label: 'Grand Total (HH:MM)',
            value: formatMinutesToHHMM(grandTotalMinutes),
          },
          {
            label: 'Grand Total (Decimal)',
            value: `${formatMinutesToDecimalHours(grandTotalMinutes)} hrs`,
          },
        ],
        columns: [
          { key: 'seq', header: 'No.', width: 6, isNumeric: true, align: 'center', dataType: 'seq', numberFormat: '#,##0' },
          { key: 'machineryCode', header: 'ID', width: 11, align: 'center', dataType: 'code' },
          { key: 'owningCompany', header: 'Company', width: 18, dataType: 'text' },
          { key: 'name', header: 'Machine Name', width: 24, dataType: 'text' },
          { key: 'category', header: 'Type', width: 15, dataType: 'text' },
          { key: 'driverName', header: 'Driver', width: 16, dataType: 'text' },
          { key: 'workingDays', header: 'Work Logs', width: 10, isNumeric: true, align: 'center', dataType: 'integer', numberFormat: '#,##0' },
          { key: 'totalHHMM', header: 'Total (HH:MM)', width: 13, align: 'center', dataType: 'duration_minutes' },
          { key: 'decimalHours', header: 'Decimal Hrs', width: 12, isNumeric: true, align: 'right', dataType: 'decimal', numberFormat: '0.00' },
          { key: 'incompleteLogs', header: 'Incomplete', width: 11, isNumeric: true, align: 'center', dataType: 'integer', numberFormat: '#,##0' },
        ],
        rows,
        exceptions,
        totalsRow:
          rows.length > 0
            ? {
                seq: '',
                machineryCode: 'TOTAL',
                owningCompany: '',
                name: `${rows.length} machine(s)`,
                category: '',
                driverName: '',
                workingDays: rows.reduce((s, r) => s + Number(r.workingDays || 0), 0),
                totalHHMM: formatMinutesToHHMM(grandTotalMinutes),
                decimalHours: Number(formatMinutesToDecimalHours(grandTotalMinutes)),
                incompleteLogs: rows.reduce(
                  (s, r) => s + Number(r.incompleteLogs || 0),
                  0
                ),
              }
            : undefined,
        includeSignatures: true,
        isEmpty: rows.length === 0,
        emptyMessage:
          rows.length === 0
            ? 'No machinery matched the selected filters.'
            : undefined,
      };
    }

    // Default: daily_operational_summary (Morning T2 Executive Summary)
    const workers = await WorkerModel.find(
      { status: 'active', mergedIntoId: { $exists: false } },
      null,
      opt
    ).lean();
    const attendance = await AttendanceModel.find(
      { operationalDate: params.operationalDate },
      null,
      opt
    )
      .populate('workerId', 'workerCode arabicName category')
      .lean();
    const groups = await DistributionGroupModel.find(
      { operationalDate: params.operationalDate },
      null,
      opt
    )
      .sort({ sortOrder: 1 })
      .lean();
    const assignments = await DistributionAssignmentModel.find(
      { operationalDate: params.operationalDate },
      null,
      opt
    ).lean();
    const machineryRecords = await MachineryDailyRecordModel.find(
      { operationalDate: params.operationalDate },
      null,
      opt
    ).lean();
    const operationalIssues = await runOperationalValidation(
      params.operationalDate
    );

    const workerMap = new Map(workers.map((w) => [String(w._id), w]));
    const presentRecords = attendance.filter(
      (a) => a.status === 'present' || a.status === 'late'
    );
    const absentRecords = attendance.filter((a) => a.status === 'absent');
    const distEval = evaluateDistributionInvariants({
      presentWorkerIds: presentRecords.map((a) =>
        String((a.workerId as unknown as { _id?: unknown })?._id || a.workerId)
      ),
      assignments: assignments.map((a) => ({
        _id: String(a._id),
        workerId: String(a.workerId),
        groupId: String(a.groupId),
      })),
      validGroupIds: new Set(groups.map((g) => String(g._id))),
    });

    const supervisionPresent = presentRecords.filter((a) => {
      const w = a.workerId as unknown as { category?: string } | null;
      return w?.category ? isSupervisionCategory(w.category) : false;
    }).length;

    const workingMachinery = machineryRecords.filter(
      (m) => m.dailyStatus === 'working'
    ).length;
    const incompleteMachinery = machineryRecords.filter(
      (m) => m.dailyStatus === 'working' && !m.isComplete
    ).length;
    const totalMachineryMinutes = machineryRecords.reduce(
      (s, m) =>
        s +
        (m.dailyStatus === 'working' && m.isComplete && m.netWorkingMinutes
          ? m.netWorkingMinutes
          : 0),
      0
    );

    const notRecordedCount = Math.max(
      0,
      workers.filter(
        (w) =>
          !attendance.some(
            (a) =>
              String((a.workerId as unknown as { _id?: unknown })?._id || a.workerId) ===
              String(w._id)
          )
      ).length
    );

    const summaryRows = [
      {
        domain: 'Workforce Attendance',
        metric: 'Total Workers Recorded Today',
        value: String(attendance.length),
      },
      {
        domain: 'Workforce Attendance',
        metric: 'Present Workers (incl. Late)',
        value: String(distEval.presentCount),
      },
      {
        domain: 'Workforce Attendance',
        metric: 'Absent Workers (Explicitly Recorded)',
        value: String(absentRecords.length),
      },
      {
        domain: 'Workforce Attendance',
        metric: 'Active Registry Not Yet Recorded',
        value: String(notRecordedCount),
      },
      {
        domain: 'Workforce Distribution',
        metric: 'Distribution Groups Active',
        value: String(groups.length),
      },
      {
        domain: 'Workforce Distribution',
        metric: 'Workers Validly Distributed',
        value: String(distEval.distributedCount),
      },
      {
        domain: 'Workforce Distribution',
        metric: 'Undistributed Present Workers',
        value: String(distEval.undistributedCount),
      },
      {
        domain: 'Workforce Distribution',
        metric: 'Supervision Present (Eng / Foreman / Safety)',
        value: String(supervisionPresent),
      },
      {
        domain: 'Machinery Operations',
        metric: 'Machinery Logged Today',
        value: String(machineryRecords.length),
      },
      {
        domain: 'Machinery Operations',
        metric: 'Machinery Working (Incomplete Logs)',
        value: `${workingMachinery} (${incompleteMachinery} incomplete)`,
      },
      {
        domain: 'Machinery Operations',
        metric: 'Total Machinery Working Hours',
        value: `${formatMinutesToHHMM(totalMachineryMinutes)} (${formatMinutesToDecimalHours(totalMachineryMinutes)}h)`,
      },
    ];

    // Group breakdown for Section D on Daily Operations
    const groupCounts = new Map<string, number>();
    for (const a of assignments) {
      if (distEval.assignmentsWithoutPresentAttendance.includes(String(a.workerId))) {
        continue;
      }
      const gid = String(a.groupId);
      groupCounts.set(gid, (groupCounts.get(gid) ?? 0) + 1);
    }

    const groupSummaryRows = groups.map((g) => ({
      responsiblePerson: g.responsiblePerson,
      groupName: g.name,
      workerCount: groupCounts.get(String(g._id)) ?? 0,
    }));

    const exceptions: ReportExceptionItem[] = operationalIssues.map((issue) => ({
      id: issue.id,
      severity:
        issue.severity === 'error'
          ? 'blocking'
          : issue.severity === 'warning'
            ? 'warning'
            : 'info',
      title: issue.title,
      detail: issue.description,
      suggestedResolution: issue.suggestedResolution,
      actionHref: issue.actionHref,
    }));

    // Also resolve names of undistributed workers concisely in notes if <= 10
    const undistributedNames = distEval.undistributedWorkerIds
      .map((id) => workerMap.get(id)?.arabicName || 'Unlinked Worker')
      .slice(0, 10);

    const isEmpty =
      attendance.length === 0 &&
      groups.length === 0 &&
      machineryRecords.length === 0;

    return {
      ...base,
      dataRevision: computeRevisionHash([
        ...attendance.map((a) => a.updatedAt),
        ...assignments.map((a) => a.updatedAt),
        ...machineryRecords.map((m) => m.updatedAt),
      ]),
      title: 'Daily Operational Summary — Morning T2',
      subtitle: `${params.operationalDate} — Attendance, Crew Distribution & Machinery Operations`,
      summaryPairs: [
        { label: 'Present Workers', value: String(distEval.presentCount) },
        { label: 'Distributed', value: String(distEval.distributedCount) },
        { label: 'Undistributed', value: String(distEval.undistributedCount) },
        {
          label: 'Machinery Hours',
          value: formatMinutesToHHMM(totalMachineryMinutes),
        },
      ],
      columns: [
        { key: 'domain', header: 'Operational Domain', width: 26, dataType: 'text' },
        { key: 'metric', header: 'Indicator', width: 44, dataType: 'text' },
        { key: 'value', header: 'Value', width: 26, align: 'center', dataType: 'status' },
      ],
      rows: summaryRows,
      groupSummary:
        groupSummaryRows.length > 0
          ? {
              title: 'Responsible Engineer / Group Summary',
              columns: [
                { key: 'responsiblePerson', header: 'Responsible Person', width: 28, dataType: 'text' },
                { key: 'groupName', header: 'Group Name', width: 28, dataType: 'text' },
                { key: 'workerCount', header: 'Assigned Workers', width: 16, isNumeric: true, align: 'right', dataType: 'integer', numberFormat: '#,##0' },
              ],
              rows: groupSummaryRows,
              totalsRow: {
                responsiblePerson: 'DISTRIBUTED TOTAL',
                groupName: `${groups.length} group(s)`,
                workerCount: distEval.distributedCount,
              },
              sumColumnKeys: ['workerCount'],
            }
          : undefined,
      exceptions,
      includeSignatures: true,
      notes:
        undistributedNames.length > 0
          ? `Undistributed present workers (${distEval.undistributedCount}): ${undistributedNames.join('، ')}${distEval.undistributedCount > 10 ? ' ...' : ''}`
          : undefined,
      isEmpty,
      emptyMessage: isEmpty
        ? `No operational records saved for ${params.operationalDate}.`
        : undefined,
    };
  });
}
