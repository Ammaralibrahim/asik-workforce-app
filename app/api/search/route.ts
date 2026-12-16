import { NextRequest } from 'next/server';
import { connectToDatabase, withDatabaseRetry } from '@/lib/db/mongoose';
import { resolveAuthContext } from '@/lib/rbac/engine';
import { WorkerModel } from '@/lib/db/models/Worker';
import { MachineryDailyRecordModel, MachineryModel } from '@/lib/db/models/Machinery';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import {
  DistributionAssignmentModel,
  DistributionGroupModel,
} from '@/lib/db/models/Distribution';
import { MachineryTimesheetModel } from '@/lib/db/models/MachineryTimesheet';
import {
  buildArabicSearchRegex,
  normalizeArabicStrict,
  scoreArabicSearchCandidate,
} from '@/lib/arabic';
import {
  apiError,
  apiSuccess,
  handleRouteError,
  withTimedRoute,
} from '@/lib/api-helpers';
import type {
  GlobalSearchCategory,
  GlobalSearchResponseDTO,
  GlobalSearchResultItemDTO,
} from '@/types/domain';

export const dynamic = 'force-dynamic';

const ALL_SEARCH_CATEGORIES: GlobalSearchCategory[] = [
  'workers',
  'machinery',
  'attendance',
  'distribution',
  'machinery_records',
];

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/search', async () => {
    try {
      const resolved = await resolveAuthContext(req);
      if ('errorResponse' in resolved) return resolved.errorResponse;
      const { auth } = resolved;

      const permSet = auth.permissionSet;
      const canWorkers = permSet.has('workforce.workers.view');
      const canMachinery = permSet.has('machinery.fleet.view');
      const canAttendance = permSet.has('workforce.attendance.view');
      const canDistribution = permSet.has('workforce.distribution.view');
      const canMachineryDaily = permSet.has('machinery.daily.view');
      const canTimesheets = permSet.has('machinery.timesheets.view');
      const canMachineryHistory = permSet.has('machinery.history.view');

      const allowedCategories: GlobalSearchCategory[] = [];
      if (canWorkers) allowedCategories.push('workers');
      if (canMachinery) allowedCategories.push('machinery');
      if (canAttendance) allowedCategories.push('attendance');
      if (canDistribution) allowedCategories.push('distribution');
      if (canMachineryDaily || canTimesheets) {
        allowedCategories.push('machinery_records');
      }

      if (allowedCategories.length === 0) {
        return apiError(
          'Access denied. You do not have view permission for any searchable module.',
          403,
          'FORBIDDEN'
        );
      }

      const { searchParams } = new URL(req.url);
      const rawQuery = (searchParams.get('q') ?? '').trim().slice(0, 80);
      const categoryParam = (searchParams.get('category') ?? 'all').trim();
      const limit = Math.min(12, Math.max(1, Number(searchParams.get('limit') || '6')));

      if (
        categoryParam !== 'all' &&
        !ALL_SEARCH_CATEGORIES.includes(categoryParam as GlobalSearchCategory)
      ) {
        return apiError('Invalid search category.', 400, 'INVALID_SEARCH_CATEGORY');
      }

      const emptyGroups: Record<GlobalSearchCategory, GlobalSearchResultItemDTO[]> = {
        workers: [],
        machinery: [],
        attendance: [],
        distribution: [],
        machinery_records: [],
      };

      const normalizedQuery = normalizeArabicStrict(rawQuery);
      if (rawQuery.length < 1) {
        const emptyPayload: GlobalSearchResponseDTO = {
          query: rawQuery,
          normalizedQuery,
          allowedCategories,
          totalCount: 0,
          groups: emptyGroups,
        };
        return apiSuccess(emptyPayload);
      }

      const targetCategories =
        categoryParam === 'all'
          ? allowedCategories
          : allowedCategories.includes(categoryParam as GlobalSearchCategory)
            ? [categoryParam as GlobalSearchCategory]
            : [];

      if (targetCategories.length === 0) {
        return apiError(
          `Access denied. Missing permission to search "${categoryParam}".`,
          403,
          'FORBIDDEN'
        );
      }

      const searchRegex = buildArabicSearchRegex(rawQuery);
      if (!searchRegex) {
        return apiSuccess({
          query: rawQuery,
          normalizedQuery,
          allowedCategories,
          totalCount: 0,
          groups: emptyGroups,
        } satisfies GlobalSearchResponseDTO);
      }

      await connectToDatabase();

      // Lookup matching worker IDs when searching workers, attendance, or distribution
      const needWorkerIds =
        targetCategories.includes('workers') ||
        targetCategories.includes('attendance') ||
        targetCategories.includes('distribution');

      const normOrConditions: Record<string, unknown>[] = [
        { arabicName: searchRegex },
        { englishName: searchRegex },
        { workerCode: searchRegex },
        { category: searchRegex },
        { aliases: { $elemMatch: { $regex: searchRegex } } },
      ];
      if (normalizedQuery) {
        normOrConditions.push({
          normalizedArabicName: {
            $regex: normalizedQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
            $options: 'i',
          },
        });
      }

      const matchedWorkers = needWorkerIds
        ? await withDatabaseRetry(() =>
            WorkerModel.find({
              mergedIntoId: { $exists: false },
              $or: normOrConditions,
            })
              .select('_id workerCode arabicName englishName category status aliases')
              .limit(limit * 2)
              .lean()
          )
        : [];

      const matchedWorkerIds = matchedWorkers.map((w) => w._id);
      const workerLookup = new Map(matchedWorkers.map((w) => [String(w._id), w]));

      const isDateLike = /^\d{4}-\d{2}/.test(rawQuery);

      const [
        machineryDocs,
        attendanceDocs,
        distGroupDocs,
        distAssignDocs,
        machineryDailyDocs,
        timesheetDocs,
      ] = await withDatabaseRetry(() =>
        Promise.all([
          targetCategories.includes('machinery')
            ? MachineryModel.find({
                $or: [
                  { machineryCode: searchRegex },
                  { name: searchRegex },
                  { owningCompany: searchRegex },
                  { driverName: searchRegex },
                  { defaultOperatorName: searchRegex },
                  { plateNumber: searchRegex },
                  { category: searchRegex },
                  { responsibleEngineer: searchRegex },
                ],
              })
                .select(
                  '_id machineryCode name owningCompany driverName category plateNumber status'
                )
                .limit(limit * 2)
                .lean()
            : Promise.resolve([]),

          targetCategories.includes('attendance')
            ? AttendanceModel.find({
                $or: [
                  ...(matchedWorkerIds.length > 0
                    ? [{ workerId: { $in: matchedWorkerIds } }]
                    : []),
                  { workerNameSnapshot: searchRegex },
                  { notes: searchRegex },
                  ...(isDateLike ? [{ operationalDate: searchRegex }] : []),
                ],
              })
                .select(
                  '_id operationalDate workerId workerNameSnapshot status arrivalTime source'
                )
                .sort({ operationalDate: -1 })
                .limit(limit * 2)
                .lean()
            : Promise.resolve([]),

          targetCategories.includes('distribution')
            ? DistributionGroupModel.find({
                $or: [
                  { name: searchRegex },
                  { responsiblePerson: searchRegex },
                  { notes: searchRegex },
                  ...(isDateLike ? [{ operationalDate: searchRegex }] : []),
                ],
              })
                .select('_id operationalDate name responsiblePerson')
                .sort({ operationalDate: -1 })
                .limit(limit)
                .lean()
            : Promise.resolve([]),

          targetCategories.includes('distribution')
            ? DistributionAssignmentModel.find({
                $or: [
                  ...(matchedWorkerIds.length > 0
                    ? [{ workerId: { $in: matchedWorkerIds } }]
                    : []),
                  { workerNameSnapshot: searchRegex },
                  { notes: searchRegex },
                ],
              })
                .select('_id operationalDate workerId workerNameSnapshot groupId')
                .populate('groupId', 'name responsiblePerson')
                .sort({ operationalDate: -1 })
                .limit(limit)
                .lean()
            : Promise.resolve([]),

          targetCategories.includes('machinery_records') && canMachineryDaily
            ? MachineryDailyRecordModel.find({
                $or: [
                  { machineryNameSnapshot: searchRegex },
                  { owningCompanySnapshot: searchRegex },
                  { driverNameSnapshot: searchRegex },
                  { operatorName: searchRegex },
                  { workLocation: searchRegex },
                  { responsiblePerson: searchRegex },
                  { notes: searchRegex },
                  ...(isDateLike ? [{ operationalDate: searchRegex }] : []),
                ],
              })
                .select(
                  '_id operationalDate machineryId machineryNameSnapshot owningCompanySnapshot driverNameSnapshot dailyStatus isComplete netWorkingMinutes entryTime exitTime'
                )
                .sort({ operationalDate: -1 })
                .limit(limit * 2)
                .lean()
            : Promise.resolve([]),

          targetCategories.includes('machinery_records') && canTimesheets
            ? MachineryTimesheetModel.find({
                $or: [
                  { timesheetCode: searchRegex },
                  { machineryCode: searchRegex },
                  { machineryName: searchRegex },
                  { owningCompany: searchRegex },
                  { responsibleEngineer: searchRegex },
                  ...(isDateLike
                    ? [{ weekStartDate: searchRegex }, { weekEndDate: searchRegex }]
                    : []),
                ],
              })
                .select(
                  '_id timesheetCode machineryId machineryCode machineryName owningCompany weekStartDate weekEndDate status'
                )
                .sort({ generatedAt: -1 })
                .limit(limit)
                .lean()
            : Promise.resolve([]),
        ])
      );

      // Hydrate any attendance worker names that weren't in the top worker match query
      if (attendanceDocs.length > 0) {
        const missingWids = attendanceDocs
          .map((a) => String(a.workerId))
          .filter((id) => !workerLookup.has(id));
        if (missingWids.length > 0) {
          const extraWorkers = await withDatabaseRetry(() =>
            WorkerModel.find({ _id: { $in: missingWids } })
              .select('_id workerCode arabicName englishName category status aliases')
              .lean()
          );
          for (const w of extraWorkers) {
            workerLookup.set(String(w._id), w);
          }
        }
      }

      if (targetCategories.includes('workers')) {
        emptyGroups.workers = matchedWorkers
          .map((w) => {
            const score = scoreArabicSearchCandidate(rawQuery, [
              w.arabicName,
              w.englishName,
              w.workerCode,
              ...(w.aliases ?? []),
              w.category,
            ]);
            return {
              id: String(w._id),
              category: 'workers' as const,
              title: w.arabicName,
              subtitle: `${w.category}${w.englishName ? ` · ${w.englishName}` : ''}`,
              identifier: w.workerCode,
              statusLabel: w.status === 'active' ? 'Active' : 'Inactive',
              href: `/workers?search=${encodeURIComponent(w.workerCode)}`,
              score,
            };
          })
          .sort((a, b) => b.score - a.score)
          .slice(0, limit);
      }

      if (targetCategories.includes('machinery')) {
        emptyGroups.machinery = machineryDocs
          .map((m) => {
            const score = scoreArabicSearchCandidate(rawQuery, [
              m.name,
              m.machineryCode,
              m.owningCompany,
              m.driverName,
              m.plateNumber,
              m.category,
            ]);
            return {
              id: String(m._id),
              category: 'machinery' as const,
              title: m.name,
              subtitle: `${m.owningCompany}${m.driverName ? ` · Driver: ${m.driverName}` : ''}${m.plateNumber ? ` · ${m.plateNumber}` : ''}`,
              identifier: m.machineryCode,
              statusLabel: m.status,
              href: canMachineryHistory
                ? `/machinery/${encodeURIComponent(String(m._id))}/history`
                : `/machinery?tab=registry&search=${encodeURIComponent(m.machineryCode)}`,
              score,
            };
          })
          .sort((a, b) => b.score - a.score)
          .slice(0, limit);
      }

      if (targetCategories.includes('attendance')) {
        emptyGroups.attendance = attendanceDocs
          .map((a) => {
            const w = workerLookup.get(String(a.workerId));
            const displayName = w?.arabicName || a.workerNameSnapshot || 'Worker';
            const score = scoreArabicSearchCandidate(rawQuery, [
              displayName,
              w?.workerCode,
              a.operationalDate,
            ]);
            return {
              id: String(a._id),
              category: 'attendance' as const,
              title: displayName,
              subtitle: `${a.status.toUpperCase()}${a.arrivalTime ? ` · ${a.arrivalTime}` : ''} · Source: ${a.source}`,
              identifier: w?.workerCode,
              operationalDate: a.operationalDate,
              statusLabel: a.status,
              href: `/attendance?date=${encodeURIComponent(a.operationalDate)}&search=${encodeURIComponent(w?.workerCode || displayName)}`,
              score,
            };
          })
          .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            return (b.operationalDate || '').localeCompare(a.operationalDate || '');
          })
          .slice(0, limit);
      }

      if (targetCategories.includes('distribution')) {
        const groupItems: GlobalSearchResultItemDTO[] = distGroupDocs.map((g) => ({
          id: `grp-${String(g._id)}`,
          category: 'distribution',
          title: g.name,
          subtitle: `Supervisor: ${g.responsiblePerson}`,
          operationalDate: g.operationalDate,
          statusLabel: 'Group',
          href: `/distribution?date=${encodeURIComponent(g.operationalDate)}&search=${encodeURIComponent(g.name)}`,
          score: scoreArabicSearchCandidate(rawQuery, [
            g.name,
            g.responsiblePerson,
            g.operationalDate,
          ]),
        }));

        const assignItems: GlobalSearchResultItemDTO[] = distAssignDocs.map((a) => {
          const w = workerLookup.get(String(a.workerId));
          const popGroup = a.groupId as unknown as {
            name?: string;
            responsiblePerson?: string;
          } | null;
          const workerName = w?.arabicName || a.workerNameSnapshot || 'Assigned worker';
          return {
            id: `assign-${String(a._id)}`,
            category: 'distribution',
            title: workerName,
            subtitle: `Assigned to ${popGroup?.name || 'Group'}${popGroup?.responsiblePerson ? ` (${popGroup.responsiblePerson})` : ''}`,
            identifier: w?.workerCode,
            operationalDate: a.operationalDate,
            statusLabel: 'Assigned',
            href: `/distribution?date=${encodeURIComponent(a.operationalDate)}&search=${encodeURIComponent(w?.workerCode || workerName)}`,
            score: scoreArabicSearchCandidate(rawQuery, [
              workerName,
              w?.workerCode,
              popGroup?.name,
            ]),
          };
        });

        emptyGroups.distribution = [...groupItems, ...assignItems]
          .sort((a, b) => b.score - a.score)
          .slice(0, limit);
      }

      if (targetCategories.includes('machinery_records')) {
        const dailyItems: GlobalSearchResultItemDTO[] = machineryDailyDocs.map((r) => {
          const statusDesc =
            r.dailyStatus === 'working'
              ? r.isComplete
                ? `Working (${r.entryTime || '—'}–${r.exitTime || '—'})`
                : 'Working · Incomplete'
              : r.dailyStatus.replace('_', ' ');
          return {
            id: `daily-${String(r._id)}`,
            category: 'machinery_records',
            title: r.machineryNameSnapshot || 'Machinery Log',
            subtitle: `${r.owningCompanySnapshot || 'ASIK'} · ${statusDesc}`,
            operationalDate: r.operationalDate,
            statusLabel: r.isComplete ? r.dailyStatus : 'incomplete',
            href: `/machinery?tab=daily&date=${encodeURIComponent(r.operationalDate)}&search=${encodeURIComponent(r.machineryNameSnapshot)}`,
            score: scoreArabicSearchCandidate(rawQuery, [
              r.machineryNameSnapshot,
              r.owningCompanySnapshot,
              r.driverNameSnapshot,
              r.operationalDate,
            ]),
          };
        });

        const tsItems: GlobalSearchResultItemDTO[] = timesheetDocs.map((t) => ({
          id: `ts-${String(t._id)}`,
          category: 'machinery_records',
          title: `${t.machineryName} (${t.timesheetCode})`,
          subtitle: `Weekly Timesheet · ${t.weekStartDate} – ${t.weekEndDate}`,
          identifier: t.machineryCode,
          operationalDate: t.weekStartDate,
          statusLabel: t.status,
          href: `/machinery?tab=weekly&date=${encodeURIComponent(t.weekStartDate)}`,
          score: scoreArabicSearchCandidate(rawQuery, [
            t.timesheetCode,
            t.machineryCode,
            t.machineryName,
            t.owningCompany,
          ]),
        }));

        emptyGroups.machinery_records = [...dailyItems, ...tsItems]
          .sort((a, b) => b.score - a.score)
          .slice(0, limit);
      }

      const totalCount = ALL_SEARCH_CATEGORIES.reduce(
        (sum, cat) => sum + emptyGroups[cat].length,
        0
      );

      const response: GlobalSearchResponseDTO = {
        query: rawQuery,
        normalizedQuery,
        allowedCategories,
        totalCount,
        groups: emptyGroups,
      };

      return apiSuccess(response);
    } catch (err) {
      return handleRouteError(err, 'GET /api/search');
    }
  });
}
