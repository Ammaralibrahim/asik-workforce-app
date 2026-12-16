import { differenceInCalendarDays, parseISO } from 'date-fns';
import { withDatabaseRetry } from '@/lib/db/mongoose';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import {
  DistributionAssignmentModel,
  DistributionGroupModel,
} from '@/lib/db/models/Distribution';
import { MachineryDailyRecordModel } from '@/lib/db/models/Machinery';
import { MachineryTimesheetModel } from '@/lib/db/models/MachineryTimesheet';
import { WorkerModel } from '@/lib/db/models/Worker';
import { isValidDateString, shiftDateString } from '@/lib/timezone';
import type { ResolvedAuthContext } from '@/lib/rbac/engine';
import type {
  CalendarAgendaDayDTO,
  CalendarCategoryFilter,
  CalendarDayDetailsDTO,
  CalendarDaySummaryDTO,
} from '@/types/domain';

export function getCalendarPermissions(auth: ResolvedAuthContext) {
  return {
    attendance: auth.permissionSet.has('workforce.attendance.view'),
    distribution: auth.permissionSet.has('workforce.distribution.view'),
    machinery: auth.permissionSet.has('machinery.daily.view'),
    timesheets:
      auth.permissionSet.has('machinery.timesheets.view') ||
      auth.permissionSet.has('machinery.timesheets.review'),
  };
}

export function enumerateDateRange(startDate: string, endDate: string): string[] {
  const days: string[] = [];
  let cursor = startDate;
  let guard = 0;
  while (cursor <= endDate && guard < 95) {
    days.push(cursor);
    cursor = shiftDateString(cursor, 1);
    guard += 1;
  }
  return days;
}

export function validateCalendarDateRange(
  startDate: string,
  endDate: string,
  maxDays = 62
): string | null {
  if (!isValidDateString(startDate) || !isValidDateString(endDate)) {
    return 'Invalid calendar date range (expected YYYY-MM-DD).';
  }
  if (endDate < startDate) {
    return 'End date cannot be earlier than start date.';
  }
  const diff = differenceInCalendarDays(
    parseISO(`${endDate}T12:00:00Z`),
    parseISO(`${startDate}T12:00:00Z`)
  );
  if (diff > maxDays) {
    return `Requested calendar window exceeds ${maxDays} days.`;
  }
  return null;
}

function doesDayMatchFilters(
  summary: Omit<CalendarDaySummaryDTO, 'matchesFilters'>,
  categories: CalendarCategoryFilter[],
  incompleteOnly: boolean,
  reviewOnly: boolean
): boolean {
  if (incompleteOnly && summary.incompleteTotal === 0) {
    return false;
  }
  if (reviewOnly && !summary.requiresReview) {
    return false;
  }
  if (categories.length === 0) {
    return true;
  }
  return categories.some((cat) => {
    switch (cat) {
      case 'attendance':
        return summary.attendance !== null;
      case 'distribution':
        return summary.distribution !== null;
      case 'machinery':
        return summary.machinery !== null;
      case 'incomplete':
        return summary.incompleteTotal > 0;
      case 'review':
        return summary.requiresReview;
      default:
        return true;
    }
  });
}

export async function getCalendarRangeSummary(
  auth: ResolvedAuthContext,
  params: {
    startDate: string;
    endDate: string;
    categories?: CalendarCategoryFilter[];
    incompleteOnly?: boolean;
    reviewOnly?: boolean;
  }
): Promise<{
  startDate: string;
  endDate: string;
  permissions: ReturnType<typeof getCalendarPermissions>;
  days: CalendarDaySummaryDTO[];
}> {
  const perms = getCalendarPermissions(auth);
  const {
    startDate,
    endDate,
    categories = [],
    incompleteOnly = false,
    reviewOnly = false,
  } = params;

  const dateFilter = { $gte: startDate, $lte: endDate };

  const [
    attendanceAgg,
    presentWorkerDocs,
    distGroupAgg,
    distAssignDocs,
    machineryAgg,
    timesheetsInRange,
  ] = await withDatabaseRetry(() =>
    Promise.all([
      perms.attendance
        ? AttendanceModel.aggregate<{
            _id: string;
            totalRecorded: number;
            present: number;
            late: number;
            absent: number;
          }>([
            { $match: { operationalDate: dateFilter } },
            {
              $group: {
                _id: '$operationalDate',
                totalRecorded: { $sum: 1 },
                present: {
                  $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] },
                },
                late: {
                  $sum: { $cond: [{ $eq: ['$status', 'late'] }, 1, 0] },
                },
                absent: {
                  $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] },
                },
              },
            },
          ])
        : Promise.resolve([]),
      perms.distribution
        ? AttendanceModel.find({
            operationalDate: dateFilter,
            status: { $in: ['present', 'late'] },
          })
            .select('operationalDate workerId')
            .lean()
        : Promise.resolve([]),
      perms.distribution
        ? DistributionGroupModel.aggregate<{ _id: string; groupCount: number }>([
            { $match: { operationalDate: dateFilter } },
            { $group: { _id: '$operationalDate', groupCount: { $sum: 1 } } },
          ])
        : Promise.resolve([]),
      perms.distribution
        ? DistributionAssignmentModel.find({ operationalDate: dateFilter })
            .select('operationalDate workerId')
            .lean()
        : Promise.resolve([]),
      perms.machinery
        ? MachineryDailyRecordModel.aggregate<{
            _id: string;
            totalLogged: number;
            workingCount: number;
            incompleteCount: number;
            nonWorkingCount: number;
            totalWorkingMinutes: number;
          }>([
            { $match: { operationalDate: dateFilter } },
            {
              $group: {
                _id: '$operationalDate',
                totalLogged: { $sum: 1 },
                workingCount: {
                  $sum: { $cond: [{ $eq: ['$dailyStatus', 'working'] }, 1, 0] },
                },
                incompleteCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$dailyStatus', 'working'] },
                          { $eq: ['$isComplete', false] },
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
                nonWorkingCount: {
                  $sum: { $cond: [{ $ne: ['$dailyStatus', 'working'] }, 1, 0] },
                },
                totalWorkingMinutes: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$dailyStatus', 'working'] },
                          { $eq: ['$isComplete', true] },
                          { $gt: ['$netWorkingMinutes', 0] },
                        ],
                      },
                      '$netWorkingMinutes',
                      0,
                    ],
                  },
                },
              },
            },
          ])
        : Promise.resolve([]),
      perms.timesheets
        ? MachineryTimesheetModel.find({
            weekStartDate: { $lte: endDate },
            weekEndDate: { $gte: startDate },
          })
            .select('weekStartDate weekEndDate status incompleteDaysCount')
            .lean()
        : Promise.resolve([]),
    ])
  );

  const attByDate = new Map(attendanceAgg.map((a) => [a._id, a]));
  const groupCountByDate = new Map(distGroupAgg.map((g) => [g._id, g.groupCount]));
  const machByDate = new Map(machineryAgg.map((m) => [m._id, m]));

  const presentByDate = new Map<string, Set<string>>();
  for (const doc of presentWorkerDocs) {
    const set = presentByDate.get(doc.operationalDate) ?? new Set<string>();
    set.add(String(doc.workerId));
    presentByDate.set(doc.operationalDate, set);
  }

  const assignedByDate = new Map<string, Set<string>>();
  for (const doc of distAssignDocs) {
    const set = assignedByDate.get(doc.operationalDate) ?? new Set<string>();
    set.add(String(doc.workerId));
    assignedByDate.set(doc.operationalDate, set);
  }

  const reviewByDate = new Map<
    string,
    {
      timesheetCount: number;
      generatedCount: number;
      reviewedCount: number;
      approvedCount: number;
      needsReviewCount: number;
    }
  >();

  for (const ts of timesheetsInRange) {
    const clampedStart = ts.weekStartDate > startDate ? ts.weekStartDate : startDate;
    const clampedEnd = ts.weekEndDate < endDate ? ts.weekEndDate : endDate;
    for (const d of enumerateDateRange(clampedStart, clampedEnd)) {
      const bucket = reviewByDate.get(d) ?? {
        timesheetCount: 0,
        generatedCount: 0,
        reviewedCount: 0,
        approvedCount: 0,
        needsReviewCount: 0,
      };
      bucket.timesheetCount += 1;
      if (ts.status === 'generated') {
        bucket.generatedCount += 1;
        bucket.needsReviewCount += 1;
      } else if (ts.status === 'reviewed') {
        bucket.reviewedCount += 1;
      } else if (ts.status === 'approved') {
        bucket.approvedCount += 1;
      }
      reviewByDate.set(d, bucket);
    }
  }

  const dates = enumerateDateRange(startDate, endDate);
  const days: CalendarDaySummaryDTO[] = dates.map((date) => {
    const att = attByDate.get(date);
    const mach = machByDate.get(date);
    const groupCount = groupCountByDate.get(date) ?? 0;
    const assignedSet = assignedByDate.get(date);
    const presentSet = presentByDate.get(date);
    const rev = reviewByDate.get(date) ?? null;

    let undistributedCount: number | null = null;
    if (perms.distribution && presentSet && presentSet.size > 0) {
      let remaining = 0;
      for (const wid of presentSet) {
        if (!assignedSet?.has(wid)) remaining += 1;
      }
      undistributedCount = remaining;
    } else if (perms.distribution && att && att.present + att.late === 0) {
      undistributedCount = 0;
    }

    const hasDist = perms.distribution && (groupCount > 0 || (assignedSet?.size ?? 0) > 0);
    const attendanceSlice = att
      ? {
          totalRecorded: att.totalRecorded,
          present: att.present,
          late: att.late,
          absent: att.absent,
        }
      : null;
    const distributionSlice = hasDist || (undistributedCount !== null && undistributedCount > 0)
      ? {
          groupCount,
          assignedCount: assignedSet?.size ?? 0,
          undistributedCount,
        }
      : null;
    const machinerySlice = mach
      ? {
          totalLogged: mach.totalLogged,
          workingCount: mach.workingCount,
          incompleteCount: mach.incompleteCount,
          nonWorkingCount: mach.nonWorkingCount,
          totalWorkingMinutes: mach.totalWorkingMinutes,
        }
      : null;

    const incompleteTotal =
      (machinerySlice?.incompleteCount ?? 0) +
      (undistributedCount !== null && undistributedCount > 0 ? undistributedCount : 0);

    const requiresReview =
      Boolean(rev && rev.needsReviewCount > 0) ||
      Boolean(undistributedCount !== null && undistributedCount > 0) ||
      Boolean(machinerySlice && machinerySlice.incompleteCount > 0);

    const hasAnyActivityRecord = Boolean(
      attendanceSlice || distributionSlice || machinerySlice || rev
    );

    const partial: Omit<CalendarDaySummaryDTO, 'matchesFilters'> = {
      date,
      hasAnyActivityRecord,
      attendance: attendanceSlice,
      distribution: distributionSlice,
      machinery: machinerySlice,
      review: rev,
      incompleteTotal,
      requiresReview,
    };

    return {
      ...partial,
      matchesFilters: doesDayMatchFilters(
        partial,
        categories,
        incompleteOnly,
        reviewOnly
      ),
    };
  });

  return { startDate, endDate, permissions: perms, days };
}

export async function getCalendarDayDetails(
  auth: ResolvedAuthContext,
  date: string
): Promise<CalendarDayDetailsDTO> {
  const perms = getCalendarPermissions(auth);

  const [
    rangeData,
    attDocs,
    groupDocs,
    assignDocs,
    machDocs,
    timesheetDocs,
  ] = await withDatabaseRetry(() =>
    Promise.all([
      getCalendarRangeSummary(auth, { startDate: date, endDate: date }),
      perms.attendance || perms.distribution
        ? AttendanceModel.find({ operationalDate: date })
            .select('_id workerId workerNameSnapshot status arrivalTime source')
            .sort({ status: 1, workerNameSnapshot: 1 })
            .lean()
        : Promise.resolve([]),
      perms.distribution
        ? DistributionGroupModel.find({ operationalDate: date })
            .select('_id name responsiblePerson sortOrder')
            .sort({ sortOrder: 1 })
            .lean()
        : Promise.resolve([]),
      perms.distribution
        ? DistributionAssignmentModel.find({ operationalDate: date })
            .select('_id workerId groupId')
            .lean()
        : Promise.resolve([]),
      perms.machinery
        ? MachineryDailyRecordModel.find({ operationalDate: date })
            .select(
              '_id machineryId machineryNameSnapshot owningCompanySnapshot dailyStatus isComplete netWorkingMinutes entryTime exitTime validationNote'
            )
            .populate('machineryId', '_id machineryCode name owningCompany')
            .sort({ owningCompanySnapshot: 1, createdAt: 1 })
            .lean()
        : Promise.resolve([]),
      perms.timesheets
        ? MachineryTimesheetModel.find({
            weekStartDate: { $lte: date },
            weekEndDate: { $gte: date },
          })
            .select(
              '_id timesheetCode machineryId machineryName status weekStartDate weekEndDate incompleteDaysCount'
            )
            .sort({ generatedAt: -1 })
            .lean()
        : Promise.resolve([]),
    ])
  );

  // Batch look up worker codes & Arabic names for attendance rows
  const workerIds = Array.from(new Set(attDocs.map((a) => String(a.workerId))));
  const workerDocs =
    workerIds.length > 0
      ? await withDatabaseRetry(() =>
          WorkerModel.find({ _id: { $in: workerIds } })
            .select('_id workerCode arabicName status')
            .lean()
        )
      : [];
  const workerMap = new Map(workerDocs.map((w) => [String(w._id), w]));

  const attendanceRecords = perms.attendance
    ? attDocs.map((a) => {
        const w = workerMap.get(String(a.workerId));
        const name = w?.arabicName || a.workerNameSnapshot || 'Unknown worker';
        return {
          _id: String(a._id),
          workerId: String(a.workerId),
          workerCode: w?.workerCode || '—',
          arabicName: name,
          status: a.status,
          arrivalTime: a.arrivalTime,
          source: a.source,
          href: `/attendance?date=${encodeURIComponent(date)}&search=${encodeURIComponent(name)}`,
        };
      })
    : [];

  const groupAssignCounts = new Map<string, number>();
  const assignedWorkerSet = new Set<string>();
  for (const a of assignDocs) {
    const gid = String(a.groupId);
    groupAssignCounts.set(gid, (groupAssignCounts.get(gid) ?? 0) + 1);
    assignedWorkerSet.add(String(a.workerId));
  }

  const distributionGroups = perms.distribution
    ? groupDocs.map((g) => ({
        _id: String(g._id),
        name: g.name,
        responsiblePerson: g.responsiblePerson,
        assignedCount: groupAssignCounts.get(String(g._id)) ?? 0,
        href: `/distribution?date=${encodeURIComponent(date)}&search=${encodeURIComponent(g.name)}`,
      }))
    : [];

  const undistributedWorkers = perms.distribution
    ? attDocs
        .filter(
          (a) =>
            (a.status === 'present' || a.status === 'late') &&
            !assignedWorkerSet.has(String(a.workerId))
        )
        .map((a) => {
          const w = workerMap.get(String(a.workerId));
          const name = w?.arabicName || a.workerNameSnapshot || 'Unknown worker';
          return {
            workerId: String(a.workerId),
            workerCode: w?.workerCode || '—',
            arabicName: name,
            href: `/distribution?date=${encodeURIComponent(date)}&search=${encodeURIComponent(name)}`,
          };
        })
    : [];

  const machineryRecords = perms.machinery
    ? machDocs.map((r) => {
        const pop = r.machineryId as unknown as {
          _id?: unknown;
          machineryCode?: string;
          name?: string;
          owningCompany?: string;
        } | null;
        const mId = pop?._id ? String(pop._id) : String(r.machineryId);
        const mName = r.machineryNameSnapshot || pop?.name || 'Machinery';
        const mCode = pop?.machineryCode || '';
        return {
          _id: String(r._id),
          machineryId: mId,
          machineryCode: mCode,
          machineryName: mName,
          owningCompany: r.owningCompanySnapshot || pop?.owningCompany || 'ASIK',
          dailyStatus: r.dailyStatus,
          isComplete: r.isComplete,
          netWorkingMinutes: r.netWorkingMinutes,
          entryTime: r.entryTime,
          exitTime: r.exitTime,
          validationNote: r.validationNote,
          href: `/machinery?tab=daily&date=${encodeURIComponent(date)}&search=${encodeURIComponent(mName)}`,
          historyHref: `/machinery/${encodeURIComponent(mId)}/history?date=${encodeURIComponent(date)}`,
        };
      })
    : [];

  const exceptions: CalendarDayDetailsDTO['exceptions'] = [];
  if (perms.distribution && undistributedWorkers.length > 0) {
    exceptions.push({
      id: `undist-${date}`,
      module: 'distribution',
      severity: 'warning',
      title: `${undistributedWorkers.length} present worker(s) without distribution`,
      description: 'Present or late workers on this date are not yet assigned to a supervisor group.',
      href: `/distribution?date=${encodeURIComponent(date)}`,
    });
  }
  for (const m of machineryRecords) {
    if (m.dailyStatus === 'working' && !m.isComplete) {
      exceptions.push({
        id: `mach-inc-${m._id}`,
        module: 'machinery',
        severity: 'error',
        title: `Incomplete working hours: ${m.machineryName}`,
        description: m.validationNote || 'Missing entry, exit, or break time bounds.',
        href: m.href,
      });
    }
  }

  const timesheets = perms.timesheets
    ? timesheetDocs.map((t) => ({
        _id: String(t._id),
        timesheetCode: t.timesheetCode,
        machineryId: String(t.machineryId),
        machineryName: t.machineryName,
        status: t.status,
        weekStartDate: t.weekStartDate,
        weekEndDate: t.weekEndDate,
        incompleteDaysCount: t.incompleteDaysCount,
        href: `/machinery?tab=weekly&date=${encodeURIComponent(t.weekStartDate)}`,
      }))
    : [];

  return {
    date,
    permissions: perms,
    summary: rangeData.days[0],
    attendanceRecords,
    distributionGroups,
    undistributedWorkers,
    machineryRecords,
    exceptions,
    timesheets,
  };
}

export async function getCalendarAgenda(
  auth: ResolvedAuthContext,
  params: {
    startDate: string;
    endDate: string;
    cursor?: string | null;
    limit?: number;
    categories?: CalendarCategoryFilter[];
    incompleteOnly?: boolean;
    reviewOnly?: boolean;
  }
): Promise<{
  items: CalendarAgendaDayDTO[];
  nextCursor: string | null;
  totalMatchingDays: number;
}> {
  const effectiveEnd =
    params.cursor && isValidDateString(params.cursor) && params.cursor < params.endDate
      ? params.cursor
      : params.endDate;

  const summary = await getCalendarRangeSummary(auth, {
    startDate: params.startDate,
    endDate: effectiveEnd,
    categories: params.categories,
    incompleteOnly: params.incompleteOnly,
    reviewOnly: params.reviewOnly,
  });

  // Reverse chronological so latest dates appear first, bounded to days matching active filters & having records (or showing filtered dates)
  const matchingActiveDays = summary.days
    .filter((d) => d.hasAnyActivityRecord && d.matchesFilters)
    .sort((a, b) => (a.date < b.date ? 1 : -1));

  const limit = Math.min(25, Math.max(1, params.limit ?? 12));
  const slice = matchingActiveDays.slice(0, limit);
  const nextItem = matchingActiveDays[limit];
  const nextCursor = nextItem ? nextItem.date : null;

  const items: CalendarAgendaDayDTO[] = slice.map((d) => {
    const highlights: CalendarAgendaDayDTO['highlights'] = [];
    if (d.attendance) {
      highlights.push({
        id: `att-${d.date}`,
        category: 'attendance',
        title: `${d.attendance.present + d.attendance.late} Present / ${d.attendance.absent} Absent (${d.attendance.totalRecorded} recorded)`,
        description: `Daily workforce attendance sheet for ${d.date}.`,
        href: `/attendance?date=${encodeURIComponent(d.date)}`,
      });
    }
    if (d.distribution) {
      highlights.push({
        id: `dist-${d.date}`,
        category: 'distribution',
        title: `${d.distribution.assignedCount} assigned across ${d.distribution.groupCount} group(s)`,
        description:
          d.distribution.undistributedCount && d.distribution.undistributedCount > 0
            ? `${d.distribution.undistributedCount} present worker(s) awaiting assignment.`
            : 'All recorded present workers assigned.',
        href: `/distribution?date=${encodeURIComponent(d.date)}`,
      });
    }
    if (d.machinery) {
      const hrs = Math.floor(d.machinery.totalWorkingMinutes / 60);
      const mins = d.machinery.totalWorkingMinutes % 60;
      highlights.push({
        id: `mach-${d.date}`,
        category: d.machinery.incompleteCount > 0 ? 'incomplete' : 'machinery',
        title: `${d.machinery.workingCount} working unit(s) · ${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')} hrs`,
        description:
          d.machinery.incompleteCount > 0
            ? `${d.machinery.incompleteCount} incomplete working-time record(s) require completion.`
            : `${d.machinery.totalLogged} total equipment record(s) logged.`,
        href: `/machinery?tab=daily&date=${encodeURIComponent(d.date)}`,
      });
    }
    if (d.review && d.review.timesheetCount > 0) {
      highlights.push({
        id: `rev-${d.date}`,
        category: 'review',
        title: `${d.review.timesheetCount} weekly timesheet(s) covering date`,
        description: `${d.review.approvedCount} approved · ${d.review.reviewedCount} reviewed · ${d.review.generatedCount} awaiting review`,
        href: `/machinery?tab=weekly&date=${encodeURIComponent(d.date)}`,
      });
    }

    return { date: d.date, summary: d, highlights };
  });

  return {
    items,
    nextCursor,
    totalMatchingDays: matchingActiveDays.length,
  };
}
