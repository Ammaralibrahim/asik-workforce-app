import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  GitCompare,
  Lock,
  Moon,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  Truck,
  Users,
} from 'lucide-react';
import { apiRequest, downloadBase64File } from '../client/api.ts';
import {
  BulkEquipmentActionModal,
  EquipmentFormModal,
} from '../components/EquipmentModals.tsx';
import { TimeModal } from '../components/TimeModal.tsx';
import {
  BentoCard,
  Button,
  Chip,
  Combobox,
  DataTable,
  type DropdownOption,
  EmptyState,
  GroupedRow,
  GroupedSection,
  HeroStat,
  Input,
  MultiSelect,
  SegmentedControl,
  Select,
  SheetOrDialog,
} from '../components/ui/index.ts';
import { normalizeArabic } from '../core/arabic.ts';
import {
  type EquipmentBreakMode,
  type EquipmentWorkState,
  evaluateEquipmentLog,
  isNonWorkingEquipmentState,
} from '../core/equipment-calc.ts';
import {
  DEFAULT_NOT_WORKED_REASONS,
  getDayEquipmentRoster,
} from '../core/equipment-fleet.ts';
import type { HoursSummaryResult, HoursSummaryScopeType } from '../core/hours-summary.ts';
import type {
  DayReportModel,
  EquipmentDailyReportModel,
  EquipmentPeriodReportResult,
} from '../core/report-model.ts';
import { formatDuration, parseTimeInput } from '../core/time.ts';
import type { Contractor, EquipmentItem, EquipmentLog } from '../server/types.ts';
import { FleetManagerView } from './FleetManagerView.tsx';
import type { BootstrapData } from './TodayAndWorkersViews.tsx';

interface LocalEqDraft {
  workState: EquipmentWorkState;
  breakMode: EquipmentBreakMode;
  notWorkedReason: string;
  startTime: string;
  breakStart: string;
  breakEnd: string;
  endTime: string;
  allowOvernight: boolean;
  overrideReason: string;
  notes: string;
}

function toDraft(log: Partial<EquipmentLog> | undefined, eq: EquipmentItem): LocalEqDraft {
  return {
    workState: log?.workState ?? 'unset',
    breakMode: log?.breakMode ?? eq.defaultBreakMode ?? 'taken',
    notWorkedReason: log?.notWorkedReason ?? '',
    startTime: log?.startTime ?? '',
    breakStart: log?.breakStart ?? '',
    breakEnd: log?.breakEnd ?? '',
    endTime: log?.endTime ?? '',
    allowOvernight: Boolean(log?.allowOvernight),
    overrideReason: log?.overrideReason ?? '',
    notes: log?.notes ?? '',
  };
}

const InlineTimeInput: React.FC<{
  value: string;
  disabled?: boolean;
  ariaLabel: string;
  placeholder?: string;
  dataField: string;
  rowIndex: number;
  onCommit: (hhmm: string) => void;
  onOpenModal: () => void;
  onJumpNext?: () => void;
}> = ({
  value,
  disabled,
  ariaLabel,
  placeholder = '--:--',
  onCommit,
  onOpenModal,
  onJumpNext,
}) => {
  const [text, setText] = useState(value);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    setText(value);
    setInvalid(false);
  }, [value]);

  const tryCommit = (moveNext: boolean) => {
    const trimmed = text.trim();
    if (!trimmed) {
      setInvalid(false);
      if (value !== '') onCommit('');
      if (moveNext) onJumpNext?.();
      return;
    }
    const parsed = parseTimeInput(trimmed);
    if (!parsed) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setText(parsed);
    if (parsed !== value) onCommit(parsed);
    if (moveNext) onJumpNext?.();
  };

  return (
    <div
      style={{
        backgroundColor: disabled ? 'var(--surface)' : 'var(--surface-2)',
        borderColor: invalid ? 'var(--danger)' : 'var(--line)',
      }}
      className="squircle-sm border h-[30px] flex items-center overflow-hidden min-w-[82px]"
    >
      <input
        type="text"
        dir="ltr"
        disabled={disabled}
        aria-label={ariaLabel}
        value={disabled ? '' : text}
        placeholder={disabled ? '—' : placeholder}
        onChange={(e) => {
          setText(e.target.value);
          setInvalid(false);
        }}
        onBlur={() => tryCommit(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            tryCommit(true);
          }
        }}
        className="w-[54px] h-full px-1.5 bg-transparent text-center font-mono text-[length:var(--text-caption)] tabular-nums text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus:outline-none disabled:opacity-45"
      />
      <button
        type="button"
        disabled={disabled}
        aria-label={`اختيار ${ariaLabel} من اللوحة`}
        onClick={onOpenModal}
        className="h-full px-1.5 text-[color:var(--text-3)] hover:text-[color:var(--text)] hover:bg-[color:var(--surface-3)] disabled:opacity-35"
      >
        <Clock className="w-3 h-3" />
      </button>
    </div>
  );
};

export const EquipmentView: React.FC<{
  data: BootstrapData;
  onRefresh: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
  onOpenExtractedReview?: () => void;
}> = ({ data, onRefresh, onError, onToast, onOpenExtractedReview }) => {
  const [subTab, setSubTab] = useState<'daily' | 'fleet'>('daily');
  const [filterMode, setFilterMode] = useState<'all' | 'unset' | 'warnings'>('all');
  const [contractorFilter, setContractorFilter] = useState('');
  const [search, setSearch] = useState('');

  // Modals & sheets
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addInitialName, setAddInitialName] = useState<string | undefined>(undefined);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [expandedRowIds, setExpandedRowIds] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [undoToken, setUndoToken] = useState<string | null>(null);
  const [overrideModal, setOverrideModal] = useState<{
    equipment: EquipmentItem;
    reason: string;
    message: string;
  } | null>(null);

  const [timePicker, setTimePicker] = useState<{
    open: boolean;
    equipmentId: string;
    field: 'startTime' | 'breakStart' | 'breakEnd' | 'endTime';
    title: string;
    initialValue?: string;
    minAllowed?: string;
  }>({ open: false, equipmentId: '', field: 'startTime', title: '' });

  // Optimistic local state + serialized save queue per equipmentId
  const [drafts, setDrafts] = useState<Record<string, LocalEqDraft>>({});
  const [savingIds, setSavingIds] = useState<Set<string>>(new Set());
  const rowQueuesRef = useRef<Map<string, Promise<void>>>(new Map());

  const isClosed = data.dayLifecycle.state === 'closed';

  const roster = useMemo<EquipmentItem[]>(() => {
    return getDayEquipmentRoster(
      data.equipment as EquipmentItem[],
      data.equipmentLogs as EquipmentLog[],
      data.date,
      data.dayLifecycle.equipmentOrderSnapshot
    );
  }, [data.equipment, data.equipmentLogs, data.date, data.dayLifecycle.equipmentOrderSnapshot]);

  // Synchronize optimistic drafts whenever server logs or date changes
  useEffect(() => {
    const logByEq = new Map((data.equipmentLogs as EquipmentLog[]).map((l) => [l.equipmentId, l]));
    const next: Record<string, LocalEqDraft> = {};
    for (const eq of roster) {
      next[eq.id] = toDraft(logByEq.get(eq.id), eq);
    }
    setDrafts(next);
    setSelectedIds(new Set());
  }, [data.date, data.equipmentLogs, roster]);

  // Unsaved-changes guard while row saves are in flight
  useEffect(() => {
    if (savingIds.size === 0 || typeof window === 'undefined') return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [savingIds.size]);

  const contractorMap = useMemo(
    () => new Map((data.contractors as Contractor[]).map((c) => [c.id, c])),
    [data.contractors]
  );

  const notWorkedReasons = useMemo<{ code: string; label: string }[]>(() => {
    const list = data.settings?.vocabularies?.notWorkedReasons;
    return Array.isArray(list) && list.length > 0 ? list : DEFAULT_NOT_WORKED_REASONS;
  }, [data.settings?.vocabularies?.notWorkedReasons]);

  const reasonOptions = useMemo<DropdownOption[]>(
    () => notWorkedReasons.map((r) => ({ value: r.label, label: r.label })),
    [notWorkedReasons]
  );

  const maxDailyMinutes = Number(data.settings?.maxEquipmentDailyMinutes ?? 840);

  const evaluations = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateEquipmentLog>>();
    for (const eq of roster) {
      const draft = drafts[eq.id] ?? toDraft(undefined, eq);
      map.set(
        eq.id,
        evaluateEquipmentLog({
          log: {
            workState: draft.workState,
            breakMode: draft.breakMode,
            notWorkedReason: draft.notWorkedReason,
            startTime: draft.startTime || undefined,
            breakStart: draft.breakStart || undefined,
            breakEnd: draft.breakEnd || undefined,
            endTime: draft.endTime || undefined,
            allowOvernight: draft.allowOvernight,
            overrideReason: draft.overrideReason || undefined,
          },
          dayType: data.dayType,
          maxDailyMinutes,
        })
      );
    }
    return map;
  }, [roster, drafts, data.dayType, maxDailyMinutes]);

  const stats = useMemo(() => {
    let worked = 0;
    let notWorked = 0;
    let unset = 0;
    let warnings = 0;
    let totalNet = 0;
    for (const eq of roster) {
      const d = drafts[eq.id];
      const st = d?.workState ?? 'unset';
      if (st === 'worked' || st === 'standby') worked++;
      else if (isNonWorkingEquipmentState(st)) notWorked++;
      else unset++;
      const ev = evaluations.get(eq.id);
      if (ev) {
        totalNet += ev.netMinutes;
        if (ev.issues.length > 0) warnings++;
      }
    }
    return {
      total: roster.length,
      recorded: worked + notWorked,
      worked,
      notWorked,
      unset,
      warnings,
      totalNet,
    };
  }, [roster, drafts, evaluations]);

  const enqueueRowSave = useCallback(
    (equipment: EquipmentItem, nextDraft: LocalEqDraft) => {
      if (isClosed) return;
      const eqId = equipment.id;
      setSavingIds((prev) => new Set(prev).add(eqId));

      const prevPromise = rowQueuesRef.current.get(eqId) ?? Promise.resolve();
      const nextPromise = prevPromise
        .catch(() => {})
        .then(async () => {
          try {
            await apiRequest('/api/equipment-logs/upsert', {
              method: 'POST',
              body: {
                date: data.date,
                equipmentId: eqId,
                workState: nextDraft.workState,
                breakMode: nextDraft.breakMode,
                notWorkedReason: nextDraft.notWorkedReason || undefined,
                startTime: nextDraft.startTime || undefined,
                breakStart: nextDraft.breakMode === 'none' ? undefined : nextDraft.breakStart || undefined,
                breakEnd: nextDraft.breakMode === 'none' ? undefined : nextDraft.breakEnd || undefined,
                endTime: nextDraft.endTime || undefined,
                allowOvernight: nextDraft.allowOvernight,
                overrideReason: nextDraft.overrideReason || undefined,
                notes: nextDraft.notes || undefined,
              },
            });
          } catch (err) {
            onError(err);
            onRefresh();
          } finally {
            setSavingIds((prev) => {
              const s = new Set(prev);
              s.delete(eqId);
              return s;
            });
          }
        });

      rowQueuesRef.current.set(eqId, nextPromise);
    },
    [data.date, isClosed, onError, onRefresh]
  );

  const patchDraftAndSave = useCallback(
    (eq: EquipmentItem, patch: Partial<LocalEqDraft>, skipSaveIfCritical = true) => {
      if (isClosed) return;
      setDrafts((prev) => {
        const current = prev[eq.id] ?? toDraft(undefined, eq);
        const merged: LocalEqDraft = { ...current, ...patch };
        if (isNonWorkingEquipmentState(merged.workState) || merged.workState === 'unset') {
          merged.startTime = '';
          merged.breakStart = '';
          merged.breakEnd = '';
          merged.endTime = '';
        }
        if (merged.breakMode === 'none') {
          merged.breakStart = '';
          merged.breakEnd = '';
        }
        const evalCheck = evaluateEquipmentLog({
          log: {
            workState: merged.workState,
            breakMode: merged.breakMode,
            notWorkedReason: merged.notWorkedReason,
            startTime: merged.startTime || undefined,
            breakStart: merged.breakStart || undefined,
            breakEnd: merged.breakEnd || undefined,
            endTime: merged.endTime || undefined,
            allowOvernight: merged.allowOvernight,
            overrideReason: merged.overrideReason || undefined,
          },
          dayType: data.dayType,
          maxDailyMinutes,
        });
        if (skipSaveIfCritical && evalCheck.hasCriticalWithoutOverride) {
          const criticalIssue = evalCheck.issues.find((i) => i.level === 'critical');
          setOverrideModal({
            equipment: eq,
            reason: merged.overrideReason,
            message: criticalIssue?.message ?? 'تعارض في الأوقات يتطلب التصحيح أو التجاوز',
          });
        } else {
          enqueueRowSave(eq, merged);
        }
        return { ...prev, [eq.id]: merged };
      });
    },
    [isClosed, data.dayType, maxDailyMinutes, enqueueRowSave]
  );

  const handlePromoteTemp = async (eq: EquipmentItem) => {
    try {
      await apiRequest(`/api/equipment/${eq.id}`, {
        method: 'PATCH',
        body: {
          isDaily: true,
          isTemporary: false,
          temporaryDate: null,
          promoteEffectiveDate: data.date,
        },
      });
      onToast(`تم تثبيت «${eq.name}» في الأسطول اليومي الدائم`);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleUndoBulk = async () => {
    if (!undoToken) return;
    try {
      await apiRequest('/api/equipment-logs/undo', {
        method: 'POST',
        body: { undoToken },
      });
      setUndoToken(null);
      onToast('تم التراجع عن آخر إجراء جماعي للآليات');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleCopyYesterdayAll = async () => {
    try {
      const res = await apiRequest<{ undoToken?: string; summary?: { ok: number } }>(
        '/api/equipment-logs/bulk',
        {
          method: 'POST',
          body: {
            date: data.date,
            equipmentIds: selectedIds.size > 0 ? [...selectedIds] : roster.map((r) => r.id),
            action: 'copy_yesterday',
          },
        }
      );
      setUndoToken(res.undoToken ?? null);
      onToast(`تم نسخ بيانات اليوم السابق (${res.summary?.ok ?? 0} آلية)`);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const filteredRoster = useMemo(() => {
    const q = normalizeArabic(search);
    return roster.filter((eq) => {
      const draft = drafts[eq.id];
      const evalRes = evaluations.get(eq.id);
      if (filterMode === 'unset' && draft?.workState !== 'unset') return false;
      if (filterMode === 'warnings' && (!evalRes || evalRes.issues.length === 0)) return false;
      if (contractorFilter && eq.contractorId !== contractorFilter) return false;
      if (q) {
        const ctrName = eq.contractorId ? contractorMap.get(eq.contractorId)?.name ?? '' : '';
        const hay = normalizeArabic(`${eq.name} ${eq.code} ${eq.equipmentClass} ${ctrName}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [roster, drafts, evaluations, filterMode, contractorFilter, search, contractorMap]);

  // Group consecutively by contractorId/groupKey matching the exact form order
  const groupedSections = useMemo(() => {
    const groups: {
      groupKey: string;
      contractorName: string;
      items: { equipment: EquipmentItem; seqInGroup: number }[];
    }[] = [];
    const groupSeq = new Map<string, number>();

    for (const eq of filteredRoster) {
      const gKey = eq.groupKey ?? eq.contractorId ?? 'unassigned';
      const ctrName = eq.contractorId
        ? contractorMap.get(eq.contractorId)?.name ?? 'بدون مقاول'
        : 'آليات الشركة';
      const seq = (groupSeq.get(gKey) ?? 0) + 1;
      groupSeq.set(gKey, seq);

      const last = groups[groups.length - 1];
      if (last && last.groupKey === gKey) {
        last.items.push({ equipment: eq, seqInGroup: seq });
      } else {
        groups.push({
          groupKey: gKey,
          contractorName: ctrName,
          items: [{ equipment: eq, seqInGroup: seq }],
        });
      }
    }
    return groups;
  }, [filteredRoster, contractorMap]);

  const contractorFilterOptions = useMemo<DropdownOption[]>(
    () => [
      { value: '', label: 'جميع الجهات' },
      ...(data.contractors as Contractor[]).map((c) => ({
        value: c.id,
        label: c.name,
      })),
    ],
    [data.contractors]
  );

  const quickJumpOptions = useMemo<DropdownOption[]>(
    () =>
      roster.map((eq) => ({
        value: eq.id,
        label: eq.name,
        subtitle: `${contractorMap.get(eq.contractorId ?? '')?.name ?? 'بدون مقاول'}${eq.code ? ` · ${eq.code}` : ''}`,
      })),
    [roster, contractorMap]
  );

  const allVisibleSelected =
    filteredRoster.length > 0 && filteredRoster.every((eq) => selectedIds.has(eq.id));

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const eq of filteredRoster) next.delete(eq.id);
      } else {
        for (const eq of filteredRoster) next.add(eq.id);
      }
      return next;
    });
  };

  if (subTab === 'fleet') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedControl
            value={subTab}
            onChange={setSubTab}
            ariaLabel="عرض الآليات"
            options={[
              { id: 'daily', label: `التسجيل اليومي (${data.date})` },
              { id: 'fleet', label: 'إدارة الأسطول' },
            ]}
          />
          <Button variant="secondary" size="sm" onClick={() => setSubTab('daily')}>
            العودة لجدول اليوم
          </Button>
        </div>

        <FleetManagerView
          data={data}
          onRefresh={onRefresh}
          onError={onError}
          onToast={onToast}
          onOpenExtractedReview={onOpenExtractedReview}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header Bar: Sub-view toggle + Add New Equipment CTA */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <SegmentedControl
            value={subTab}
            onChange={setSubTab}
            ariaLabel="عرض الآليات"
            options={[
              { id: 'daily', label: `التسجيل اليومي (${data.date})` },
              { id: 'fleet', label: 'إدارة الأسطول' },
            ]}
          />
          {savingIds.size > 0 && (
            <Chip tone="info" dot>
              جاري حفظ <bdi className="font-mono">{savingIds.size}</bdi> سجل...
            </Chip>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={isClosed}
            onClick={handleCopyYesterdayAll}
          >
            نسخ من الأمس
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              setAddInitialName(undefined);
              setAddModalOpen(true);
            }}
          >
            <Plus className="w-4 h-4" />
            آلة جديدة
          </Button>
        </div>
      </div>

      {/* Closed Day Read-Only Banner */}
      {isClosed && (
        <div
          style={{ backgroundColor: 'var(--warning-soft)', borderColor: 'var(--line)', color: 'var(--warning)' }}
          className="squircle-md border p-3.5 flex items-center justify-between gap-3 text-[length:var(--text-footnote)] font-semibold"
        >
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              يوم <bdi className="font-mono">{data.date}</bdi> مغلق ومعتمد — الجدول في وضع القراءة فقط حفاظاً على اللقطة المعتمدة.
            </span>
          </div>
          <Chip tone="warning">مغلق</Chip>
        </div>
      )}

      {/* Undo Bulk Banner */}
      {undoToken && (
        <div
          style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--line)', color: 'var(--accent)' }}
          className="squircle-md border p-3 flex items-center justify-between gap-2 text-[length:var(--text-footnote)] font-semibold"
        >
          <span>تم تنفيذ التعديل الجماعي بنجاح — يمكنك التراجع الفوري إذا رغبت.</span>
          <Button size="sm" variant="primary" onClick={handleUndoBulk}>
            <RotateCcw className="w-3.5 h-3.5" />
            تراجع
          </Button>
        </div>
      )}

      {/* Progress & Live Metrics Bar */}
      <BentoCard className="p-3.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1.5 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[length:var(--text-callout)] font-semibold text-[color:var(--text)]">
                سُجّلت <bdi className="font-mono tabular-nums">{stats.recorded}</bdi> من{' '}
                <bdi className="font-mono tabular-nums">{stats.total}</bdi> آلية
              </span>
              <span className="font-mono tabular-nums text-[length:var(--text-footnote)] font-semibold text-[color:var(--accent)]">
                الصافي الإجمالي: {formatDuration(stats.totalNet)}
              </span>
            </div>
            <div
              style={{ backgroundColor: 'var(--surface-3)' }}
              className="w-full h-2 rounded-full overflow-hidden"
            >
              <div
                style={{
                  backgroundColor: stats.unset === 0 && stats.total > 0 ? 'var(--success)' : 'var(--accent-solid)',
                  width: `${stats.total > 0 ? Math.round((stats.recorded / stats.total) * 100) : 0}%`,
                }}
                className="h-full transition-all duration-300"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <Chip tone="success" dot>
              عملت: <bdi className="font-mono">{stats.worked}</bdi>
            </Chip>
            <Chip tone="neutral">
              لم تعمل: <bdi className="font-mono">{stats.notWorked}</bdi>
            </Chip>
            <Chip tone={stats.unset > 0 ? 'warning' : 'neutral'}>
              لم يُسجَّل: <bdi className="font-mono">{stats.unset}</bdi>
            </Chip>
            {stats.warnings > 0 && (
              <Chip tone="danger" dot>
                تنبيهات: <bdi className="font-mono">{stats.warnings}</bdi>
              </Chip>
            )}
          </div>
        </div>
      </BentoCard>

      {/* Filter + Bulk Action Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-center">
        <div className="lg:col-span-4">
          <SegmentedControl
            value={filterMode}
            onChange={setFilterMode}
            ariaLabel="تصفية الآليات"
            options={[
              { id: 'all', label: `الكل (${stats.total})` },
              { id: 'unset', label: `غير المسجَّلة (${stats.unset})` },
              { id: 'warnings', label: `تحذيرات (${stats.warnings})` },
            ]}
          />
        </div>
        <div className="lg:col-span-3">
          <Combobox
            placeholder="جميع الجهات"
            value={contractorFilter}
            onChange={setContractorFilter}
            options={contractorFilterOptions}
          />
        </div>
        <div className="lg:col-span-3">
          <div className="flex items-center gap-1.5">
            <div className="flex-1">
              <Input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                leadingIcon={<Search className="w-4 h-4" />}
                placeholder="بحث أو إضافة آلية..."
              />
            </div>
            {search.trim().length >= 2 && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setAddInitialName(search.trim());
                  setAddModalOpen(true);
                }}
              >
                <Plus className="w-3.5 h-3.5" />
                إضافة
              </Button>
            )}
          </div>
        </div>
        <div className="lg:col-span-2 flex justify-end">
          <Button
            size="sm"
            variant={selectedIds.size > 0 ? 'primary' : 'secondary'}
            disabled={isClosed || selectedIds.size === 0}
            onClick={() => setBulkOpen(true)}
            className="w-full"
          >
            إجراء جماعي ({selectedIds.size})
          </Button>
        </div>
      </div>

      {/* Quick Inline Create via Combobox when searching */}
      {!isClosed && (
        <div className="hidden lg:flex items-center justify-between gap-2 text-[length:var(--text-caption)] text-[color:var(--text-3)]">
          <span>
            انقر على أي خلية وقت واكتب مباشرة مثل <bdi className="font-mono">0730</bdi> أو{' '}
            <bdi className="font-mono">7:50</bdi> واضغط <bdi className="font-mono">Enter</bdi> للحفظ التلقائي.
          </span>
          <div className="w-64">
            <Combobox
              placeholder="انتقال سريع لآلية أو + إنشاء..."
              value=""
              onChange={(eqId) => {
                const eq = roster.find((r) => r.id === eqId);
                if (eq) setSearch(eq.name);
              }}
              options={quickJumpOptions}
              onCreateOption={(newEqName) => {
                setAddInitialName(newEqName);
                setAddModalOpen(true);
              }}
            />
          </div>
        </div>
      )}

      {/* Desktop High-Density Table (Sticky Header + Sticky Machine Column) */}
      {filteredRoster.length === 0 ? (
        <EmptyState
          title="لا توجد آليات مطابقة للتصفية الحالية"
          subtitle="جرّب تغيير الفلتر أو أضف آلية جديدة."
          icon={<Truck className="w-5 h-5" />}
        />
      ) : (
        <>
          <div
            style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--line)' }}
            className="hidden md:block squircle-lg border overflow-hidden"
          >
            <div className="overflow-x-auto max-h-[68vh]">
              <table className="w-full text-start border-collapse text-[length:var(--text-footnote)]">
                <thead
                  style={{
                    backgroundColor: 'var(--surface-2)',
                    borderColor: 'var(--line)',
                    zIndex: 'var(--z-sticky)' as unknown as number,
                  }}
                  className="sticky top-0 border-b text-[color:var(--text-2)]"
                >
                  <tr className="h-[38px]">
                    <th className="px-2 w-8 text-center">
                      <input
                        type="checkbox"
                        aria-label="تحديد جميع الآليات الظاهرة"
                        checked={allVisibleSelected}
                        disabled={isClosed}
                        onChange={toggleSelectAllVisible}
                      />
                    </th>
                    <th className="px-2 w-12 text-center font-semibold">التسلسل</th>
                    <th
                      style={{ backgroundColor: 'var(--surface-2)', zIndex: 'var(--z-sticky)' as unknown as number }}
                      className="sticky start-0 px-2.5 min-w-[160px] text-start font-semibold border-e border-[color:var(--line)]"
                    >
                      الالية
                    </th>
                    <th className="px-2 min-w-[125px] text-start font-semibold">الحالة</th>
                    <th className="px-2 w-[96px] text-center font-semibold">دخول</th>
                    <th className="px-2 min-w-[110px] text-center font-semibold">استراحة (من)</th>
                    <th className="px-2 min-w-[110px] text-center font-semibold">استراحة (إلى)</th>
                    <th className="px-2 w-[96px] text-center font-semibold">خروج</th>
                    <th className="px-2 w-[78px] text-center font-semibold">الصافي</th>
                    <th className="px-2 min-w-[130px] text-start font-semibold">ملاحظات / إجراء</th>
                  </tr>
                </thead>
                <tbody>
                  {groupedSections.map((group) => (
                    <React.Fragment key={group.groupKey}>
                      {/* Contractor Section Header Banner matching image */}
                      <tr
                        style={{
                          backgroundColor: 'var(--surface-3)',
                          borderColor: 'var(--line)',
                        }}
                        className="border-y h-[32px]"
                      >
                        <td colSpan={10} className="px-3 font-semibold text-[color:var(--text)]">
                          <div className="flex items-center justify-between gap-2">
                            <span>{group.contractorName}</span>
                            <span className="text-[length:var(--text-caption)] font-normal text-[color:var(--text-3)] tabular-nums">
                              ({group.items.length} آلية)
                            </span>
                          </div>
                        </td>
                      </tr>

                      {group.items.map(({ equipment: eq, seqInGroup }, rowIdx) => {
                        const draft = drafts[eq.id] ?? toDraft(undefined, eq);
                        const ev = evaluations.get(eq.id);
                        const isWorking = draft.workState === 'worked' || draft.workState === 'standby';
                        const isNonWork = isNonWorkingEquipmentState(draft.workState);
                        const hasCritical = Boolean(ev?.issues.some((i) => i.level === 'critical'));
                        const hasWarning = Boolean(ev?.issues.length);
                        const breakDisabled = !isWorking || draft.breakMode === 'none';

                        return (
                          <tr
                            key={eq.id}
                            style={{
                              borderColor: 'var(--line)',
                              backgroundColor: hasCritical
                                ? 'var(--danger-soft)'
                                : draft.workState === 'unset'
                                ? 'transparent'
                                : 'var(--surface)',
                            }}
                            className="border-b h-[42px] hover:bg-[color:var(--surface-hover)] transition-colors"
                          >
                            <td className="px-2 text-center">
                              <input
                                type="checkbox"
                                aria-label={`تحديد ${eq.name}`}
                                checked={selectedIds.has(eq.id)}
                                disabled={isClosed}
                                onChange={() =>
                                  setSelectedIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(eq.id)) next.delete(eq.id);
                                    else next.add(eq.id);
                                    return next;
                                  })
                                }
                              />
                            </td>

                            <td className="px-2 text-center font-mono tabular-nums text-[color:var(--text-2)]">
                              {seqInGroup}
                            </td>

                            {/* Sticky machine column */}
                            <td
                              style={{
                                backgroundColor: hasCritical ? 'var(--danger-soft)' : 'var(--surface)',
                                zIndex: 'var(--z-base)' as unknown as number,
                              }}
                              className="sticky start-0 px-2.5 border-e border-[color:var(--line)]"
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="min-w-0">
                                  <span className="font-medium text-[color:var(--text)] truncate block">
                                    {eq.name}
                                  </span>
                                  {eq.code && (
                                    <bdi className="font-mono text-[11px] text-[color:var(--text-3)]">
                                      {eq.code}
                                    </bdi>
                                  )}
                                </div>
                                {eq.isTemporary && (
                                  <div className="flex items-center gap-1 shrink-0">
                                    <Chip tone="warning">طارئة</Chip>
                                    {!isClosed && (
                                      <button
                                        type="button"
                                        title="تثبيت الآلية في الأسطول اليومي"
                                        onClick={() => handlePromoteTemp(eq)}
                                        style={{ color: 'var(--accent)' }}
                                        className="text-[11px] underline hover:opacity-80"
                                      >
                                        تثبيت
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </td>

                            {/* State */}
                            <td className="px-1.5">
                              <Select
                                ariaLabel={`حالة ${eq.name}`}
                                disabled={isClosed}
                                value={draft.workState}
                                onChange={(val) => {
                                  const nextState = val as EquipmentWorkState;
                                  const patch: Partial<LocalEqDraft> = { workState: nextState };
                                  if (nextState === 'worked' && !draft.startTime) {
                                    patch.startTime = data.shift.start || '07:00';
                                  }
                                  if (nextState === 'not_worked' && !draft.notWorkedReason) {
                                    patch.notWorkedReason = notWorkedReasons[0]?.label ?? 'عطل';
                                  }
                                  patchDraftAndSave(eq, patch);
                                }}
                                options={[
                                  { value: 'unset', label: 'لم يُسجَّل' },
                                  { value: 'worked', label: 'عملت' },
                                  { value: 'not_worked', label: 'لم تعمل' },
                                  { value: 'standby', label: 'انتظار' },
                                ]}
                              />
                            </td>

                            {/* Entry Time */}
                            <td className="px-1.5">
                              <InlineTimeInput
                                value={draft.startTime}
                                disabled={isClosed || !isWorking}
                                ariaLabel={`دخول ${eq.name}`}
                                dataField="startTime"
                                rowIndex={rowIdx}
                                onCommit={(hhmm) => patchDraftAndSave(eq, { startTime: hhmm })}
                                onOpenModal={() =>
                                  setTimePicker({
                                    open: true,
                                    equipmentId: eq.id,
                                    field: 'startTime',
                                    title: `${eq.name} — وقت الدخول`,
                                    initialValue: draft.startTime || data.shift.start,
                                  })
                                }
                              />
                            </td>

                            {/* Break Start OR Not-Worked Reason */}
                            {isNonWork ? (
                              <td colSpan={2} className="px-1.5">
                                <Combobox
                                  ariaLabel={`سبب عدم عمل ${eq.name}`}
                                  disabled={isClosed}
                                  placeholder="اختر السبب..."
                                  value={draft.notWorkedReason}
                                  onChange={(val) => patchDraftAndSave(eq, { notWorkedReason: val })}
                                  options={reasonOptions}
                                  onCreateOption={(newReason) =>
                                    patchDraftAndSave(eq, { notWorkedReason: newReason })
                                  }
                                  createLabel="إضافة سبب"
                                />
                              </td>
                            ) : (
                              <>
                                <td className="px-1.5">
                                  <div className="flex items-center gap-1">
                                    <InlineTimeInput
                                      value={draft.breakStart}
                                      disabled={isClosed || breakDisabled}
                                      ariaLabel={`بداية استراحة ${eq.name}`}
                                      dataField="breakStart"
                                      rowIndex={rowIdx}
                                      onCommit={(hhmm) => patchDraftAndSave(eq, { breakStart: hhmm })}
                                      onOpenModal={() =>
                                        setTimePicker({
                                          open: true,
                                          equipmentId: eq.id,
                                          field: 'breakStart',
                                          title: `${eq.name} — بداية الاستراحة`,
                                          initialValue: draft.breakStart || data.shift.lunchStart || '12:00',
                                          minAllowed: draft.startTime || undefined,
                                        })
                                      }
                                    />
                                  </div>
                                </td>
                                <td className="px-1.5">
                                  <div className="flex items-center gap-1">
                                    <InlineTimeInput
                                      value={draft.breakEnd}
                                      disabled={isClosed || breakDisabled}
                                      ariaLabel={`نهاية استراحة ${eq.name}`}
                                      dataField="breakEnd"
                                      rowIndex={rowIdx}
                                      onCommit={(hhmm) => patchDraftAndSave(eq, { breakEnd: hhmm })}
                                      onOpenModal={() =>
                                        setTimePicker({
                                          open: true,
                                          equipmentId: eq.id,
                                          field: 'breakEnd',
                                          title: `${eq.name} — نهاية الاستراحة`,
                                          initialValue: draft.breakEnd || data.shift.lunchEnd || '13:00',
                                          minAllowed: draft.breakStart || draft.startTime || undefined,
                                        })
                                      }
                                    />
                                    <button
                                      type="button"
                                      disabled={isClosed || !isWorking}
                                      title="عملت خلال الاستراحة (دون خصم)"
                                      onClick={() =>
                                        patchDraftAndSave(eq, {
                                          breakMode: draft.breakMode === 'none' ? 'taken' : 'none',
                                        })
                                      }
                                      style={
                                        draft.breakMode === 'none'
                                          ? {
                                              backgroundColor: 'var(--accent-soft)',
                                              color: 'var(--accent)',
                                              borderColor: 'var(--accent-solid)',
                                            }
                                          : {
                                              backgroundColor: 'var(--surface-2)',
                                              color: 'var(--text-3)',
                                              borderColor: 'var(--line)',
                                            }
                                      }
                                      className="h-[30px] px-1.5 rounded border text-[11px] whitespace-nowrap disabled:opacity-40"
                                    >
                                      {draft.breakMode === 'none' ? 'بلا استراحة' : 'خصم'}
                                    </button>
                                  </div>
                                </td>
                              </>
                            )}

                            {/* Exit Time */}
                            <td className="px-1.5">
                              <div className="flex items-center gap-1">
                                <InlineTimeInput
                                  value={draft.endTime}
                                  disabled={isClosed || !isWorking}
                                  ariaLabel={`خروج ${eq.name}`}
                                  dataField="endTime"
                                  rowIndex={rowIdx}
                                  onCommit={(hhmm) => patchDraftAndSave(eq, { endTime: hhmm })}
                                  onOpenModal={() =>
                                    setTimePicker({
                                      open: true,
                                      equipmentId: eq.id,
                                      field: 'endTime',
                                      title: `${eq.name} — وقت الخروج`,
                                      initialValue: draft.endTime || data.shift.end || '16:00',
                                      minAllowed: draft.allowOvernight ? undefined : draft.startTime || undefined,
                                    })
                                  }
                                />
                                {isWorking && (
                                  <button
                                    type="button"
                                    disabled={isClosed}
                                    title="تفعيل العمل الليلي عبر منتصف الليل"
                                    aria-label={`عمل ليلي ${eq.name}`}
                                    onClick={() =>
                                      patchDraftAndSave(eq, { allowOvernight: !draft.allowOvernight })
                                    }
                                    style={
                                      draft.allowOvernight
                                        ? {
                                            backgroundColor: 'var(--info-soft)',
                                            color: 'var(--info)',
                                            borderColor: 'var(--info)',
                                          }
                                        : {
                                            backgroundColor: 'var(--surface-2)',
                                            color: 'var(--text-3)',
                                            borderColor: 'var(--line)',
                                          }
                                    }
                                    className="h-[30px] w-[26px] rounded border flex items-center justify-center shrink-0"
                                  >
                                    <Moon className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </td>

                            {/* Net Hours */}
                            <td className="px-2 text-center font-mono tabular-nums font-semibold">
                              <span
                                style={{
                                  color: hasCritical
                                    ? 'var(--danger)'
                                    : (ev?.netMinutes ?? 0) > 0
                                    ? 'var(--text)'
                                    : 'var(--text-3)',
                                }}
                              >
                                {(ev?.netMinutes ?? 0) > 0
                                  ? formatDuration(ev!.netMinutes)
                                  : isWorking
                                  ? '0 د'
                                  : '—'}
                              </span>
                            </td>

                            {/* Notes & Validation Indicator */}
                            <td className="px-2">
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  disabled={isClosed}
                                  aria-label={`ملاحظات ${eq.name}`}
                                  defaultValue={draft.notes}
                                  placeholder="ملاحظة..."
                                  onBlur={(e) => {
                                    if (e.target.value !== draft.notes) {
                                      patchDraftAndSave(eq, { notes: e.target.value });
                                    }
                                  }}
                                  style={{
                                    backgroundColor: 'var(--surface-2)',
                                    borderColor: 'var(--line)',
                                  }}
                                  className="squircle-sm border h-[30px] w-full min-w-[90px] px-2 text-[length:var(--text-caption)] text-[color:var(--text)] focus:outline-none disabled:opacity-45"
                                />
                                {hasWarning && (
                                  <button
                                    type="button"
                                    title={ev!.issues.map((i) => i.message).join(' · ')}
                                    onClick={() =>
                                      setOverrideModal({
                                        equipment: eq,
                                        reason: draft.overrideReason,
                                        message: ev!.issues.map((i) => i.message).join(' · '),
                                      })
                                    }
                                    style={{
                                      color: hasCritical ? 'var(--danger)' : 'var(--warning)',
                                    }}
                                    className="shrink-0 p-1 rounded hover:bg-[color:var(--surface-3)]"
                                    aria-label={`تنبيهات ${eq.name}`}
                                  >
                                    <AlertTriangle className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Compact Expandable Cards (Zero Horizontal Scroll) */}
          <div className="md:hidden space-y-4">
            {groupedSections.map((group) => (
              <div key={group.groupKey} className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-[length:var(--text-footnote)] font-semibold text-[color:var(--text-2)]">
                    {group.contractorName}
                  </h3>
                  <Chip tone="neutral">{group.items.length} آلية</Chip>
                </div>

                {group.items.map(({ equipment: eq, seqInGroup }) => {
                  const draft = drafts[eq.id] ?? toDraft(undefined, eq);
                  const ev = evaluations.get(eq.id);
                  const isWorking = draft.workState === 'worked' || draft.workState === 'standby';
                  const isExpanded = expandedRowIds.has(eq.id);

                  return (
                    <div
                      key={eq.id}
                      style={{
                        backgroundColor: 'var(--surface)',
                        borderColor: ev?.hasCriticalWithoutOverride ? 'var(--danger)' : 'var(--line)',
                      }}
                      className="squircle-md border p-3 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                            {seqInGroup}.
                          </span>
                          <span className="font-semibold text-[color:var(--text)] truncate">
                            {eq.name}
                          </span>
                          {eq.isTemporary && <Chip tone="warning">طارئة</Chip>}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono tabular-nums text-[length:var(--text-footnote)] font-semibold">
                            {(ev?.netMinutes ?? 0) > 0 ? formatDuration(ev!.netMinutes) : '—'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRowIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(eq.id)) next.delete(eq.id);
                                else next.add(eq.id);
                                return next;
                              })
                            }
                            className="p-1 text-[color:var(--text-3)]"
                            aria-label={`توسيع بطاقة ${eq.name}`}
                          >
                            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        <Button
                          size="sm"
                          disabled={isClosed}
                          variant={draft.workState === 'worked' ? 'primary' : 'secondary'}
                          onClick={() =>
                            patchDraftAndSave(eq, {
                              workState: 'worked',
                              startTime: draft.startTime || data.shift.start || '07:00',
                            })
                          }
                        >
                          عملت
                        </Button>
                        <Button
                          size="sm"
                          disabled={isClosed}
                          variant={isNonWorkingEquipmentState(draft.workState) ? 'destructive' : 'secondary'}
                          onClick={() =>
                            patchDraftAndSave(eq, {
                              workState: 'not_worked',
                              notWorkedReason: draft.notWorkedReason || notWorkedReasons[0]?.label || 'عطل',
                            })
                          }
                        >
                          لم تعمل
                        </Button>
                        <Button
                          size="sm"
                          disabled={isClosed || !isWorking}
                          variant="secondary"
                          onClick={() =>
                            setTimePicker({
                              open: true,
                              equipmentId: eq.id,
                              field: 'startTime',
                              title: `${eq.name} — وقت الدخول`,
                              initialValue: draft.startTime || data.shift.start,
                            })
                          }
                        >
                          <bdi className="font-mono">
                            {draft.startTime || '--:--'} - {draft.endTime || '--:--'}
                          </bdi>
                        </Button>
                      </div>

                      {(isExpanded || ev?.hasCriticalWithoutOverride) && (
                        <div
                          style={{ borderColor: 'var(--line)' }}
                          className="pt-2.5 border-t space-y-2.5"
                        >
                          {isWorking ? (
                            <div className="grid grid-cols-2 gap-2">
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={isClosed}
                                onClick={() =>
                                  setTimePicker({
                                    open: true,
                                    equipmentId: eq.id,
                                    field: 'startTime',
                                    title: `${eq.name} — دخول`,
                                    initialValue: draft.startTime,
                                  })
                                }
                              >
                                دخول: <bdi className="font-mono">{draft.startTime || '--:--'}</bdi>
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={isClosed}
                                onClick={() =>
                                  setTimePicker({
                                    open: true,
                                    equipmentId: eq.id,
                                    field: 'endTime',
                                    title: `${eq.name} — خروج`,
                                    initialValue: draft.endTime,
                                  })
                                }
                              >
                                خروج: <bdi className="font-mono">{draft.endTime || '--:--'}</bdi>
                              </Button>
                              <Button
                                size="sm"
                                variant={draft.breakMode === 'none' ? 'primary' : 'secondary'}
                                disabled={isClosed}
                                onClick={() =>
                                  patchDraftAndSave(eq, {
                                    breakMode: draft.breakMode === 'none' ? 'taken' : 'none',
                                  })
                                }
                              >
                                {draft.breakMode === 'none' ? 'عملت بالاستراحة' : 'خصم الاستراحة'}
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={isClosed || draft.breakMode === 'none'}
                                onClick={() =>
                                  setTimePicker({
                                    open: true,
                                    equipmentId: eq.id,
                                    field: 'breakStart',
                                    title: `${eq.name} — بدء الاستراحة`,
                                    initialValue: draft.breakStart || '12:00',
                                  })
                                }
                              >
                                استراحة: <bdi className="font-mono">{draft.breakStart || '--:--'}</bdi>
                              </Button>
                            </div>
                          ) : isNonWorkingEquipmentState(draft.workState) ? (
                            <Combobox
                              label="السبب"
                              disabled={isClosed}
                              value={draft.notWorkedReason}
                              onChange={(val) => patchDraftAndSave(eq, { notWorkedReason: val })}
                              options={reasonOptions}
                              onCreateOption={(val) => patchDraftAndSave(eq, { notWorkedReason: val })}
                            />
                          ) : null}

                          <Input
                            label="ملاحظات"
                            disabled={isClosed}
                            defaultValue={draft.notes}
                            onBlur={(e) => {
                              if (e.target.value !== draft.notes) {
                                patchDraftAndSave(eq, { notes: e.target.value });
                              }
                            }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </>
      )}

      {/* Time Picker Modal */}
      <TimeModal
        open={timePicker.open}
        title={timePicker.title}
        initialValue={timePicker.initialValue}
        minAllowed={timePicker.minAllowed}
        onSelect={(t) => {
          const eq = roster.find((r) => r.id === timePicker.equipmentId);
          if (eq) patchDraftAndSave(eq, { [timePicker.field]: t });
        }}
        onClear={() => {
          const eq = roster.find((r) => r.id === timePicker.equipmentId);
          if (eq) patchDraftAndSave(eq, { [timePicker.field]: '' });
        }}
        onClose={() => setTimePicker((prev) => ({ ...prev, open: false }))}
      />

      {/* Critical Issue / Documented Override Modal */}
      <SheetOrDialog
        open={Boolean(overrideModal)}
        onOpenChange={(next) => !next && setOverrideModal(null)}
        title={`ملاحظة وتجاوز — ${overrideModal?.equipment.name ?? ''}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOverrideModal(null)}>
              إغلاق والتعديل يدوياً
            </Button>
            <Button
              variant="primary"
              disabled={!overrideModal?.reason.trim()}
              onClick={() => {
                if (!overrideModal) return;
                patchDraftAndSave(
                  overrideModal.equipment,
                  { overrideReason: overrideModal.reason.trim() },
                  false
                );
                setOverrideModal(null);
                onToast('تم توثيق سبب التجاوز وحفظ السجل');
              }}
            >
              حفظ مع التجاوز الموثق
            </Button>
          </>
        }
      >
        {overrideModal && (
          <div className="space-y-3">
            <div
              style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)', borderColor: 'var(--line)' }}
              className="squircle-md border p-3 text-[length:var(--text-footnote)] flex items-start gap-2"
            >
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{overrideModal.message}</span>
            </div>
            <Input
              label="سبب التجاوز الموثق (في حال تعمُّد الإبقاء على هذا التوقيت)"
              value={overrideModal.reason}
              onChange={(e) =>
                setOverrideModal((prev) => (prev ? { ...prev, reason: e.target.value } : prev))
              }
              placeholder="مثال: مناوبة ليلية أو إدخال تصحيحي"
            />
          </div>
        )}
      </SheetOrDialog>

      {/* Add Equipment Modal */}
      <EquipmentFormModal
        open={addModalOpen}
        mode="create"
        date={data.date}
        data={data}
        initialName={addInitialName}
        onClose={() => setAddModalOpen(false)}
        onSaved={onRefresh}
        onError={onError}
        onToast={onToast}
      />

      {/* Bulk Action Modal */}
      <BulkEquipmentActionModal
        open={bulkOpen}
        date={data.date}
        selectedEquipments={roster.filter((r) => selectedIds.has(r.id))}
        reasons={notWorkedReasons}
        defaultShift={data.shift}
        onClose={() => setBulkOpen(false)}
        onApplied={(token) => {
          if (token) setUndoToken(token);
          onRefresh();
        }}
        onError={onError}
        onToast={onToast}
      />
    </div>
  );
};

/* ============================================================================
 * Reports View: Equipment Daily Form Report + Period Report + Archive Diff + Operational Hours Summary + Daily Roster
 * ============================================================================ */
export const ReportsView: React.FC<{
  data: BootstrapData;
  onRefresh: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
}> = ({ data, onRefresh, onError, onToast }) => {
  const [preview, setPreview] = useState<{
    model: DayReportModel;
    invariants: { ok: boolean; errors: string[] };
  } | null>(null);
  const [eqPreview, setEqPreview] = useState<{
    model: EquipmentDailyReportModel;
    invariants: { ok: boolean; errors: string[] };
  } | null>(null);
  const [verifyBanner, setVerifyBanner] = useState<{
    verified: boolean;
    rowCount: number;
    fingerprint: string;
  } | null>(null);

  // Equipment Period Report state
  const [eqFromDate, setEqFromDate] = useState<string>(`${data.date.slice(0, 7)}-01`);
  const [eqToDate, setEqToDate] = useState<string>(data.date);
  const [eqFilterIds, setEqFilterIds] = useState<string[]>([]);
  const [eqFilterCtrIds, setEqFilterCtrIds] = useState<string[]>([]);
  const [eqFilterTypes, setEqFilterTypes] = useState<string[]>([]);
  const [eqPeriod, setEqPeriod] = useState<EquipmentPeriodReportResult | null>(null);
  const [eqPeriodLoading, setEqPeriodLoading] = useState(false);

  // Archive Version Compare state
  const [compareAId, setCompareAId] = useState('');
  const [compareBId, setCompareBId] = useState('');
  const [compareResult, setCompareResult] = useState<{
    a: { id: string; title: string; fingerprint: string };
    b: { id: string; title: string; fingerprint: string };
    diffs: { equipmentId: string; equipmentName: string; field: string; before: string; after: string }[];
  } | null>(null);

  // Operational Hours Summary ("ملخص الحضور والساعات") state
  const [scopeType, setScopeType] = useState<HoursSummaryScopeType>('project');
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [fromDate, setFromDate] = useState<string>(`${data.date.slice(0, 7)}-01`);
  const [toDate, setToDate] = useState<string>(data.date);
  const [summary, setSummary] = useState<HoursSummaryResult | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [showEmptyGroups, setShowEmptyGroups] = useState<boolean>(
    Boolean(data.settings?.showEmptyGroupsInReport)
  );

  useEffect(() => {
    setFromDate(`${data.date.slice(0, 7)}-01`);
    setToDate(data.date);
    setEqFromDate(`${data.date.slice(0, 7)}-01`);
    setEqToDate(data.date);
  }, [data.date]);

  useEffect(() => {
    setShowEmptyGroups(Boolean(data.settings?.showEmptyGroupsInReport));
  }, [data.settings?.showEmptyGroupsInReport]);

  useEffect(() => {
    apiRequest<{ model: DayReportModel; invariants: { ok: boolean; errors: string[] } }>(
      `/api/reports/daily-roster/preview?date=${data.date}&showEmptyGroups=${showEmptyGroups}`
    )
      .then(setPreview)
      .catch(() => {});

    apiRequest<{ model: EquipmentDailyReportModel; invariants: { ok: boolean; errors: string[] } }>(
      `/api/equipment-reports/daily/preview?date=${data.date}`
    )
      .then((res) => {
        if (res?.model) setEqPreview(res);
      })
      .catch(() => {});
  }, [data.date, data.attendance.length, data.equipmentLogs.length, showEmptyGroups]);

  const activeEqModel: EquipmentDailyReportModel | null =
    eqPreview?.model ?? data.equipmentReportPreview ?? null;

  const targetOptions = useMemo<DropdownOption[]>(() => {
    if (scopeType === 'worker') {
      return data.workers.map((w) => ({
        value: w.id,
        label: w.fullName,
        subtitle: `${w.employeeNo} · ${w.trade}`,
      }));
    }
    if (scopeType === 'group') {
      return data.groups.map((g) => ({
        value: g.id,
        label: g.name,
        subtitle: g.kind,
      }));
    }
    if (scopeType === 'contractor') {
      return data.contractors.map((c) => ({
        value: c.id,
        label: c.name,
        subtitle: c.classification || undefined,
      }));
    }
    if (scopeType === 'equipment') {
      return data.equipment.map((eq) => ({
        value: eq.id,
        label: eq.name,
        subtitle: eq.code,
      }));
    }
    if (scopeType === 'area') {
      return data.workAreas.map((a) => ({
        value: a.id,
        label: a.name,
        subtitle: a.code,
      }));
    }
    return [];
  }, [scopeType, data.workers, data.groups, data.contractors, data.equipment, data.workAreas]);

  const equipmentFilterOptions = useMemo<DropdownOption[]>(
    () =>
      data.equipment.map((e: EquipmentItem) => ({
        value: e.id,
        label: e.name,
        subtitle: data.contractors.find((c) => c.id === e.contractorId)?.name,
      })),
    [data.equipment, data.contractors]
  );

  const contractorFilterOptions = useMemo<DropdownOption[]>(
    () => data.contractors.map((c: Contractor) => ({ value: c.id, label: c.name })),
    [data.contractors]
  );

  const typeFilterOptions = useMemo<DropdownOption[]>(() => {
    const types = Array.from(new Set(data.equipment.map((e: EquipmentItem) => e.equipmentClass).filter(Boolean)));
    return types.map((t) => ({ value: t, label: t }));
  }, [data.equipment]);

  const loadHoursSummary = useCallback(async () => {
    setSummaryLoading(true);
    try {
      const res = await apiRequest<HoursSummaryResult>('/api/hours-summary/preview', {
        method: 'POST',
        body: {
          type: scopeType,
          targetIds: scopeType === 'project' ? [] : targetIds,
          from: fromDate,
          to: toDate,
        },
      });
      setSummary(res);
    } catch (err) {
      onError(err);
    } finally {
      setSummaryLoading(false);
    }
  }, [scopeType, targetIds, fromDate, toDate, onError]);

  useEffect(() => {
    loadHoursSummary();
  }, [scopeType, fromDate, toDate]);

  const loadEquipmentPeriod = useCallback(async () => {
    setEqPeriodLoading(true);
    try {
      const res = await apiRequest<EquipmentPeriodReportResult>('/api/equipment-reports/period/preview', {
        method: 'POST',
        body: {
          from: eqFromDate,
          to: eqToDate,
          equipmentIds: eqFilterIds,
          contractorIds: eqFilterCtrIds,
          types: eqFilterTypes,
        },
      });
      setEqPeriod(res);
    } catch (err) {
      onError(err);
    } finally {
      setEqPeriodLoading(false);
    }
  }, [eqFromDate, eqToDate, eqFilterIds, eqFilterCtrIds, eqFilterTypes, onError]);

  const handleExportEquipmentDaily = async (format: 'xlsx' | 'pdf') => {
    try {
      const res = await apiRequest<{
        fileName: string;
        base64: string;
        verification: { verified: boolean; rowCount: number; fingerprint: string; errors: string[] };
      }>('/api/equipment-reports/daily/export', {
        method: 'POST',
        body: { date: data.date, format },
      });
      setVerifyBanner(res.verification);
      downloadBase64File(res.fileName, res.base64);
      onToast(
        `تم تصدير تقرير الآليات (${format.toUpperCase()}) والتحقق من ${res.verification.rowCount} آلية ✓`
      );
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleExportEquipmentPeriod = async () => {
    try {
      const res = await apiRequest<{
        fileName: string;
        base64: string;
        verification: { verified: boolean; rowCount: number; fingerprint: string };
      }>('/api/equipment-reports/period/export', {
        method: 'POST',
        body: {
          from: eqFromDate,
          to: eqToDate,
          equipmentIds: eqFilterIds,
          contractorIds: eqFilterCtrIds,
          types: eqFilterTypes,
        },
      });
      setVerifyBanner(res.verification);
      downloadBase64File(res.fileName, res.base64);
      onToast(`تم تصدير تقرير فترة الآليات والتحقق منه ✓ (${res.verification.rowCount} سجل)`);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleDownloadArchived = async (archiveId: string) => {
    try {
      const res = await apiRequest<{ fileName: string; base64: string }>(
        `/api/equipment-reports/archive/${archiveId}/download`
      );
      if (!res.base64) {
        onToast('هذه النسخة لا تحتوي على ملف مخزن');
        return;
      }
      downloadBase64File(res.fileName, res.base64);
      onToast(`تم تنزيل النسخة المؤرشفة ${res.fileName}`);
    } catch (err) {
      onError(err);
    }
  };

  const handleCompareArchive = async () => {
    if (!compareAId || !compareBId || compareAId === compareBId) return;
    try {
      const res = await apiRequest<NonNullable<typeof compareResult>>(
        `/api/equipment-reports/archive/compare?a=${compareAId}&b=${compareBId}`
      );
      setCompareResult(res);
    } catch (err) {
      onError(err);
    }
  };

  const handleExportSummaryExcel = async () => {
    try {
      const res = await apiRequest<{
        fileName: string;
        base64: string;
        verification: { verified: boolean; rowCount: number; fingerprint: string; errors: string[] };
      }>('/api/hours-summary/export', {
        method: 'POST',
        body: {
          type: scopeType,
          targetIds: scopeType === 'project' ? [] : targetIds,
          from: fromDate,
          to: toDate,
        },
      });
      setVerifyBanner(res.verification);
      downloadBase64File(res.fileName, res.base64);
      onToast(`تم تصدير ملخص الحضور والساعات والتحقق منه ✓ (${res.verification.rowCount} صف)`);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleExport = async (kind: 'daily_roster' | 'equipment_timesheet') => {
    try {
      const res = await apiRequest<{
        fileName: string;
        base64: string;
        verification: { verified: boolean; rowCount: number; fingerprint: string; errors: string[] };
      }>('/api/reports/export', {
        method: 'POST',
        body: { kind, date: data.date, showEmptyGroups },
      });
      setVerifyBanner(res.verification);
      downloadBase64File(res.fileName, res.base64);
      onToast(`تم التحقق من التقرير ✓ — ${res.verification.rowCount} صفاً`);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const comparableArchiveOptions = useMemo<DropdownOption[]>(
    () =>
      data.reportArchive
        .filter((ar: any) => ar.kind === 'equipment_daily' && ar.hasSnapshot)
        .map((ar: any) => ({
          value: ar.id,
          label: ar.title,
          subtitle: `${ar.dateOrPeriod} · ${ar.fingerprint}`,
        })),
    [data.reportArchive]
  );

  return (
    <div className="space-y-5">
      {verifyBanner && (
        <div
          style={{ backgroundColor: 'var(--success-soft)', borderColor: 'var(--line)', color: 'var(--success)' }}
          className="bento-card border p-4 flex items-center gap-2 text-[length:var(--text-body)] font-semibold"
        >
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <span>
            تم التحقق من التقرير — <bdi className="font-mono">{verifyBanner.rowCount}</bdi> صفاً (بصمة التحقق:{' '}
            <bdi className="font-mono">{verifyBanner.fingerprint}</bdi>)
          </span>
        </div>
      )}

      {/* 1. Verified Equipment Daily Form Report (Paper Form Mirror + Excel + PDF) */}
      <GroupedSection
        title="تقرير عمل الآليات اليومي (مطابق للاستمارة الورقية)"
        subtitle="مصدر واحد للحقيقة للشاشة و Excel و PDF — يظهر جميع آليات اليوم بالترتيب المعتمد مع التحقق الآلي وإعادة القراءة بعد الإنشاء."
        icon={<Truck className="w-4 h-4" />}
        action={
          <div className="flex flex-wrap gap-2 no-print">
            <Button size="sm" variant="primary" onClick={() => handleExportEquipmentDaily('xlsx')}>
              <FileSpreadsheet className="w-4 h-4" />
              تصدير Excel المحقق
            </Button>
            <Button size="sm" variant="secondary" onClick={() => handleExportEquipmentDaily('pdf')}>
              <FileText className="w-4 h-4" />
              تصدير PDF المحقق
            </Button>
            <Button size="sm" variant="ghost" onClick={() => window.print()}>
              <Printer className="w-4 h-4" />
              طباعة
            </Button>
          </div>
        }
      >
        <div className="p-3.5 space-y-3">
          {activeEqModel ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="font-semibold text-[length:var(--text-callout)] text-[color:var(--text)]">
                    {activeEqModel.title}
                  </p>
                  <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                    التاريخ: <bdi className="font-mono">{activeEqModel.date}</bdi> ({activeEqModel.weekday}) ·{' '}
                    العدد الكلي: <bdi className="font-mono">{activeEqModel.totals.totalEquipment}</bdi> ·{' '}
                    عملت: <bdi className="font-mono">{activeEqModel.totals.workedCount}</bdi> ·{' '}
                    لم تعمل: <bdi className="font-mono">{activeEqModel.totals.notWorkedCount}</bdi> ·{' '}
                    لم يُسجَّل: <bdi className="font-mono">{activeEqModel.totals.unsetCount}</bdi> ·{' '}
                    الإجمالي الصافي: <bdi className="font-mono font-semibold">{activeEqModel.totals.totalNetFormatted}</bdi>
                  </p>
                </div>
                {activeEqModel.isDraft ? (
                  <Chip tone="warning" dot>
                    [غير نهائي — يوم مفتوح]
                  </Chip>
                ) : (
                  <Chip tone="success" dot>
                    معتمد ونهائي
                  </Chip>
                )}
              </div>

              <div
                style={{ borderColor: 'var(--line)', backgroundColor: 'var(--surface-2)' }}
                className="squircle-md border overflow-x-auto"
              >
                <table className="w-full text-start border-collapse text-[length:var(--text-caption)]">
                  <thead style={{ backgroundColor: 'var(--surface-3)', borderColor: 'var(--line)' }} className="border-b">
                    <tr className="h-[34px]">
                      <th className="px-2.5 text-center font-semibold">التسلسل</th>
                      <th className="px-2.5 text-start font-semibold">الالية</th>
                      <th className="px-2.5 text-center font-semibold">دخول</th>
                      <th className="px-2.5 text-center font-semibold">استراحة</th>
                      <th className="px-2.5 text-center font-semibold">استراحة</th>
                      <th className="px-2.5 text-center font-semibold">خروج</th>
                      <th className="px-2.5 text-center font-semibold">الصافي</th>
                      <th className="px-2.5 text-start font-semibold">ملاحظات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeEqModel.groups.map((grp) => (
                      <React.Fragment key={grp.groupKey}>
                        <tr style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--line)' }} className="border-y h-[30px]">
                          <td colSpan={8} className="px-3 font-semibold text-[color:var(--text)]">
                            {grp.contractorName}
                          </td>
                        </tr>
                        {grp.rows.map((r) => (
                          <tr key={r.equipmentId} style={{ borderColor: 'var(--line)' }} className="border-b h-[32px]">
                            <td className="px-2.5 text-center font-mono tabular-nums">{r.seq}</td>
                            <td className="px-2.5 font-medium text-[color:var(--text)]">{r.equipmentName}</td>
                            <td className="px-2.5 text-center font-mono tabular-nums">{r.startTime || ''}</td>
                            <td className="px-2.5 text-center font-mono tabular-nums">{r.breakStart || ''}</td>
                            <td className="px-2.5 text-center font-mono tabular-nums">{r.breakEnd || ''}</td>
                            <td className="px-2.5 text-center font-mono tabular-nums">{r.endTime || ''}</td>
                            <td className="px-2.5 text-center font-mono tabular-nums font-semibold">
                              {r.netFormatted}
                            </td>
                            <td className="px-2.5 text-[color:var(--text-2)]">{r.notes}</td>
                          </tr>
                        ))}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <EmptyState title="جاري تحضير معاينة تقرير الآليات..." />
          )}
        </div>
      </GroupedSection>

      {/* 2. Equipment Period Report (من – إلى) */}
      <GroupedSection
        title="تقرير فترة الآليات التفصيلي (من – إلى)"
        subtitle="جدول يومي لكل آلية خلال الفترة، يُظهر الأيام غير المسجّلة بوضوح مع ملخص ساعات العمل وأيام التوقف والأسباب."
        icon={<Settings2 className="w-4 h-4" />}
      >
        <div className="p-3.5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end no-print">
            <Input
              label="من تاريخ"
              type="date"
              dir="ltr"
              value={eqFromDate}
              onChange={(e) => setEqFromDate(e.target.value)}
            />
            <Input
              label="إلى تاريخ"
              type="date"
              dir="ltr"
              value={eqToDate}
              onChange={(e) => setEqToDate(e.target.value)}
            />
            <MultiSelect
              label="الجهات / المقاولون"
              values={eqFilterCtrIds}
              onChange={setEqFilterCtrIds}
              options={contractorFilterOptions}
              placeholder="جميع الجهات"
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" loading={eqPeriodLoading} onClick={loadEquipmentPeriod}>
                معاينة الفترة
              </Button>
              <Button variant="primary" onClick={handleExportEquipmentPeriod}>
                <FileSpreadsheet className="w-4 h-4" />
                تصدير Excel
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 no-print">
            <MultiSelect
              label="آليات محددة (اختياري)"
              values={eqFilterIds}
              onChange={setEqFilterIds}
              options={equipmentFilterOptions}
              placeholder="كل الآليات"
            />
            <MultiSelect
              label="أنواع الآليات (اختياري)"
              values={eqFilterTypes}
              onChange={setEqFilterTypes}
              options={typeFilterOptions}
              placeholder="كل الأنواع"
            />
          </div>

          {eqPeriod && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <BentoCard title="أيام التشغيل">
                  <HeroStat value={eqPeriod.totals.totalWorkedDays} dimSuffix="يوم-آلية" />
                </BentoCard>
                <BentoCard title="أيام عدم العمل">
                  <HeroStat value={eqPeriod.totals.totalNotWorkedDays} dimSuffix="يوم-آلية" />
                </BentoCard>
                <BentoCard title="لم يُسجَّل">
                  <HeroStat value={eqPeriod.totals.totalUnsetDays} dimSuffix="يوم-آلية" />
                </BentoCard>
                <BentoCard title="إجمالي الساعات الصافية">
                  <HeroStat value={eqPeriod.totals.totalNetFormatted} />
                </BentoCard>
              </div>

              <DataTable
                rows={eqPeriod.summaries}
                rowKey={(s) => s.equipmentId}
                emptyTitle="لا توجد آليات ضمن النطاق المحدد"
                columns={[
                  { key: 'name', header: 'الآلية', render: (s) => <span className="font-semibold">{s.equipmentName}</span> },
                  { key: 'contractor', header: 'الجهة', render: (s) => s.contractorName },
                  { key: 'worked', header: 'عملت', render: (s) => <bdi className="font-mono">{s.workedDays}</bdi> },
                  {
                    key: 'notWorked',
                    header: 'لم تعمل (الأسباب)',
                    render: (s) => (
                      <span className="text-[length:var(--text-caption)]">
                        <bdi className="font-mono">{s.notWorkedDays}</bdi>
                        {Object.keys(s.reasonsBreakdown).length > 0 &&
                          ` (${Object.entries(s.reasonsBreakdown)
                            .map(([k, v]) => `${k}: ${v}`)
                            .join('، ')})`}
                      </span>
                    ),
                  },
                  { key: 'unset', header: 'لم يُسجَّل', render: (s) => <bdi className="font-mono">{s.unsetDays}</bdi> },
                  {
                    key: 'total',
                    header: 'المجموع',
                    align: 'end',
                    render: (s) => <span className="font-mono font-semibold">{s.totalNetFormatted}</span>,
                  },
                  {
                    key: 'avg',
                    header: 'المتوسط',
                    align: 'end',
                    render: (s) => <span className="font-mono">{formatDuration(s.avgMinutesPerWorkedDay)}</span>,
                  },
                ]}
                renderMobileCard={(s) => (
                  <div className="flex items-center justify-between gap-2 text-[length:var(--text-caption)]">
                    <div>
                      <p className="font-semibold text-[color:var(--text)]">{s.equipmentName}</p>
                      <p className="text-[color:var(--text-3)]">
                        {s.contractorName} · عملت {s.workedDays} · لم يُسجَّل {s.unsetDays}
                      </p>
                    </div>
                    <span className="font-mono font-semibold">{s.totalNetFormatted}</span>
                  </div>
                )}
              />
            </div>
          )}
        </div>
      </GroupedSection>

      {/* Operational Hours Summary Builder (NO money) */}
      <GroupedSection
        title="ملخص الحضور والساعات (حسب العامل / المجموعة / المقاول / الآلية / المنطقة / المشروع)"
        subtitle="إحصاء الساعات الصافية وأيام الحضور والغياب وساعات الجمعة والعطل دون أي بنود مالية."
        icon={<CalendarRange className="w-4 h-4" />}
      >
        <div className="p-3.5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end no-print">
            <Select
              label="نطاق التلخيص"
              value={scopeType}
              onChange={(val) => {
                setScopeType(val as HoursSummaryScopeType);
                setTargetIds([]);
              }}
              options={[
                { value: 'project', label: 'ملخص المشروع الكامل' },
                { value: 'worker', label: 'حسب العامل' },
                { value: 'group', label: 'حسب المجموعة / المشرف' },
                { value: 'contractor', label: 'حسب المقاول' },
                { value: 'equipment', label: 'حسب الآلية' },
                { value: 'area', label: 'حسب منطقة العمل' },
              ]}
            />
            <Input
              label="من تاريخ"
              type="date"
              dir="ltr"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
            <Input
              label="إلى تاريخ"
              type="date"
              dir="ltr"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={loadHoursSummary} loading={summaryLoading}>
                تحديث المعاينة
              </Button>
              <Button variant="primary" onClick={handleExportSummaryExcel}>
                <FileSpreadsheet className="w-4 h-4" />
                تصدير Excel
              </Button>
            </div>
          </div>

          {scopeType !== 'project' && (
            <div className="no-print">
              <MultiSelect
                label="تحديد العناصر (اتركه فارغاً ليشمل الكل ضمن النطاق)"
                values={targetIds}
                onChange={setTargetIds}
                options={targetOptions}
              />
            </div>
          )}

          {summary && (
            <div className="space-y-4">
              {summary.openDaysInRange.length > 0 && (
                <div
                  style={{ backgroundColor: 'var(--warning-soft)', borderColor: 'var(--line)', color: 'var(--warning)' }}
                  className="squircle-md border p-3 flex items-center gap-2 text-[length:var(--text-caption)] font-medium"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    يتضمن هذا النطاق <bdi className="font-mono">{summary.openDaysInRange.length}</bdi> أيام غير مغلقة بعد (يُعرض كملخص تشغيلي قيد المراجعة).
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <BentoCard title="العمالة المشمولة" icon={<Users className="w-4 h-4" />}>
                  <HeroStat
                    value={summary.totals.workerCount}
                    dimSuffix={`عامل · ${summary.totals.totalPresentDays} يوم حضور`}
                    caption={`${summary.scopeLabelAr} — ${summary.targetLabelAr}`}
                  />
                </BentoCard>
                <BentoCard title="صافي ساعات العمالة" icon={<Clock className="w-4 h-4" />}>
                  <HeroStat
                    value={summary.totals.totalWorkerNetHours}
                    dimSuffix="ساعة"
                    caption={`تأخر: ${formatDuration(summary.totals.totalLateMinutes)} · جمعة: ${formatDuration(summary.totals.totalFridayMinutes)}`}
                  />
                </BentoCard>
                <BentoCard title="تشغيل الآليات" icon={<Truck className="w-4 h-4" />}>
                  <HeroStat
                    value={summary.totals.totalEquipmentNetHours}
                    dimSuffix="ساعة"
                    caption={`${summary.totals.equipmentCount} آلية · ${summary.totals.totalEquipmentWorkedDays} يوم عمل`}
                  />
                </BentoCard>
                <BentoCard title="انتظار الآليات والنقلات">
                  <HeroStat
                    value={summary.totals.totalTrips}
                    dimSuffix="نقلة"
                    caption={`ساعات الانتظار: ${formatDuration(summary.totals.totalEquipmentStandbyMinutes)}`}
                  />
                </BentoCard>
              </div>

              {summary.workerRows.length > 0 && (
                <DataTable
                  rows={summary.workerRows}
                  rowKey={(r) => r.workerId}
                  enableColumnToggle
                  emptyTitle="لا توجد سجلات عمال ضمن النطاق المحدد"
                  columns={[
                    { key: 'seq', header: 'م', render: (r) => <bdi className="font-mono">{r.seq}</bdi> },
                    {
                      key: 'workerName',
                      header: 'العامل',
                      sortable: true,
                      sortValue: (r) => r.workerName,
                      render: (r) => (
                        <div>
                          <p className="font-medium text-[color:var(--text)]">{r.workerName}</p>
                          <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                            <bdi className="font-mono">{r.employeeNo}</bdi> · {r.trade}
                          </p>
                        </div>
                      ),
                    },
                    { key: 'groupName', header: 'المجموعة', render: (r) => r.groupName },
                    {
                      key: 'daysPresent',
                      header: 'حضور / غياب',
                      render: (r) => (
                        <span className="font-mono tabular-nums">
                          {r.daysPresent} ح / {r.daysAbsent} غ / {r.daysNonWorking} إ
                        </span>
                      ),
                    },
                    {
                      key: 'netHours',
                      header: 'صافي الساعات',
                      align: 'end',
                      sortable: true,
                      sortValue: (r) => r.netMinutes,
                      render: (r) => (
                        <span className="font-mono tabular-nums font-semibold">
                          {formatDuration(r.netMinutes)} ({r.netHours})
                        </span>
                      ),
                    },
                    {
                      key: 'fridayHoliday',
                      header: 'جمعة / عطلة',
                      align: 'end',
                      render: (r) => (
                        <span className="font-mono tabular-nums text-[color:var(--text-2)]">
                          {formatDuration(r.fridayMinutes + r.holidayMinutes)}
                        </span>
                      ),
                    },
                    {
                      key: 'late',
                      header: 'تأخر / خروج مبكر',
                      align: 'end',
                      render: (r) => (
                        <span className="font-mono tabular-nums text-[color:var(--text-3)]">
                          {formatDuration(r.lateMinutes)} / {formatDuration(r.earlyExitMinutes)}
                        </span>
                      ),
                    },
                  ]}
                  renderMobileCard={(r) => (
                    <div className="space-y-1.5 text-[length:var(--text-footnote)]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[color:var(--text)]">{r.workerName}</span>
                        <span className="font-mono tabular-nums font-semibold">{formatDuration(r.netMinutes)}</span>
                      </div>
                      <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                        {r.groupName} · <bdi className="font-mono">{r.daysPresent}</bdi> يوم حضور
                      </p>
                    </div>
                  )}
                />
              )}
            </div>
          )}
        </div>
      </GroupedSection>

      {/* Daily Roster & Equipment Export Controls */}
      <GroupedSection
        title={`التقارير اليومية والتحقق الآلي — ${data.date}`}
        subtitle="يُعاد فتح كل ملف بعد إنشائه للتحقق من عدد الصفوف والصيغ الحسابية وعدم وجود نقص."
        className="no-print"
      >
        <div className="p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => handleExport('daily_roster')}>
              <FileSpreadsheet className="w-4 h-4" />
              تصدير تقرير التوزيع اليومي (Excel)
            </Button>
            <Button variant="secondary" onClick={() => handleExport('equipment_timesheet')}>
              <Download className="w-4 h-4" />
              استمارة الآليات اليومية (Excel)
            </Button>
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer className="w-4 h-4" />
              طباعة / <bdi>PDF</bdi>
            </Button>
          </div>

          <label className="inline-flex items-center gap-2 text-[length:var(--text-caption)] text-[color:var(--text-2)] cursor-pointer">
            <input
              type="checkbox"
              checked={showEmptyGroups}
              onChange={(e) => setShowEmptyGroups(e.target.checked)}
            />
            إظهار المجموعات الفارغة في هذا التقرير
          </label>
        </div>
      </GroupedSection>

      {/* Print & Screen Worker Roster Preview */}
      {preview?.model && (
        <GroupedSection
          title={`${preview.model.companyName} — ${preview.model.projectName}`}
          subtitle={`التاريخ: ${preview.model.date} (${preview.model.weekday}) · إجمالي الحضور: ${preview.model.totalPresent} · موزع: ${preview.model.totalDistributed} · بانتظار التوزيع: ${preview.model.totalWaiting}`}
          action={preview.model.isDraftOrOverridden && <Chip tone="warning">مسودة / غير نهائي</Chip>}
        >
          <div className="p-3 space-y-3">
            <DataTable
              rows={[...preview.model.rosterRows, ...preview.model.waitingRows]}
              rowKey={(r) => `${r.workerId}-${r.seq}`}
              emptyTitle="لا توجد بيانات تقرير لهذا اليوم"
              columns={[
                { key: 'seq', header: 'م', render: (r) => <bdi className="font-mono">{r.seq}</bdi> },
                { key: 'name', header: 'اسم العامل', render: (r) => <span className="font-medium">{r.workerName}</span> },
                { key: 'trade', header: 'المهنة', render: (r) => r.trade },
                {
                  key: 'supervisor',
                  header: 'المجموعة / المشرف',
                  render: (r) => (
                    <span>
                      {r.supervisorName}
                      {r.engineerName ? (
                        <span className="text-[color:var(--text-3)] ms-1.5">(م. {r.engineerName})</span>
                      ) : null}
                    </span>
                  ),
                },
                {
                  key: 'status',
                  header: 'الحالة والوقت',
                  render: (r) => (
                    <span>
                      {r.statusLabelAr}
                      {r.checkIn ? <bdi className="font-mono ms-1.5">· {r.checkIn}{r.checkOut ? '-' + r.checkOut : ''}</bdi> : ''}
                    </span>
                  ),
                },
              ]}
              renderMobileCard={(r) => (
                <div className="flex items-center justify-between gap-2 text-[length:var(--text-footnote)]">
                  <div>
                    <p className="font-semibold text-[color:var(--text)]">{r.workerName}</p>
                    <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                      {r.trade} · {r.supervisorName}
                      {r.engineerName ? ` (م. ${r.engineerName})` : ''}
                    </p>
                  </div>
                  <span className="text-[length:var(--text-caption)] text-[color:var(--text-2)]">
                    {r.statusLabelAr}
                  </span>
                </div>
              )}
            />

            {showEmptyGroups && (preview.model.emptyGroups?.length ?? 0) > 0 && (
              <div
                style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
                className="squircle-md border p-3 space-y-1.5"
              >
                <p className="text-[length:var(--text-caption)] font-semibold text-[color:var(--text-2)]">
                  المجموعات الفارغة اليوم ({preview.model.emptyGroups?.length ?? 0}):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {preview.model.emptyGroups?.map((eg) => (
                    <Chip key={eg.id} tone="neutral">
                      {eg.name}{eg.engineerName ? ` (م. ${eg.engineerName})` : ''}
                    </Chip>
                  ))}
                </div>
              </div>
            )}
          </div>
        </GroupedSection>
      )}

      {/* Immutable Report Archive + 2-Version Comparison */}
      <GroupedSection
        title={`أرشيف التقارير الثابتة والمقارنة (${data.reportArchive.length})`}
        subtitle="تحفظ كل نسخة مصدّرة ملفها ولقطتها الخاصة غير قابلة للتغيير عند تعديل أو تعطيل أو إعادة ترتيب الآليات لاحقاً."
        className="no-print"
      >
        <div className="p-3.5 space-y-4">
          {comparableArchiveOptions.length >= 2 && (
            <div
              style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
              className="squircle-md border p-3 space-y-3"
            >
              <div className="flex items-center gap-2 text-[length:var(--text-footnote)] font-semibold text-[color:var(--text)]">
                <GitCompare className="w-4 h-4" />
                <span>مقارنة نسختين من تقارير الآليات اليومية</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 items-end">
                <Combobox
                  label="النسخة الأولى (الأقدم)"
                  value={compareAId}
                  onChange={setCompareAId}
                  options={comparableArchiveOptions}
                />
                <Combobox
                  label="النسخة الثانية (الأحدث)"
                  value={compareBId}
                  onChange={setCompareBId}
                  options={comparableArchiveOptions}
                />
                <Button
                  variant="secondary"
                  disabled={!compareAId || !compareBId || compareAId === compareBId}
                  onClick={handleCompareArchive}
                >
                  عرض الفروقات
                </Button>
              </div>

              {compareResult && (
                <div className="space-y-2 pt-2">
                  {compareResult.diffs.length === 0 ? (
                    <p className="text-[length:var(--text-caption)] text-[color:var(--success)]">
                      لا توجد أي فروقات بين النسختين المختارتين.
                    </p>
                  ) : (
                    <DataTable
                      rows={compareResult.diffs}
                      rowKey={(d) => `${d.equipmentId}-${d.field}`}
                      columns={[
                        { key: 'eq', header: 'الآلية', render: (d) => <span className="font-semibold">{d.equipmentName}</span> },
                        { key: 'field', header: 'الحقل', render: (d) => d.field },
                        { key: 'before', header: 'قبل', render: (d) => <bdi className="font-mono">{d.before}</bdi> },
                        { key: 'after', header: 'بعد', render: (d) => <bdi className="font-mono font-semibold">{d.after}</bdi> },
                      ]}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {data.reportArchive.length === 0 ? (
            <div className="p-2 text-[length:var(--text-caption)] text-[color:var(--text-3)]">
              لم تُصدر تقارير بعد.
            </div>
          ) : (
            <div className="divide-y divide-[color:var(--line)]">
              {data.reportArchive.map((ar: any) => (
                <GroupedRow
                  key={ar.id}
                  title={ar.title}
                  subtitle={`${ar.rowCount} صف · بواسطة ${ar.createdBy} · ${ar.createdAt?.slice(0, 16).replace('T', ' ')}`}
                  value={
                    <div className="flex flex-wrap items-center gap-2">
                      {ar.format && <Chip tone="neutral">{String(ar.format).toUpperCase()}</Chip>}
                      <Chip tone={ar.verified ? 'success' : 'warning'} dot>
                        {ar.verified ? 'تم التحقق' : 'غير محقق'}
                      </Chip>
                      <bdi className="font-mono text-[length:var(--text-caption)]">{ar.fingerprint}</bdi>
                      {ar.hasFile && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleDownloadArchived(ar.id)}
                          aria-label={`تنزيل ${ar.title}`}
                        >
                          <Download className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                  }
                />
              ))}
            </div>
          )}
        </div>
      </GroupedSection>
    </div>
  );
};
