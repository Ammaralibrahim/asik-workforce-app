import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { WorkerModel } from '@/lib/db/models/Worker';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import {
  DistributionAssignmentModel,
  DistributionGroupModel,
} from '@/lib/db/models/Distribution';
import { requirePermission } from '@/lib/rbac/engine';
import {
  matchArabicEmployeeName,
  normalizeArabicStrict,
  SearchableWorker,
} from '@/lib/arabic';
import {
  distributionPastePreviewSchema,
  distributionPasteCommitSchema,
} from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

const LEADING_INDEX_RE = /^[\s*\-•·–—✅☑️✔❌🔴🟢🟡]*(\d+[\s).:\-/]+)?/;
const NOISE_LINE_RE =
  /^(الاسماء|الأسماء|قائمة العمال|العمال|الموقع|التاريخ|morning|t2|workers|list|name|group|supervisor|engineer)$/i;

function cleanLine(rawLine: string): string {
  const trimmed = rawLine.trim();
  if (!trimmed) return '';
  const stripped = trimmed
    .replace(LEADING_INDEX_RE, '')
    .replace(/^[:\-–—|]+/, '')
    .replace(/[:\-–—|]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped || stripped.length < 2) return '';
  if (NOISE_LINE_RE.test(stripped)) return '';
  return stripped;
}

export interface DistributionPastePreviewRow {
  lineNumber: number;
  rawLine: string;
  extractedQuery: string;
  matchedWorker: {
    _id: string;
    workerCode: string;
    arabicName: string;
    englishName?: string;
    category: string;
    status: 'active' | 'inactive';
  } | null;
  matchConfidence: 'high' | 'medium' | 'low' | 'unknown';
  matchStatus: 'exact' | 'high' | 'needs_review' | 'unknown';
  candidates: Array<{
    workerId: string;
    workerCode: string;
    arabicName: string;
    category: string;
    score: number;
  }>;
  attendanceStatus: 'present' | 'late' | 'absent' | 'not_recorded';
  distributionStatus:
    | 'ready'
    | 'in_other_group'
    | 'already_in_this_group'
    | 'not_in_attendance'
    | 'not_found'
    | 'duplicate_in_paste';
  currentGroupName?: string;
  currentResponsiblePerson?: string;
}

export async function POST(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'workforce.distribution.manage');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const body = await req.json();

    if (body?.action === 'preview') {
      const parsed = distributionPastePreviewSchema.parse(body);

      const targetGroup = await DistributionGroupModel.findOne({
        _id: parsed.groupId,
        operationalDate: parsed.operationalDate,
      }).lean();
      if (!targetGroup) {
        return apiError('Target distribution group not found for this date.', 404);
      }

      const allGroups = await DistributionGroupModel.find({
        operationalDate: parsed.operationalDate,
      }).lean();
      const groupMap = new Map(allGroups.map((g) => [String(g._id), g]));

      const [workers, attendanceRows, assignments] = await Promise.all([
        WorkerModel.find({ mergedIntoId: { $exists: false } })
          .select('_id workerCode arabicName englishName aliases category status normalizedArabicName')
          .lean(),
        AttendanceModel.find({ operationalDate: parsed.operationalDate }).lean(),
        DistributionAssignmentModel.find({ operationalDate: parsed.operationalDate }).lean(),
      ]);

      const attendanceByWorkerId = new Map(
        attendanceRows.map((a) => [String(a.workerId), a])
      );
      const assignmentByWorkerId = new Map(
        assignments.map((a) => [String(a.workerId), a])
      );

      const byCode = new Map<string, typeof workers[0]>();
      const searchableWorkers: SearchableWorker[] = workers.map((w) => {
        const normCode = w.workerCode.toUpperCase().replace('_', '-').trim();
        byCode.set(normCode, w);
        const bareCode = normCode.replace(/^W-?/, '');
        if (bareCode) byCode.set(bareCode, w);

        return {
          _id: String(w._id),
          workerCode: w.workerCode,
          arabicName: w.arabicName,
          aliases: w.aliases ?? [],
          englishName: w.englishName,
          category: w.category,
          status: w.status,
        };
      });

      const rows: DistributionPastePreviewRow[] = [];
      const seenWorkerIds = new Set<string>();

      let readyCount = 0;
      let inOtherGroupCount = 0;
      let alreadyInThisGroupCount = 0;
      let notInAttendanceCount = 0;
      let notFoundCount = 0;
      let duplicateCount = 0;

      const rawLines = parsed.rawText.split(/\r?\n/);

      rawLines.forEach((rawLine, idx) => {
        const cleaned = cleanLine(rawLine);
        if (!cleaned) return;

        // 1. Check if line is or contains an explicit workerCode (e.g., W-0012 or W0012)
        const codeMatch = cleaned.match(/\b(W[-_]?\d{3,5})\b/i);
        let matchedWorkerDoc: typeof workers[0] | null = null;
        let matchConfidence: 'high' | 'medium' | 'low' | 'unknown' = 'unknown';
        let matchStatus: 'exact' | 'high' | 'needs_review' | 'unknown' = 'unknown';
        let candidates: DistributionPastePreviewRow['candidates'] = [];

        if (codeMatch) {
          const extractedCode = codeMatch[1].toUpperCase().replace('_', '-');
          const normalizedCode = extractedCode.startsWith('W-')
            ? extractedCode
            : `W-${extractedCode.replace(/^W/, '')}`;
          const found = byCode.get(normalizedCode) || byCode.get(extractedCode);
          if (found) {
            matchedWorkerDoc = found;
            matchConfidence = 'high';
            matchStatus = 'exact';
            candidates = [
              {
                workerId: String(found._id),
                workerCode: found.workerCode,
                arabicName: found.arabicName,
                category: found.category,
                score: 1.0,
              },
            ];
          }
        }

        // 2. If no code match, fuzzy match employee name
        if (!matchedWorkerDoc) {
          // Remove potential code prefix or trailing parenthetical roles like (كهربائي)
          const nameQuery = cleaned.replace(/\bW[-_]?\d{3,5}\b/gi, '').trim();
          const matchRes = matchArabicEmployeeName(nameQuery || cleaned, searchableWorkers);

          matchConfidence = matchRes.confidence;
          matchStatus = matchRes.matchStatus === 'duplicate' ? 'needs_review' : matchRes.matchStatus;
          if (matchRes.bestMatch) {
            const found = workers.find((w) => String(w._id) === matchRes.bestMatch!.workerId);
            if (found) matchedWorkerDoc = found;
          }

          candidates = matchRes.candidates.map((c) => ({
            workerId: c.workerId,
            workerCode: c.workerCode,
            arabicName: c.arabicName,
            category: c.category,
            score: c.score,
          }));
        }

        if (!matchedWorkerDoc) {
          notFoundCount++;
          rows.push({
            lineNumber: idx + 1,
            rawLine: rawLine.trim(),
            extractedQuery: cleaned,
            matchedWorker: null,
            matchConfidence: 'unknown',
            matchStatus: 'unknown',
            candidates,
            attendanceStatus: 'not_recorded',
            distributionStatus: 'not_found',
          });
          return;
        }

        const workerIdStr = String(matchedWorkerDoc._id);

        // Check duplicate within pasted text
        if (seenWorkerIds.has(workerIdStr)) {
          duplicateCount++;
          rows.push({
            lineNumber: idx + 1,
            rawLine: rawLine.trim(),
            extractedQuery: cleaned,
            matchedWorker: {
              _id: workerIdStr,
              workerCode: matchedWorkerDoc.workerCode,
              arabicName: matchedWorkerDoc.arabicName,
              englishName: matchedWorkerDoc.englishName,
              category: matchedWorkerDoc.category,
              status: matchedWorkerDoc.status,
            },
            matchConfidence,
            matchStatus,
            candidates,
            attendanceStatus: 'not_recorded',
            distributionStatus: 'duplicate_in_paste',
          });
          return;
        }
        seenWorkerIds.add(workerIdStr);

        // Check Attendance
        const att = attendanceByWorkerId.get(workerIdStr);
        let attendanceStatus: DistributionPastePreviewRow['attendanceStatus'] = 'not_recorded';
        if (att) {
          attendanceStatus = att.status as 'present' | 'late' | 'absent';
        }

        const isPresentOrLate = attendanceStatus === 'present' || attendanceStatus === 'late';

        // Check Distribution Assignment
        const existingAssignment = assignmentByWorkerId.get(workerIdStr);
        let distributionStatus: DistributionPastePreviewRow['distributionStatus'] = 'ready';
        let currentGroupName: string | undefined;
        let currentResponsiblePerson: string | undefined;

        if (existingAssignment) {
          const assignedGroupId = String(existingAssignment.groupId);
          if (assignedGroupId === String(targetGroup._id)) {
            distributionStatus = 'already_in_this_group';
            alreadyInThisGroupCount++;
          } else {
            distributionStatus = 'in_other_group';
            inOtherGroupCount++;
            const otherG = groupMap.get(assignedGroupId);
            currentGroupName = otherG?.name;
            currentResponsiblePerson = otherG?.responsiblePerson;
          }
        } else if (!isPresentOrLate) {
          distributionStatus = 'not_in_attendance';
          notInAttendanceCount++;
        } else {
          distributionStatus = 'ready';
          readyCount++;
        }

        rows.push({
          lineNumber: idx + 1,
          rawLine: rawLine.trim(),
          extractedQuery: cleaned,
          matchedWorker: {
            _id: workerIdStr,
            workerCode: matchedWorkerDoc.workerCode,
            arabicName: matchedWorkerDoc.arabicName,
            englishName: matchedWorkerDoc.englishName,
            category: matchedWorkerDoc.category,
            status: matchedWorkerDoc.status,
          },
          matchConfidence,
          matchStatus,
          candidates,
          attendanceStatus,
          distributionStatus,
          currentGroupName,
          currentResponsiblePerson,
        });
      });

      return apiSuccess({
        rows,
        summary: {
          totalLines: rows.length,
          readyCount,
          inOtherGroupCount,
          alreadyInThisGroupCount,
          notInAttendanceCount,
          notFoundCount,
          duplicateCount,
          targetGroupId: String(targetGroup._id),
          targetGroupName: targetGroup.name,
          targetResponsiblePerson: targetGroup.responsiblePerson,
        },
      });
    }

    if (body?.action === 'commit') {
      const parsed = distributionPasteCommitSchema.parse(body);

      const targetGroup = await DistributionGroupModel.findOne({
        _id: parsed.groupId,
        operationalDate: parsed.operationalDate,
      }).lean();
      if (!targetGroup) {
        return apiError('Target distribution group not found for this date.', 404);
      }

      const uniqueWorkerIds = Array.from(new Set(parsed.workerIds));
      if (uniqueWorkerIds.length === 0) {
        return apiError('No valid workers selected to assign.', 400);
      }

      const workers = await WorkerModel.find({
        _id: { $in: uniqueWorkerIds },
      }).lean();

      const workerMap = new Map(workers.map((w) => [String(w._id), w]));

      // Check current attendance
      const existingAttendance = await AttendanceModel.find({
        operationalDate: parsed.operationalDate,
        workerId: { $in: uniqueWorkerIds },
      }).lean();

      const attendanceMap = new Map(
        existingAttendance.map((a) => [String(a.workerId), a])
      );

      let autoMarkedPresentCount = 0;

      // Auto-mark present if requested
      if (parsed.autoMarkPresent) {
        for (const wId of uniqueWorkerIds) {
          const w = workerMap.get(wId);
          if (!w) continue;
          const att = attendanceMap.get(wId);
          if (!att || att.status === 'absent') {
            await AttendanceModel.findOneAndUpdate(
              { operationalDate: parsed.operationalDate, workerId: w._id },
              {
                $set: {
                  status: 'present',
                  workerNameSnapshot: w.arabicName,
                  source: 'manual',
                  notes: `Auto-recorded present via list paste to ${targetGroup.responsiblePerson}`,
                },
                $setOnInsert: { version: 1 },
              },
              { upsert: true, new: true }
            );
            autoMarkedPresentCount++;
          }
        }
      } else {
        // Filter only those who are already marked Present/Late
        const eligibleIds = uniqueWorkerIds.filter((id) => {
          const att = attendanceMap.get(id);
          return att && (att.status === 'present' || att.status === 'late');
        });
        if (eligibleIds.length === 0) {
          return apiError(
            'None of the selected workers have Present/Late attendance. Enable "Auto-mark attendance" to record them automatically.',
            400
          );
        }
      }

      // Check previous distribution assignments
      const prevAssignments = await DistributionAssignmentModel.find({
        operationalDate: parsed.operationalDate,
        workerId: { $in: uniqueWorkerIds },
      }).lean();

      const prevMap = new Map(prevAssignments.map((a) => [String(a.workerId), a]));

      let assignedCount = 0;
      let movedFromOtherGroupCount = 0;
      let alreadyInGroupCount = 0;

      for (const wId of uniqueWorkerIds) {
        const w = workerMap.get(wId);
        if (!w) continue;

        const prev = prevMap.get(wId);
        if (prev && String(prev.groupId) === String(targetGroup._id)) {
          alreadyInGroupCount++;
          continue;
        }

        if (prev) {
          movedFromOtherGroupCount++;
        } else {
          assignedCount++;
        }

        await DistributionAssignmentModel.findOneAndUpdate(
          { operationalDate: parsed.operationalDate, workerId: w._id },
          {
            $set: {
              groupId: targetGroup._id,
              workerNameSnapshot: w.arabicName,
              assignedAt: new Date(),
            },
          },
          { upsert: true }
        );
      }

      await recordActivityLog({
        session: auth.session,
        actionType: 'DISTRIBUTION_LIST_PASTED',
        entityType: 'DistributionAssignment',
        entityId: String(targetGroup._id),
        module: 'workforce',
        roleName: auth.roleName,
        operationalDate: parsed.operationalDate,
        req,
        newValues: {
          groupName: targetGroup.name,
          responsiblePerson: targetGroup.responsiblePerson,
          totalAssigned: assignedCount + movedFromOtherGroupCount,
          newAssignments: assignedCount,
          movedFromOtherGroup: movedFromOtherGroupCount,
          alreadyInGroup: alreadyInGroupCount,
          autoMarkedPresentCount,
        },
      });

      return apiSuccess({
        assignedCount: assignedCount + movedFromOtherGroupCount,
        newAssignments: assignedCount,
        movedFromOtherGroupCount,
        alreadyInGroupCount,
        autoMarkedPresentCount,
        targetResponsiblePerson: targetGroup.responsiblePerson,
      });
    }

    return apiError('Invalid action. Expected "preview" or "commit".', 400);
  } catch (err) {
    return handleRouteError(err, 'POST /api/distribution/paste');
  }
}
