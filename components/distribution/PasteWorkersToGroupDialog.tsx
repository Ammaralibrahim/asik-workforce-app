'use client';

import React, { useState } from 'react';
import {
  ClipboardPaste,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Trash2,
  HelpCircle,
  Loader2,
  Users,
  Check,
  X,
  Sparkles,
} from 'lucide-react';
import { FormDialog } from '@/components/ui/Dialogs';
import { apiFetch } from '@/lib/client-api';
import { useAppStore } from '@/stores/app-store';
import { cn } from '@/lib/utils';
import type { DistributionPastePreviewRow } from '@/app/api/distribution/paste/route';

interface DistGroupOption {
  _id: string;
  name: string;
  responsiblePerson: string;
  workersCount: number;
}

interface PasteWorkersToGroupDialogProps {
  open: boolean;
  onClose: () => void;
  operationalDate: string;
  groups: DistGroupOption[];
  preselectedGroupId: string | null;
  onSuccess: () => void;
}

export function PasteWorkersToGroupDialog({
  open,
  onClose,
  operationalDate,
  groups,
  preselectedGroupId,
  onSuccess,
}: PasteWorkersToGroupDialogProps) {
  const notify = useAppStore((s) => s.notify);

  const [userSelectedGroupId, setUserSelectedGroupId] = useState<string | null>(null);
  const targetGroupId =
    userSelectedGroupId ?? preselectedGroupId ?? (groups[0]?._id ?? '');

  const [rawText, setRawText] = useState('');
  const [autoMarkPresent, setAutoMarkPresent] = useState(true);

  const [step, setStep] = useState<'input' | 'preview'>('input');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [committing, setCommitting] = useState(false);

  const [previewRows, setPreviewRows] = useState<DistributionPastePreviewRow[]>([]);
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);

  // Reset dialog state on close
  const handleClose = () => {
    setUserSelectedGroupId(null);
    setStep('input');
    setRawText('');
    setPreviewRows([]);
    setSelectedIndices([]);
    setLoadingPreview(false);
    setCommitting(false);
    onClose();
  };

  const handlePreview = async () => {
    if (!targetGroupId) {
      notify({
        type: 'error',
        title: 'Select target group',
        message: 'Please choose an engineer / supervisor group first.',
      });
      return;
    }

    if (!rawText.trim()) {
      notify({
        type: 'error',
        title: 'Empty list',
        message: 'Please paste at least one worker name or worker code.',
      });
      return;
    }

    setLoadingPreview(true);
    const res = await apiFetch<{
      rows: DistributionPastePreviewRow[];
      summary: {
        totalLines: number;
        readyCount: number;
        inOtherGroupCount: number;
        alreadyInThisGroupCount: number;
        notInAttendanceCount: number;
        notFoundCount: number;
      };
    }>('/api/distribution/paste', {
      method: 'POST',
      body: JSON.stringify({
        action: 'preview',
        operationalDate,
        groupId: targetGroupId,
        rawText,
      }),
    });
    setLoadingPreview(false);

    if (!res.ok || !res.data) {
      notify({
        type: 'error',
        title: 'Matching failed',
        message: res.error || 'Could not analyze worker list.',
      });
      return;
    }

    const rows = res.data.rows;
    setPreviewRows(rows);

    // Auto-select rows that can be assigned (ready, in_other_group, not_in_attendance)
    const validIndices = rows
      .map((r, i) => ({ r, i }))
      .filter(
        ({ r }) =>
          r.matchedWorker &&
          r.distributionStatus !== 'already_in_this_group' &&
          r.distributionStatus !== 'duplicate_in_paste'
      )
      .map(({ i }) => i);

    setSelectedIndices(validIndices);
    setStep('preview');
  };

  const handleSelectCandidate = (rowIndex: number, workerId: string) => {
    setPreviewRows((prev) =>
      prev.map((row, idx) => {
        if (idx !== rowIndex) return row;
        const candidate = row.candidates.find((c) => c.workerId === workerId);
        if (!candidate) return row;

        return {
          ...row,
          matchedWorker: {
            _id: candidate.workerId,
            workerCode: candidate.workerCode,
            arabicName: candidate.arabicName,
            category: candidate.category,
            status: 'active',
          },
          matchConfidence: 'high',
          matchStatus: 'high',
          distributionStatus: 'ready', // Default to ready upon manual candidate selection
        };
      })
    );
  };

  const handleRemoveRow = (rowIndex: number) => {
    setPreviewRows((prev) => prev.filter((_, idx) => idx !== rowIndex));
    setSelectedIndices((prev) =>
      prev
        .filter((idx) => idx !== rowIndex)
        .map((idx) => (idx > rowIndex ? idx - 1 : idx))
    );
  };

  const handleToggleSelectRow = (idx: number) => {
    setSelectedIndices((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
    );
  };

  const handleToggleSelectAll = () => {
    const selectableIndices = previewRows
      .map((r, i) => ({ r, i }))
      .filter(
        ({ r }) =>
          r.matchedWorker &&
          r.distributionStatus !== 'already_in_this_group' &&
          r.distributionStatus !== 'duplicate_in_paste'
      )
      .map(({ i }) => i);

    if (selectedIndices.length === selectableIndices.length) {
      setSelectedIndices([]);
    } else {
      setSelectedIndices(selectableIndices);
    }
  };

  const handleCommit = async () => {
    const workerIdsToAssign = selectedIndices
      .map((idx) => previewRows[idx]?.matchedWorker?._id)
      .filter((id): id is string => Boolean(id));

    if (workerIdsToAssign.length === 0) {
      notify({
        type: 'error',
        title: 'No workers selected',
        message: 'Please select at least one matched worker to assign.',
      });
      return;
    }

    setCommitting(true);
    const res = await apiFetch<{
      assignedCount: number;
      autoMarkedPresentCount: number;
      movedFromOtherGroupCount: number;
      alreadyInGroupCount: number;
      targetResponsiblePerson: string;
    }>('/api/distribution/paste', {
      method: 'POST',
      body: JSON.stringify({
        action: 'commit',
        operationalDate,
        groupId: targetGroupId,
        workerIds: workerIdsToAssign,
        autoMarkPresent,
      }),
    });
    setCommitting(false);

    if (!res.ok || !res.data) {
      notify({
        type: 'error',
        title: 'Assignment failed',
        message: res.error || 'Failed to assign workers to group.',
      });
      return;
    }

    const {
      assignedCount,
      autoMarkedPresentCount,
      movedFromOtherGroupCount,
      targetResponsiblePerson,
    } = res.data;

    let successMsg = `${assignedCount} worker(s) assigned to ${targetResponsiblePerson}.`;
    if (autoMarkedPresentCount > 0) {
      successMsg += ` (${autoMarkedPresentCount} auto-marked present today)`;
    }
    if (movedFromOtherGroupCount > 0) {
      successMsg += ` (${movedFromOtherGroupCount} moved from another group)`;
    }

    notify({
      type: 'success',
      title: 'List distribution completed',
      message: successMsg,
    });

    handleClose();
    onSuccess();
  };

  const selectedGroup = groups.find((g) => g._id === targetGroupId);

  const assignableCount = selectedIndices.length;

  return (
    <FormDialog
      open={open}
      onClose={handleClose}
      title="Paste Worker List into Group"
      description={`Paste names or ID codes to match and allocate workers for ${operationalDate}.`}
      maxWidthClass="max-w-3xl"
    >
      <div className="space-y-4">
        {/* Target Group Selector */}
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
          <label className="text-xs font-medium text-zinc-300">
            Target Supervisor / Engineer Group:
          </label>
          <select
            value={targetGroupId}
            onChange={(e) => setUserSelectedGroupId(e.target.value)}
            disabled={step === 'preview'}
            className="h-9 w-full sm:w-72 rounded-md border border-white/[0.1] bg-[#0c0e12] px-3 text-xs text-zinc-100 focus:border-violet-500/70 focus:outline-none"
          >
            {groups.length === 0 ? (
              <option value="">No groups available — please create one first</option>
            ) : (
              groups.map((g) => (
                <option key={g._id} value={g._id}>
                  {g.responsiblePerson}{' '}
                  {g.name && g.name !== g.responsiblePerson ? `(${g.name})` : ''} ·{' '}
                  {g.workersCount} worker(s)
                </option>
              ))
            )}
          </select>
        </div>

        {step === 'input' ? (
          <>
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-xs font-medium text-zinc-300">
                  Paste List (Names or W-XXXX IDs, one per line):
                </label>
                <span className="text-[11px] text-zinc-500">
                  {rawText.split('\n').filter((l) => l.trim()).length} lines detected
                </span>
              </div>
              <textarea
                rows={10}
                dir="auto"
                autoFocus
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder={`1. أحمد محمد علي\n2. خالد حسن\n3. W-0042\n4. محمود إبراهيم\n5. طارق العمر...`}
                className="w-full rounded-md border border-white/[0.09] bg-[#0c0e12] p-3 font-mono text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:border-violet-500/70 focus:outline-none focus:ring-1 focus:ring-violet-500/30"
              />
              <p className="mt-1 text-[11px] text-zinc-500">
                Numbering (1., 2-), bullet points, and WhatsApp format indicators are
                automatically stripped and normalized.
              </p>
            </div>

            {/* Auto Attendance Checkbox */}
            <label className="flex items-start gap-2.5 rounded-md border border-white/[0.06] bg-[#161920] p-3 text-xs text-zinc-300 cursor-pointer hover:border-white/[0.12] transition-colors">
              <input
                type="checkbox"
                checked={autoMarkPresent}
                onChange={(e) => setAutoMarkPresent(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-white/20 bg-[#0c0e12] accent-violet-600"
              />
              <div>
                <span className="font-medium text-zinc-100">
                  Auto-mark Present in attendance if not yet recorded today
                </span>
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  If any matched worker does not have an attendance entry for{' '}
                  <span className="font-mono-tabular">{operationalDate}</span>, this will
                  automatically mark them as Present (Morning T2) so they can be
                  allocated immediately.
                </p>
              </div>
            </label>

            <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-3">
              <button
                type="button"
                onClick={handleClose}
                className="rounded-md border border-white/[0.08] bg-[#161920] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={loadingPreview || !rawText.trim() || !targetGroupId}
                onClick={handlePreview}
                className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
              >
                {loadingPreview ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Matching names...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Preview & Match</span>
                  </>
                )}
              </button>
            </div>
          </>
        ) : (
          /* PREVIEW STEP */
          <>
            {/* Header / Stats Summary */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-white/[0.08] bg-[#161920] px-3 py-2 text-xs">
              <div className="flex items-center gap-3">
                <span className="text-zinc-400">
                  Allocating to:{' '}
                  <strong className="text-zinc-100">
                    {selectedGroup?.responsiblePerson}
                  </strong>
                </span>
                <span className="h-3 w-px bg-white/10" />
                <span className="text-zinc-400 tabular-nums">
                  <strong className="text-violet-400">{assignableCount}</strong> of{' '}
                  {previewRows.length} ready to assign
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleToggleSelectAll}
                  className="text-xs font-medium text-violet-300 hover:text-violet-200"
                >
                  {selectedIndices.length === previewRows.length
                    ? 'Deselect All'
                    : 'Select All Ready'}
                </button>
                <button
                  type="button"
                  onClick={() => setStep('input')}
                  className="rounded border border-white/[0.08] bg-[#0c0e12] px-2.5 py-1 text-xs text-zinc-300 hover:bg-white/[0.06]"
                >
                  Edit Raw List
                </button>
              </div>
            </div>

            {/* Preview Rows Table */}
            <div className="max-h-[380px] overflow-y-auto rounded-md border border-white/[0.08] bg-[#0c0e12]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-white/[0.08] bg-[#161920] text-zinc-400">
                  <tr>
                    <th className="w-10 px-3 py-2 text-center">
                      <span className="sr-only">Select</span>
                    </th>
                    <th className="w-10 px-2 py-2 font-mono text-[11px]">#</th>
                    <th className="px-3 py-2 font-medium">Pasted Input</th>
                    <th className="px-3 py-2 font-medium">Matched Worker</th>
                    <th className="px-3 py-2 font-medium">Allocation Status</th>
                    <th className="w-10 px-2 py-2 text-right">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {previewRows.map((row, idx) => {
                    const isSelected = selectedIndices.includes(idx);
                    const isSelectable =
                      row.matchedWorker &&
                      row.distributionStatus !== 'already_in_this_group' &&
                      row.distributionStatus !== 'duplicate_in_paste';

                    return (
                      <tr
                        key={idx}
                        className={cn(
                          'transition-colors hover:bg-white/[0.02]',
                          isSelected && 'bg-violet-500/[0.04]'
                        )}
                      >
                        {/* Checkbox */}
                        <td className="px-3 py-2.5 text-center">
                          <input
                            type="checkbox"
                            disabled={!isSelectable}
                            checked={isSelected}
                            onChange={() => handleToggleSelectRow(idx)}
                            aria-label={`Select row ${row.lineNumber}`}
                            className="h-3.5 w-3.5 rounded border-white/20 bg-[#0c0e12] accent-violet-600 disabled:opacity-30"
                          />
                        </td>

                        {/* Line Number */}
                        <td className="px-2 py-2.5 font-mono-tabular text-[11px] text-zinc-500">
                          {row.lineNumber}
                        </td>

                        {/* Pasted Raw String */}
                        <td className="max-w-[160px] truncate px-3 py-2.5 text-zinc-300">
                          <span title={row.rawLine}>{row.rawLine}</span>
                        </td>

                        {/* Matched Worker */}
                        <td className="px-3 py-2.5">
                          {row.matchedWorker ? (
                            <div className="flex flex-col">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono-tabular text-[11px] text-violet-400">
                                  {row.matchedWorker.workerCode}
                                </span>
                                <span
                                  dir="rtl"
                                  lang="ar"
                                  className="font-arabic font-medium text-zinc-100"
                                >
                                  {row.matchedWorker.arabicName}
                                </span>
                              </div>

                              {/* Alternative candidates dropdown if ambiguous */}
                              {row.candidates.length > 1 &&
                              row.matchConfidence !== 'high' ? (
                                <div className="mt-1 flex items-center gap-1 text-[11px] text-zinc-400">
                                  <span>Candidate:</span>
                                  <select
                                    value={row.matchedWorker._id}
                                    onChange={(e) =>
                                      handleSelectCandidate(idx, e.target.value)
                                    }
                                    className="rounded border border-white/[0.1] bg-[#161920] px-1 py-0.5 text-[11px] text-zinc-200"
                                  >
                                    {row.candidates.map((c) => (
                                      <option key={c.workerId} value={c.workerId}>
                                        {c.workerCode} - {c.arabicName} (
                                        {Math.round(c.score * 100)}%)
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              ) : null}
                            </div>
                          ) : (
                            <div className="flex items-center gap-1 text-rose-400">
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              <span className="text-[11px]">No worker matched</span>
                            </div>
                          )}
                        </td>

                        {/* Allocation Status Badge */}
                        <td className="px-3 py-2.5">
                          {row.distributionStatus === 'ready' ? (
                            <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-400 border border-emerald-500/20">
                              <CheckCircle2 className="h-3 w-3" />
                              Ready to Assign
                            </span>
                          ) : row.distributionStatus === 'in_other_group' ? (
                            <span className="inline-flex items-center gap-1 rounded bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-300 border border-sky-500/20">
                              <ArrowRight className="h-3 w-3" />
                              Will move from {row.currentResponsiblePerson}
                            </span>
                          ) : row.distributionStatus === 'not_in_attendance' ? (
                            <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300 border border-amber-500/20">
                              <Sparkles className="h-3 w-3" />
                              {autoMarkPresent
                                ? 'Will mark Present & Assign'
                                : 'Not in attendance (needs Present)'}
                            </span>
                          ) : row.distributionStatus === 'already_in_this_group' ? (
                            <span className="inline-flex items-center gap-1 rounded bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-400 border border-white/10">
                              <Check className="h-3 w-3" />
                              Already in this group
                            </span>
                          ) : row.distributionStatus === 'duplicate_in_paste' ? (
                            <span className="inline-flex items-center gap-1 rounded bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-400 border border-white/10">
                              Duplicate in list
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-300 border border-rose-500/20">
                              Worker Not Found
                            </span>
                          )}
                        </td>

                        {/* Remove Line */}
                        <td className="px-2 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleRemoveRow(idx)}
                            title="Remove line"
                            className="rounded p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Bottom Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-3">
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Users className="h-3.5 w-3.5 text-violet-400" />
                <span>
                  Target Group:{' '}
                  <strong className="text-zinc-100">
                    {selectedGroup?.responsiblePerson}
                  </strong>
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep('input')}
                  className="rounded-md border border-white/[0.08] bg-[#161920] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={committing || assignableCount === 0}
                  onClick={handleCommit}
                  className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                >
                  {committing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Allocating workers...</span>
                    </>
                  ) : (
                    <>
                      <ClipboardPaste className="h-3.5 w-3.5" />
                      <span>
                        Assign {assignableCount} Worker(s) to{' '}
                        {selectedGroup?.responsiblePerson || 'Group'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </FormDialog>
  );
}
