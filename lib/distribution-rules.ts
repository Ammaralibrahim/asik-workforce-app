export interface DistributionValidationInput {
  presentWorkerIds: string[];
  assignments: Array<{
    _id: string;
    workerId: string;
    groupId: string;
  }>;
  validGroupIds: Set<string>;
}

export interface DistributionValidationSummary {
  presentCount: number;
  distributedCount: number;
  undistributedCount: number;
  undistributedWorkerIds: string[];
  duplicateWorkerIds: string[];
  assignmentsWithoutPresentAttendance: string[];
  assignmentsWithMissingGroup: string[];
  invariantValid: boolean;
}

/**
 * Verifies the authoritative distribution invariant:
 * Present Workers = Distributed Workers + Undistributed Workers
 * Detects duplicate assignments, assignments for non-present workers, and orphaned groups.
 */
export function evaluateDistributionInvariants(
  input: DistributionValidationInput
): DistributionValidationSummary {
  const presentSet = new Set(input.presentWorkerIds);
  const seenWorkerAssignments = new Map<string, number>();

  const duplicateWorkerIds: string[] = [];
  const assignmentsWithoutPresentAttendance: string[] = [];
  const assignmentsWithMissingGroup: string[] = [];
  const validlyDistributedSet = new Set<string>();

  for (const a of input.assignments) {
    const count = (seenWorkerAssignments.get(a.workerId) ?? 0) + 1;
    seenWorkerAssignments.set(a.workerId, count);
    if (count === 2) {
      duplicateWorkerIds.push(a.workerId);
    }

    if (!presentSet.has(a.workerId)) {
      assignmentsWithoutPresentAttendance.push(a.workerId);
    }
    if (!input.validGroupIds.has(a.groupId)) {
      assignmentsWithMissingGroup.push(a._id);
    }

    if (presentSet.has(a.workerId) && input.validGroupIds.has(a.groupId)) {
      validlyDistributedSet.add(a.workerId);
    }
  }

  const undistributedWorkerIds = input.presentWorkerIds.filter(
    (id) => !validlyDistributedSet.has(id)
  );

  const presentCount = presentSet.size;
  const distributedCount = validlyDistributedSet.size;
  const undistributedCount = undistributedWorkerIds.length;

  const invariantValid =
    presentCount === distributedCount + undistributedCount &&
    duplicateWorkerIds.length === 0 &&
    assignmentsWithoutPresentAttendance.length === 0 &&
    assignmentsWithMissingGroup.length === 0;

  return {
    presentCount,
    distributedCount,
    undistributedCount,
    undistributedWorkerIds,
    duplicateWorkerIds,
    assignmentsWithoutPresentAttendance,
    assignmentsWithMissingGroup,
    invariantValid,
  };
}
