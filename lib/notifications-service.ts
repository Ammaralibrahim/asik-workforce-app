import { Types } from 'mongoose';
import { withDatabaseRetry } from '@/lib/db/mongoose';
import {
  ActivityNotificationModel,
  type ActivityNotificationCategory,
  type ActivityNotificationPriority,
  type ActivityNotificationType,
} from '@/lib/db/models/ActivityNotification';
import { ActivityLogModel } from '@/lib/db/models/ActivityLog';
import { MachineryDailyRecordModel } from '@/lib/db/models/Machinery';
import { MachineryTimesheetModel } from '@/lib/db/models/MachineryTimesheet';
import { runOperationalValidation } from '@/lib/validation-engine';
import type { ResolvedAuthContext } from '@/lib/rbac/engine';
import { getDamascusToday } from '@/lib/timezone';
import type { ActivityNotificationDTO } from '@/types/domain';

declare global {
  var __asikNotifSyncAt: Map<string, number> | undefined;
}

const SYNC_TTL_MS = 90_000;

function getSyncMap(): Map<string, number> {
  if (!global.__asikNotifSyncAt) {
    global.__asikNotifSyncAt = new Map();
  }
  return global.__asikNotifSyncAt;
}

interface CandidateNotification {
  dedupeKey: string;
  type: ActivityNotificationType;
  category: ActivityNotificationCategory;
  title: string;
  description: string;
  priority: ActivityNotificationPriority;
  relatedEntityType: string;
  relatedEntityId?: string;
  operationalDate?: string;
  actionHref: string;
}

function canSeeCategory(
  auth: ResolvedAuthContext,
  category: ActivityNotificationCategory
): boolean {
  switch (category) {
    case 'machinery':
      return auth.permissionSet.has('machinery.daily.view');
    case 'timesheets':
      return (
        auth.permissionSet.has('machinery.timesheets.view') ||
        auth.permissionSet.has('machinery.timesheets.review')
      );
    case 'distribution':
      return (
        auth.permissionSet.has('workforce.distribution.view') ||
        auth.permissionSet.has('workforce.distribution.manage')
      );
    case 'attendance':
      return auth.permissionSet.has('workforce.attendance.view');
    case 'workers':
      return auth.permissionSet.has('workforce.workers.view');
    case 'system':
      return auth.permissionSet.has('audit.logs.view');
    default:
      return false;
  }
}

export async function syncUserOperationalNotifications(
  auth: ResolvedAuthContext,
  operationalDate: string = getDamascusToday(),
  force = false
): Promise<{ synced: boolean; lastSyncedAt: string }> {
  const syncMap = getSyncMap();
  const cacheKey = `${auth.userId}:${operationalDate}`;
  const now = Date.now();
  const lastMs = syncMap.get(cacheKey);

  if (!force && lastMs && now - lastMs < SYNC_TTL_MS) {
    return { synced: false, lastSyncedAt: new Date(lastMs).toISOString() };
  }

  syncMap.set(cacheKey, now);
  const recipientObjId = new Types.ObjectId(auth.userId);
  const candidates: CandidateNotification[] = [];

  const canValidation =
    auth.permissionSet.has('dashboard.overview.view') ||
    auth.permissionSet.has('workforce.attendance.view') ||
    auth.permissionSet.has('workforce.distribution.view') ||
    auth.permissionSet.has('machinery.daily.view') ||
    auth.permissionSet.has('workforce.workers.view');

  const [issues, pendingTimesheets, criticalAudits] = await withDatabaseRetry(() =>
    Promise.all([
      canValidation
        ? runOperationalValidation(operationalDate)
        : Promise.resolve([]),
      canSeeCategory(auth, 'timesheets')
        ? MachineryTimesheetModel.find({ status: 'generated' })
            .select('_id timesheetCode machineryName weekStartDate weekEndDate incompleteDaysCount')
            .sort({ generatedAt: -1 })
            .limit(15)
            .lean()
        : Promise.resolve([]),
      canSeeCategory(auth, 'system')
        ? ActivityLogModel.find({
            actorId: { $ne: auth.userId },
            timestamp: { $gte: new Date(now - 24 * 60 * 60 * 1000) },
            actionType: {
              $in: [
                'USER_ROLE_CHANGED',
                'USER_OVERRIDES_UPDATED',
                'TIMESHEET_APPROVED',
                'WORKERS_MERGED',
                'SETTINGS_UPDATED',
              ],
            },
          })
            .select('_id userName actionType entityType entityId operationalDate timestamp')
            .sort({ timestamp: -1 })
            .limit(8)
            .lean()
        : Promise.resolve([]),
    ])
  );

  for (const issue of issues) {
    const category: ActivityNotificationCategory = issue.module;
    if (!canSeeCategory(auth, category)) continue;

    let type: ActivityNotificationType = 'attendance_review';
    if (issue.id.startsWith('mach-incomplete-')) type = 'incomplete_machinery';
    else if (issue.id.startsWith('dist-undistributed-')) type = 'undistributed_workers';
    else if (issue.id.startsWith('dist-')) type = 'distribution_invariant';
    else if (issue.id.startsWith('ts-')) type = 'timesheet_pending_review';

    const priority: ActivityNotificationPriority =
      issue.severity === 'error' ? 'high' : 'medium';

    const baseHref = issue.actionHref || '/';
    const encodedLabel = issue.relatedLabel
      ? `&search=${encodeURIComponent(issue.relatedLabel)}`
      : '';
    const actionHref =
      baseHref === '/machinery'
        ? `/machinery?tab=daily&date=${encodeURIComponent(operationalDate)}${encodedLabel}`
        : baseHref === '/attendance' || baseHref === '/distribution'
          ? `${baseHref}?date=${encodeURIComponent(operationalDate)}`
          : baseHref;

    candidates.push({
      dedupeKey: `issue:${operationalDate}:${issue.id}`,
      type,
      category,
      title: issue.title,
      description: issue.description,
      priority,
      relatedEntityType:
        category === 'machinery'
          ? 'MachineryDailyRecord'
          : category === 'timesheets'
            ? 'MachineryTimesheet'
            : category === 'workers'
              ? 'Worker'
              : category === 'distribution'
                ? 'Distribution'
                : 'Attendance',
      relatedEntityId: issue.relatedRecordId,
      operationalDate,
      actionHref,
    });
  }

  for (const ts of pendingTimesheets) {
    candidates.push({
      dedupeKey: `ts-awaiting-review:${String(ts._id)}`,
      type: 'timesheet_pending_review',
      category: 'timesheets',
      title: `Timesheet ${ts.timesheetCode} awaiting review`,
      description: `${ts.machineryName} (${ts.weekStartDate} – ${ts.weekEndDate}) has been generated and awaits supervisor review${ts.incompleteDaysCount > 0 ? ` (${ts.incompleteDaysCount} incomplete day(s))` : ''}.`,
      priority: ts.incompleteDaysCount > 0 ? 'high' : 'medium',
      relatedEntityType: 'MachineryTimesheet',
      relatedEntityId: String(ts._id),
      operationalDate: ts.weekStartDate,
      actionHref: `/machinery?tab=weekly&date=${encodeURIComponent(ts.weekStartDate)}`,
    });
  }

  for (const log of criticalAudits) {
    candidates.push({
      dedupeKey: `audit:${String(log._id)}`,
      type: 'record_modified',
      category: 'system',
      title: `${log.actionType.replace(/_/g, ' ')}`,
      description: `Performed by ${log.userName} on ${log.entityType} (${log.entityId}).`,
      priority: 'low',
      relatedEntityType: log.entityType,
      relatedEntityId: log.entityId,
      operationalDate: log.operationalDate,
      actionHref: `/activity-log?search=${encodeURIComponent(log.entityId)}`,
    });
  }

  if (candidates.length > 0) {
    await withDatabaseRetry(() =>
      ActivityNotificationModel.bulkWrite(
        candidates.map((item) => ({
          updateOne: {
            filter: { recipientUserId: recipientObjId, dedupeKey: item.dedupeKey },
            update: {
              $setOnInsert: {
                recipientUserId: recipientObjId,
                dedupeKey: item.dedupeKey,
                type: item.type,
                category: item.category,
                title: item.title,
                description: item.description,
                priority: item.priority,
                relatedEntityType: item.relatedEntityType,
                relatedEntityId: item.relatedEntityId,
                operationalDate: item.operationalDate,
                actionHref: item.actionHref,
                isRead: false,
                isDismissed: false,
                resolvedAt: null,
              },
            },
            upsert: true,
          },
        })),
        { ordered: false }
      )
    );
  }

  // Mark operational-date issue notifications that have cleared as resolved
  const activeIssueKeys = new Set(
    candidates.filter((c) => c.dedupeKey.startsWith(`issue:${operationalDate}:`)).map((c) => c.dedupeKey)
  );
  await withDatabaseRetry(() =>
    ActivityNotificationModel.updateMany(
      {
        recipientUserId: recipientObjId,
        operationalDate,
        dedupeKey: {
          $regex: `^issue:${operationalDate}:`,
          $nin: Array.from(activeIssueKeys),
        },
        resolvedAt: null,
      },
      { $set: { resolvedAt: new Date(), isRead: true, readAt: new Date() } }
    )
  );

  return { synced: true, lastSyncedAt: new Date(now).toISOString() };
}

export async function listUserNotifications(
  auth: ResolvedAuthContext,
  options: {
    operationalDate?: string;
    category?: string;
    unreadOnly?: boolean;
    limit?: number;
    sync?: boolean;
    forceSync?: boolean;
  }
): Promise<{
  notifications: ActivityNotificationDTO[];
  unreadCount: number;
  categoryCounts: Record<string, number>;
  lastSyncedAt: string | null;
}> {
  const opDate = options.operationalDate || getDamascusToday();
  let lastSyncedAt: string | null = null;

  if (options.sync !== false) {
    const syncResult = await syncUserOperationalNotifications(
      auth,
      opDate,
      Boolean(options.forceSync)
    );
    lastSyncedAt = syncResult.lastSyncedAt;
  }

  const recipientObjId = new Types.ObjectId(auth.userId);
  const allowedCategories = (
    ['machinery', 'attendance', 'distribution', 'timesheets', 'workers', 'system'] as ActivityNotificationCategory[]
  ).filter((cat) => canSeeCategory(auth, cat));

  if (allowedCategories.length === 0) {
    return {
      notifications: [],
      unreadCount: 0,
      categoryCounts: {},
      lastSyncedAt,
    };
  }

  const baseFilter: Record<string, unknown> = {
    recipientUserId: recipientObjId,
    isDismissed: false,
    resolvedAt: null,
    category: { $in: allowedCategories },
  };

  const listFilter: Record<string, unknown> = { ...baseFilter };
  if (
    options.category &&
    options.category !== 'all' &&
    allowedCategories.includes(options.category as ActivityNotificationCategory)
  ) {
    listFilter.category = options.category;
  }
  if (options.unreadOnly) {
    listFilter.isRead = false;
  }

  const limit = Math.min(50, Math.max(1, options.limit ?? 30));

  const [rows, unreadCount, catAgg] = await withDatabaseRetry(() =>
    Promise.all([
      ActivityNotificationModel.find(listFilter)
        .sort({ isRead: 1, createdAt: -1 })
        .limit(limit)
        .lean(),
      ActivityNotificationModel.countDocuments({ ...baseFilter, isRead: false }),
      ActivityNotificationModel.aggregate<{ _id: string; count: number }>([
        { $match: baseFilter },
        { $group: { _id: '$category', count: { $sum: 1 } } },
      ]),
    ])
  );

  // Batch verify whether referenced MachineryDailyRecord or MachineryTimesheet still exist (prevents broken clicks)
  const dailyIds = rows
    .filter((r) => r.relatedEntityType === 'MachineryDailyRecord' && r.relatedEntityId && Types.ObjectId.isValid(r.relatedEntityId))
    .map((r) => new Types.ObjectId(r.relatedEntityId));
  const tsIds = rows
    .filter((r) => r.relatedEntityType === 'MachineryTimesheet' && r.relatedEntityId && Types.ObjectId.isValid(r.relatedEntityId))
    .map((r) => new Types.ObjectId(r.relatedEntityId));

  const [existingDaily, existingTs] = await withDatabaseRetry(() =>
    Promise.all([
      dailyIds.length > 0
        ? MachineryDailyRecordModel.find({ _id: { $in: dailyIds } }).select('_id').lean()
        : Promise.resolve([]),
      tsIds.length > 0
        ? MachineryTimesheetModel.find({ _id: { $in: tsIds } }).select('_id').lean()
        : Promise.resolve([]),
    ])
  );

  const existingDailySet = new Set(existingDaily.map((d) => String(d._id)));
  const existingTsSet = new Set(existingTs.map((t) => String(t._id)));

  const categoryCounts: Record<string, number> = {};
  for (const c of catAgg) {
    categoryCounts[c._id] = c.count;
  }

  const notifications: ActivityNotificationDTO[] = rows.map((r) => {
    let relatedRecordMissing = false;
    if (
      r.relatedEntityType === 'MachineryDailyRecord' &&
      r.relatedEntityId &&
      Types.ObjectId.isValid(r.relatedEntityId)
    ) {
      relatedRecordMissing = !existingDailySet.has(r.relatedEntityId);
    } else if (
      r.relatedEntityType === 'MachineryTimesheet' &&
      r.relatedEntityId &&
      Types.ObjectId.isValid(r.relatedEntityId)
    ) {
      relatedRecordMissing = !existingTsSet.has(r.relatedEntityId);
    }

    return {
      _id: String(r._id),
      type: r.type,
      category: r.category,
      title: r.title,
      description: r.description,
      priority: r.priority,
      relatedEntityType: r.relatedEntityType,
      relatedEntityId: r.relatedEntityId,
      operationalDate: r.operationalDate,
      actionHref: relatedRecordMissing ? '/calendar' : r.actionHref,
      isRead: r.isRead,
      readAt: r.readAt ? new Date(r.readAt).toISOString() : null,
      isDismissed: r.isDismissed,
      relatedRecordMissing,
      createdAt: new Date(r.createdAt).toISOString(),
      updatedAt: new Date(r.updatedAt).toISOString(),
    };
  });

  return {
    notifications,
    unreadCount,
    categoryCounts,
    lastSyncedAt,
  };
}
