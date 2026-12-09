import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  Coffee,
  Copy,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { apiRequest } from '../client/api.ts';
import { enqueueWrite } from '../client/offline-queue.ts';
import { OperationResultPanel } from '../components/OperationResultPanel.tsx';
import { RangeModal } from '../components/RangeModal.tsx';
import { TimeModal } from '../components/TimeModal.tsx';
import {
  BentoCard,
  Button,
  Chip,
  Combobox,
  DataTable,
  DropdownOption,
  GroupedRow,
  GroupedSection,
  HeroStat,
  Input,
  Select,
  SheetOrDialog,
} from '../components/ui/index.ts';
import type { AttendanceOverride, BreakItem } from '../core/attendance-calc.ts';
import { normalizeArabic } from '../core/arabic.ts';
import type { OperationResult } from '../core/operation-result.ts';
import type { SmartPasteResult } from '../core/smart-paste.ts';
import { formatDuration } from '../core/time.ts';
import type { BootstrapData } from './TodayAndWorkersViews.tsx';

interface MatchDecisionDTO {
  entry: { raw: string; cleanName: string; line: number };
  status: 'exact' | 'suggested' | 'unmatched';
  selectedWorkerId?: string;
  candidates: {
    workerId: string;
    fullName: string;
    score: number;
    reason: string;
    differences?: string[];
    usualGroup?: string;
    lastSeen?: string;
    daysSinceLastPresent?: number;
    isReturning?: boolean;
    attendanceCount?: number;
    status?: string;
  }[];
}

export const SmartPasteRollCallView: React.FC<{
  data: BootstrapData;
  onRefresh: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
  onOpenWizard?: () => void;
  onDraftChange?: (dirty: boolean) => void;
}> = ({ data, onRefresh, onError, onToast, onOpenWizard, onDraftChange }) => {
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<{
    pasteHash: string;
    duplicatePaste: boolean;
    parsed: SmartPasteResult;
    matches: MatchDecisionDTO[];
    prevDate: string | null;
    missingFromYesterday: string[];
  } | null>(null);
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [createNewNames, setCreateNewNames] = useState<Record<string, boolean>>({});
  const [allowDup, setAllowDup] = useState(false);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [opResult, setOpResult] = useState<OperationResult | null>(null);

  useEffect(() => {
    onDraftChange?.(Boolean(text.trim()));
  }, [text, onDraftChange]);

  const workerOptions = useMemo<DropdownOption[]>(
    () =>
      data.workers
        .filter((w) => includeInactive || w.status === 'active')
        .map((w) => ({
          value: w.id,
          label: w.fullName,
          subtitle: `${w.employeeNo} · ${w.trade}${w.status !== 'active' ? ' (غير فعّال)' : ''}`,
        })),
    [data.workers, includeInactive]
  );

  const handleAnalyze = async () => {
    try {
      const res = await apiRequest<NonNullable<typeof preview>>('/api/attendance/smart-paste/preview', {
        method: 'POST',
        body: { date: data.date, text, includeInactive },
      });
      setPreview(res);
      const initSel: Record<string, string> = {};
      const initNew: Record<string, boolean> = {};
      res.matches.forEach((m, idx) => {
        const key = `${idx}:${m.entry.cleanName}`;
        if (m.selectedWorkerId) initSel[key] = m.selectedWorkerId;
        else if (m.status === 'unmatched') initNew[key] = true;
      });
      setSelections(initSel);
      setCreateNewNames(initNew);
      setAllowDup(false);
    } catch (err) {
      onError(err);
    }
  };

  const handleApply = async () => {
    if (!preview) return;
    try {
      const operations: any[] = [];
      let entryIdx = 0;

      for (const block of preview.parsed.blocks) {
        const primaryDir = block.directives[0];
        const kind = primaryDir?.kind ?? 'allPresent';
        const time = primaryDir?.phrase?.time;
        const breakFrom = primaryDir?.phrase?.from;
        const breakTo = primaryDir?.phrase?.to;

        if (primaryDir?.scope === 'all' && block.entries.length === 0) {
          const presentRecs = data.attendance.filter((a) => a.status === 'present');
          for (const rec of presentRecs) {
            const w = data.workers.find((x) => x.id === rec.workerId);
            if (!w) continue;
            if (primaryDir.exceptNames.some((ex) => w.fullName.includes(ex))) continue;
            operations.push({
              workerId: w.id,
              directiveKind: kind,
              time,
              breakFrom,
              breakTo,
              conflictMode: 'replace',
            });
          }
          continue;
        }

        for (const entry of block.entries) {
          const key = `${entryIdx}:${entry.cleanName}`;
          entryIdx++;
          const workerId = selections[key];
          const shouldCreate = createNewNames[key] && !workerId;
          if (!workerId && !shouldCreate) continue;

          operations.push({
            workerId: workerId || undefined,
            createWorkerName: shouldCreate ? entry.cleanName : undefined,
            groupId: block.groupHeader,
            directiveKind: kind,
            time,
            breakFrom,
            breakTo,
            conflictMode: 'replace',
          });
        }
      }

      const res = await apiRequest<OperationResult>('/api/attendance/smart-paste/apply', {
        method: 'POST',
        body: {
          date: data.date,
          pasteHash: preview.pasteHash,
          allowDuplicateOverride: allowDup,
          operations,
        },
      });
      setOpResult(res);
      setPreview(null);
      setText('');
      onToast(`تم تطبيق اللصق الذكي (${res.summary.ok} ناجح)`);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleUndo = async (undoToken: string) => {
    try {
      await apiRequest('/api/attendance/undo', { method: 'POST', body: { undoToken } });
      setOpResult(null);
      onToast('تم التراجع عن آخر عملية بنجاح');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-5">
      <OperationResultPanel result={opResult} onUndo={handleUndo} onDismiss={() => setOpResult(null)} />

      <GroupedSection
        title="التفقد الصباحي واللصق الذكي (واتساب)"
        action={
          <div className="flex flex-wrap items-center gap-2">
            {onOpenWizard && (
              <Button size="sm" variant="secondary" onClick={onOpenWizard}>
                <Sparkles className="w-3.5 h-3.5" />
                فتح المعالج الخطوي
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                setText(
                  '1. أحمد محمود العلي\n2. خالد حسن الديب\n3. سامر يوسف\nدخلوا الساعة 7 صباحا\n\nالكل استراحة من 12 إلى 1 ما عدا سامر'
                )
              }
            >
              إدراج مثال توضيحي للصق
            </Button>
          </div>
        }
      >
        <div className="p-3.5 space-y-3">
          <textarea
            rows={7}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && preview) {
                e.preventDefault();
                handleApply();
              }
            }}
            style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
            placeholder="الصق هنا قائمة الأسماء أو رسائل الواتساب مثل:
1. محمد علي
2. سعيد حسن
دخلوا الساعة 7 صباحاً
استراحة من 12 إلى 1"
            className="squircle-md w-full p-3 text-[length:var(--text-body)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] border focus:outline-none focus:border-[color:var(--accent-solid)]"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1.5">
              <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                يدعم الترقيم، أسطر المجموعات، توجيهات الدخول/الخروج/الاستراحة/الغياب/نصف يوم، والاستثناء بـ «ما عدا».
              </p>
              <label className="inline-flex items-center gap-2 text-[length:var(--text-caption)] text-[color:var(--text-2)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeInactive}
                  onChange={(e) => setIncludeInactive(e.target.checked)}
                />
                تضمين المعطلين والمؤرشفين في المطابقة
              </label>
            </div>
            <Button variant="primary" disabled={!text.trim()} onClick={handleAnalyze}>
              <ClipboardPaste className="w-4 h-4" />
              تحليل ومعاينة
            </Button>
          </div>
        </div>
      </GroupedSection>

      {preview && (
        <GroupedSection title="نتائج التحليل والمطابقة">
          <div className="p-3.5 space-y-4">
            {preview.duplicatePaste && (
              <div
                style={{ backgroundColor: 'var(--warning-soft)', borderColor: 'var(--line)' }}
                className="squircle-md border p-3 flex items-center justify-between gap-3 text-[length:var(--text-caption)]"
              >
                <span className="font-medium text-[color:var(--warning)]">
                  تنبيه: تم لصق هذا النص مسبقاً ليوم <bdi className="font-mono">{data.date}</bdi>.
                </span>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={allowDup} onChange={(e) => setAllowDup(e.target.checked)} />
                  السماح بالتطبيق مرة أخرى
                </label>
              </div>
            )}

            {preview.parsed.warnings.length > 0 && (
              <div
                style={{ backgroundColor: 'var(--warning-soft)', borderColor: 'var(--line)' }}
                className="squircle-md border p-3 text-[length:var(--text-caption)] text-[color:var(--warning)] space-y-1"
              >
                {preview.parsed.warnings.map((w, i) => (
                  <p key={i}>• {w}</p>
                ))}
              </div>
            )}

            {preview.missingFromYesterday.length > 0 && (
              <div
                style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
                className="squircle-md border p-3 text-[length:var(--text-caption)] text-[color:var(--text-2)]"
              >
                غائب عن تفقد يوم العمل السابق ({preview.prevDate}): {preview.missingFromYesterday.join('، ')}
              </div>
            )}

            <div className="space-y-2">
              {preview.parsed.blocks.map((block, bIdx) => (
                <div
                  key={bIdx}
                  style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
                  className="squircle-md border p-3 flex flex-wrap items-center justify-between gap-2 text-[length:var(--text-caption)] font-semibold text-[color:var(--text)]"
                >
                  <span>
                    الكتلة #{bIdx + 1}: {block.entries.length} اسم
                  </span>
                  <span className="text-[color:var(--text-2)]">
                    التوجيه:{' '}
                    {block.directives.length > 0
                      ? block.directives
                          .map(
                            (d) =>
                              `${d.kind} ${d.phrase?.time ?? (d.phrase?.from ? `${d.phrase.from}-${d.phrase.to}` : '')}`
                          )
                          .join(' · ')
                      : 'تسجيل حضور'}
                  </span>
                </div>
              ))}
            </div>

            {preview.matches.length > 0 && (
              <div className="divide-y divide-[color:var(--line)]">
                {preview.matches.map((m, idx) => {
                  const key = `${idx}:${m.entry.cleanName}`;
                  const selId = selections[key] ?? '';
                  const isNew = Boolean(createNewNames[key]) && !selId;

                  // Combine suggested candidates first cleanly without duplicate ids
                  const candSet = new Set(m.candidates.map((c) => c.workerId));
                  const mergedOptions: DropdownOption[] = [
                    ...m.candidates.map((c) => {
                      const scorePct = c.score > 1 ? Math.round(c.score) : Math.round(c.score * 100);
                      const historyNote = c.lastSeen ? ` · آخر حضور: ${c.lastSeen}` : '';
                      const countNote = c.attendanceCount ? ` (${c.attendanceCount} سجل)` : '';
                      return {
                        value: c.workerId,
                        label: c.fullName,
                        subtitle: `${scorePct}% — ${c.reason}${historyNote}${countNote}`,
                        favorite: true,
                      };
                    }),
                    ...workerOptions.filter((o) => !candSet.has(o.value)),
                  ];

                  const activeCandidate =
                    m.candidates.find((c) => c.workerId === selId) ?? m.candidates[0];

                  return (
                    <div key={key} className="py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[length:var(--text-body)] font-semibold text-[color:var(--text)]">
                          {m.entry.cleanName}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {m.status === 'exact' ? (
                            <Chip tone="success" dot>مطابقة تامة</Chip>
                          ) : m.status === 'suggested' ? (
                            <Chip tone="warning" dot>
                              اقتراحات ({Math.round(((m.candidates[0]?.score ?? 0) > 1 ? (m.candidates[0]?.score ?? 0) : (m.candidates[0]?.score ?? 0) * 100))}%)
                            </Chip>
                          ) : (
                            <Chip tone="info">اسم غير مسجل في القاعدة</Chip>
                          )}
                          {activeCandidate?.isReturning && (
                            <Chip tone="info">
                              عائد بعد غياب {activeCandidate.daysSinceLastPresent} يوم
                            </Chip>
                          )}
                          {activeCandidate?.lastSeen && (
                            <span className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                              آخر حضور: <bdi>{activeCandidate.lastSeen}</bdi>
                              {activeCandidate.attendanceCount ? ` (${activeCandidate.attendanceCount} يوم)` : ''}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="w-60">
                          <Combobox
                            placeholder="اختر عاملاً..."
                            value={selId}
                            onChange={(val) => {
                              setSelections((prev) => ({ ...prev, [key]: val }));
                              if (val) setCreateNewNames((prev) => ({ ...prev, [key]: false }));
                            }}
                            options={mergedOptions}
                          />
                        </div>

                        <Button
                          size="sm"
                          variant={isNew ? 'primary' : 'secondary'}
                          onClick={() => {
                            setSelections((prev) => ({ ...prev, [key]: '' }));
                            setCreateNewNames((prev) => ({ ...prev, [key]: !isNew }));
                          }}
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          {isNew ? 'سيُضاف كعامل جديد' : 'إضافة كعامل جديد'}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setPreview(null)}>
                إلغاء
              </Button>
              <Button variant="primary" onClick={handleApply}>
                اعتماد وتطبيق التغييرات (<bdi className="font-mono">Ctrl+Enter</bdi>)
              </Button>
            </div>
          </div>
        </GroupedSection>
      )}
    </div>
  );
};

export const AttendanceView: React.FC<{
  data: BootstrapData;
  onRefresh: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
  onOfflineQueued?: () => void;
}> = ({ data, onRefresh, onError, onToast, onOfflineQueued }) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [opResult, setOpResult] = useState<OperationResult | null>(null);
  const [timeModal, setTimeModal] = useState<{
    open: boolean;
    title: string;
    mode: 'worker_in' | 'worker_out' | 'bulk_in' | 'bulk_out';
    workerId?: string;
    initialValue?: string;
    minAllowed?: string;
    minReason?: string;
  }>({ open: false, title: '', mode: 'worker_in' });

  const [rangeModal, setRangeModal] = useState<{
    open: boolean;
    workerId: string;
    workerName: string;
    tab: 'ranges' | 'manual_hours' | 'override';
  } | null>(null);

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [lastFailedRetry, setLastFailedRetry] = useState<{
    payload: Record<string, unknown>;
    label: string;
    successMsg: string;
  } | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<{ id: string; workerName: string } | null>(null);
  const [deleteReason, setDeleteReason] = useState('حذف من سجل اليوم');
  const [showSoftDeleted, setShowSoftDeleted] = useState(false);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (saveState === 'saving' || saveState === 'error') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [saveState]);

  const activeWorkers = useMemo(() => data.workers.filter((w) => w.status === 'active'), [data.workers]);
  const recByWorker = useMemo(() => new Map(data.attendance.map((a) => [a.workerId, a])), [data.attendance]);

  const statusVocab: { code: string; label: string }[] =
    data.settings?.vocabularies?.attendanceStatuses ?? [
      { code: 'present', label: 'حاضر' },
      { code: 'absent', label: 'غائب' },
      { code: 'leave_approved', label: 'إجازة مأذونة' },
      { code: 'leave_special', label: 'إجازة خاصة' },
      { code: 'sick', label: 'مرضية' },
      { code: 'rest_day', label: 'عطلة أسبوعية' },
      { code: 'holiday', label: 'عطلة رسمية' },
      { code: 'stopped_by_client', label: 'توقف بأمر الجهة' },
    ];

  const breakKinds: { code: string; label: string; defaultCounted: boolean }[] =
    data.settings?.vocabularies?.breakKinds ?? [
      { code: 'lunch', label: 'استراحة غداء', defaultCounted: false },
      { code: 'prayer', label: 'استراحة صلاة', defaultCounted: true },
      { code: 'permission', label: 'إذن خروج خاص', defaultCounted: false },
      { code: 'stoppage', label: 'توقف عمل / انقطاع', defaultCounted: true },
    ];

  const statusOptions = useMemo<DropdownOption[]>(
    () => [
      { value: '', label: 'لم يوثق' },
      ...statusVocab.map((st) => ({ value: st.code, label: st.label })),
    ],
    [statusVocab]
  );

  const safeUpsertAttendance = async (payload: Record<string, unknown>, label: string, successMsg: string) => {
    setSaveState('saving');
    try {
      const res = await apiRequest<{ warning?: string; savedAt?: string }>('/api/attendance/upsert', {
        method: 'POST',
        body: payload,
      });
      setSaveState('saved');
      setLastSavedAt(res.savedAt ?? new Date().toISOString());
      setLastFailedRetry(null);
      if (res.warning) onToast(res.warning);
      else onToast(successMsg);
      onRefresh();
    } catch (err) {
      if (!navigator.onLine || (err instanceof TypeError && err.message.toLowerCase().includes('fetch'))) {
        await enqueueWrite({
          path: '/api/attendance/upsert',
          method: 'POST',
          body: payload,
          label,
        });
        setSaveState('saved');
        setLastFailedRetry(null);
        onToast(`تم الحفظ محلياً (دون اتصال): ${label}`);
        onOfflineQueued?.();
      } else {
        setSaveState('error');
        setLastFailedRetry({ payload, label, successMsg });
        onError(err);
      }
    }
  };

  const handleConfirmSoftDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/attendance/${deleteTarget.id}/soft-delete`, {
        method: 'POST',
        body: { reason: deleteReason.trim() || 'حذف من سجل اليوم' },
      });
      setDeleteTarget(null);
      onToast('تم نقل سجل اليوم إلى المحذوفات مع إمكانية الاستعادة دون المساس بدليل العمال');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleRestoreAttendance = async (id: string) => {
    try {
      await apiRequest(`/api/attendance/${id}/restore`, { method: 'POST' });
      onToast('تمت استعادة سجل الحضور بنجاح');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selectedIds.size === activeWorkers.length) setSelectedIds(new Set());
    else setSelectedIds(new Set(activeWorkers.map((w) => w.id)));
  };

  const selectedList = Array.from(selectedIds);

  const handleStatusUpdate = async (workerId: string, status: string) => {
    const w = activeWorkers.find((x) => x.id === workerId);
    const prev = recByWorker.get(workerId);
    await safeUpsertAttendance(
      { date: data.date, workerId, status, expectedVersion: prev?.version },
      `حالة ${w?.fullName ?? workerId}`,
      'تم تحديث الحالة'
    );
  };

  const handleTimeSelected = async (time: string) => {
    try {
      if (timeModal.mode === 'worker_in' && timeModal.workerId) {
        const prev = recByWorker.get(timeModal.workerId);
        const segs = prev?.segments?.length ? [...prev.segments] : [{ in: time }];
        segs[0] = { ...segs[0], in: time, assumed: false };
        await safeUpsertAttendance(
          {
            date: data.date,
            workerId: timeModal.workerId,
            status: 'present',
            segments: segs,
            expectedVersion: prev?.version,
          },
          `دخول ${time}`,
          `تم تسجيل الدخول ${time}`
        );
      } else if (timeModal.mode === 'worker_out' && timeModal.workerId) {
        const prev = recByWorker.get(timeModal.workerId);
        const segs = prev?.segments?.length
          ? [...prev.segments]
          : [{ in: data.shift.start, assumed: true }];
        const last = segs.length - 1;
        segs[last] = { ...segs[last], out: time };
        await safeUpsertAttendance(
          {
            date: data.date,
            workerId: timeModal.workerId,
            status: 'present',
            segments: segs,
            expectedVersion: prev?.version,
          },
          `خروج ${time}`,
          `تم تسجيل الخروج ${time}`
        );
      } else if (timeModal.mode === 'bulk_in' || timeModal.mode === 'bulk_out') {
        const res = await apiRequest<OperationResult>('/api/attendance/bulk', {
          method: 'POST',
          body: {
            date: data.date,
            workerIds: selectedList,
            action: timeModal.mode === 'bulk_in' ? 'set_check_in' : 'set_check_out',
            time,
          },
        });
        setOpResult(res);
        onRefresh();
      }
    } catch (err) {
      onError(err);
    }
  };

  const runBulk = async (action: string, extra: Record<string, unknown> = {}) => {
    try {
      const res = await apiRequest<OperationResult>('/api/attendance/bulk', {
        method: 'POST',
        body: {
          date: data.date,
          workerIds: selectedList,
          action,
          ...extra,
        },
      });
      setOpResult(res);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleUndo = async (undoToken: string) => {
    try {
      await apiRequest('/api/attendance/undo', { method: 'POST', body: { undoToken } });
      setOpResult(null);
      onToast('تم التراجع عن العملية الجماعية');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-4">
      {/* Server-confirmed Save State Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--text-caption)]">
        <div className="flex items-center gap-2">
          {saveState === 'saving' && (
            <Chip tone="info" icon={<RefreshCw className="w-3.5 h-3.5 animate-spin" />}>
              جاري الحفظ على الخادم...
            </Chip>
          )}
          {saveState === 'saved' && (
            <Chip tone="success" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>
              حُفظ على الخادم <bdi className="font-mono ms-1">{(lastSavedAt ?? '').slice(11, 19)}</bdi>
            </Chip>
          )}
          {saveState === 'error' && (
            <div className="flex items-center gap-2">
              <Chip tone="danger" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                لم يُحفظ بعد على الخادم
              </Chip>
              {lastFailedRetry && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    safeUpsertAttendance(
                      lastFailedRetry.payload,
                      lastFailedRetry.label,
                      lastFailedRetry.successMsg
                    )
                  }
                >
                  أعد المحاولة
                </Button>
              )}
            </div>
          )}
          {saveState === 'idle' && data.serverSavedAt && (
            <span className="text-[color:var(--text-3)]">
              آخر مزامنة للخادم: <bdi className="font-mono">{data.serverSavedAt.slice(11, 19)}</bdi>
            </span>
          )}
        </div>
        {(data.softDeletedAttendance?.length ?? 0) > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setShowSoftDeleted((v) => !v)}>
            سجلات محذوفة لهذا اليوم ({data.softDeletedAttendance?.length ?? 0})
          </Button>
        )}
      </div>

      <OperationResultPanel result={opResult} onUndo={handleUndo} onDismiss={() => setOpResult(null)} />

      <DataTable
        rows={activeWorkers}
        rowKey={(w) => w.id}
        selectable
        selectedIds={selectedIds}
        onToggleRow={toggleSelect}
        onToggleAll={toggleAll}
        enableColumnToggle
        emptyTitle="لا يوجد عمال نشطون بعد"
        emptySubtitle="أضف العمال من قسم «العمال» أو عبر «التفقد الصباحي»."
        bulkBar={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => runBulk('copy_prev_day')}>
              <Copy className="w-3.5 h-3.5" />
              نسخ حضور أمس
            </Button>
            {selectedIds.size > 0 && (
              <>
                <Chip tone="accent" dot>
                  المحدد: {selectedIds.size}
                </Chip>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setTimeModal({
                      open: true,
                      title: `دخول جماعي (${selectedIds.size})`,
                      mode: 'bulk_in',
                      initialValue: data.shift.start,
                    })
                  }
                >
                  تحديد الدخول
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setTimeModal({
                      open: true,
                      title: `خروج جماعي (${selectedIds.size})`,
                      mode: 'bulk_out',
                      initialValue: data.shift.end,
                    })
                  }
                >
                  تحديد الخروج
                </Button>
                <Button size="sm" variant="secondary" onClick={() => runBulk('set_lunch_break')}>
                  <Coffee className="w-3.5 h-3.5" />
                  غداء 12-13
                </Button>
                <Button size="sm" variant="primary" onClick={() => runBulk('apply_shift_template')}>
                  تطبيق الوردية
                </Button>
                <Button size="sm" variant="secondary" onClick={() => runBulk('mark_half_day')}>
                  نصف يوم
                </Button>
                <Button size="sm" variant="destructive" onClick={() => runBulk('mark_status', { status: 'absent' })}>
                  تعيين غياب
                </Button>
              </>
            )}
          </div>
        }
        columns={[
          {
            key: 'worker',
            header: 'العامل',
            sortable: true,
            sortValue: (w) => w.fullName,
            render: (w) => (
              <div>
                <p className="font-medium text-[color:var(--text)]">{w.fullName}</p>
                <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">{w.trade}</p>
              </div>
            ),
          },
          {
            key: 'status',
            header: 'الحالة',
            render: (w) => {
              const rec = recByWorker.get(w.id);
              return (
                <div className="w-36">
                  <Select
                    value={rec?.status ?? ''}
                    onChange={(val) => val && handleStatusUpdate(w.id, val)}
                    options={statusOptions}
                  />
                </div>
              );
            },
          },
          {
            key: 'checkIn',
            header: 'الدخول',
            render: (w) => {
              const rec = recByWorker.get(w.id);
              const firstSeg = rec?.segments?.[0];
              return (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setTimeModal({
                      open: true,
                      title: `وقت دخول — ${w.fullName}`,
                      mode: 'worker_in',
                      workerId: w.id,
                      initialValue: firstSeg?.in ?? data.shift.start,
                    })
                  }
                >
                  <Clock className="w-3 h-3" />
                  <bdi className="font-mono">
                    {firstSeg?.in ?? 'دخول'}
                    {firstSeg?.assumed ? '*' : ''}
                  </bdi>
                </Button>
              );
            },
          },
          {
            key: 'checkOut',
            header: 'الخروج',
            render: (w) => {
              const rec = recByWorker.get(w.id);
              const firstSeg = rec?.segments?.[0];
              const lastSeg = rec?.segments?.[rec.segments.length - 1];
              return (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setTimeModal({
                      open: true,
                      title: `وقت خروج — ${w.fullName}`,
                      mode: 'worker_out',
                      workerId: w.id,
                      initialValue: lastSeg?.out ?? data.shift.end,
                      minAllowed: firstSeg?.in,
                      minReason: firstSeg?.in ? `لا يمكن أن يسبق الخروج وقت الدخول (${firstSeg.in})` : undefined,
                    })
                  }
                >
                  <Clock className="w-3 h-3" />
                  <bdi className="font-mono">{lastSeg?.out ?? 'خروج'}</bdi>
                </Button>
              );
            },
          },
          {
            key: 'net',
            header: 'الصافي',
            align: 'end',
            render: (w) => {
              const rec = recByWorker.get(w.id);
              return (
                <div className="flex items-center justify-end gap-1 font-mono tabular-nums">
                  <span>{rec?.evaluated ? formatDuration(rec.evaluated.netMinutes) : '—'}</span>
                  {rec?.evaluated?.hasOverride && <Chip tone="warning">تجاوز</Chip>}
                  {rec?.evaluated?.isManualHours && <Chip tone="info">مباشر</Chip>}
                </div>
              );
            },
          },
          {
            key: 'ranges',
            header: 'نطاقات / تجاوز',
            render: (w) => {
              const rec = recByWorker.get(w.id);
              return (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setRangeModal({
                      open: true,
                      workerId: w.id,
                      workerName: w.fullName,
                      tab: rec?.manualMinutes !== undefined ? 'manual_hours' : 'ranges',
                    })
                  }
                >
                  <SlidersHorizontal className="w-3 h-3" style={{ color: 'var(--accent)' }} />
                  {(rec?.breaks?.length ?? 0) > 0 ? `${rec.breaks.length} نطاق` : 'تفصيل'}
                </Button>
              );
            },
          },
          {
            key: 'notes',
            header: 'ملاحظات والتنبيهات',
            render: (w) => {
              const rec = recByWorker.get(w.id);
              return (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                    {rec?.evaluated?.flags?.length
                      ? rec.evaluated.flags.map((f: any) => f.message).join(' · ')
                      : rec?.note ?? '—'}
                  </span>
                  {rec && data.dayLifecycle.state !== 'closed' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      title="حذف من اليوم"
                      aria-label={`حذف سجل ${w.fullName} من اليوم`}
                      onClick={() => {
                        setDeleteTarget({ id: rec.id, workerName: w.fullName });
                        setDeleteReason('حذف من سجل اليوم');
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--danger)' }} />
                    </Button>
                  )}
                </div>
              );
            },
          },
        ]}
        renderMobileCard={(w) => {
          const rec = recByWorker.get(w.id);
          const firstSeg = rec?.segments?.[0];
          const lastSeg = rec?.segments?.[rec.segments.length - 1];
          return (
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-[color:var(--text)]">{w.fullName}</p>
                  <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">{w.trade}</p>
                </div>
                <span className="font-mono text-[length:var(--text-caption)] tabular-nums text-[color:var(--text-2)]">
                  {rec?.evaluated ? formatDuration(rec.evaluated.netMinutes) : '—'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Select
                  value={rec?.status ?? ''}
                  onChange={(val) => val && handleStatusUpdate(w.id, val)}
                  options={statusOptions}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setTimeModal({
                      open: true,
                      title: `وقت دخول — ${w.fullName}`,
                      mode: 'worker_in',
                      workerId: w.id,
                      initialValue: firstSeg?.in ?? data.shift.start,
                    })
                  }
                >
                  <bdi className="font-mono">{firstSeg?.in ?? 'دخول'}</bdi>
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setTimeModal({
                      open: true,
                      title: `وقت خروج — ${w.fullName}`,
                      mode: 'worker_out',
                      workerId: w.id,
                      initialValue: lastSeg?.out ?? data.shift.end,
                      minAllowed: firstSeg?.in,
                    })
                  }
                >
                  <bdi className="font-mono">{lastSeg?.out ?? 'خروج'}</bdi>
                </Button>
              </div>
              {rec && data.dayLifecycle.state !== 'closed' && (
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      setDeleteTarget({ id: rec.id, workerName: w.fullName });
                      setDeleteReason('حذف من سجل اليوم');
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" /> حذف من اليوم
                  </Button>
                </div>
              )}
            </div>
          );
        }}
      />

      {showSoftDeleted && (data.softDeletedAttendance?.length ?? 0) > 0 && (
        <GroupedSection title={`سجلات حضور محذوفة لهذا اليوم (${data.softDeletedAttendance?.length ?? 0})`}>
          {(data.softDeletedAttendance ?? []).map((item) => {
            const w = data.workers.find((x) => x.id === item.workerId);
            return (
              <GroupedRow
                key={item.id}
                title={w?.fullName ?? item.workerSnapshotName ?? item.workerId}
                subtitle={`حُذف بواسطة ${item.deletedBy ?? 'مستخدم'} · ${item.deleteReason ?? ''}`}
                value={
                  data.dayLifecycle.state !== 'closed' ? (
                    <Button size="sm" variant="secondary" onClick={() => handleRestoreAttendance(item.id)}>
                      <RotateCcw className="w-3.5 h-3.5" /> استعادة
                    </Button>
                  ) : (
                    <Chip tone="neutral">اليوم مغلق</Chip>
                  )
                }
              />
            );
          })}
        </GroupedSection>
      )}

      <SheetOrDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`حذف سجل اليوم — ${deleteTarget?.workerName ?? ''}`}
        description="يُحذف سجل هذا اليوم فقط (حذف ناعم قابل للاستعادة)، ويبقى العامل محفوظاً في القاعدة الدائمة."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)}>إلغاء</Button>
            <Button type="submit" form="soft-delete-att-form" variant="destructive">تأكيد الحذف من اليوم</Button>
          </>
        }
      >
        <form id="soft-delete-att-form" onSubmit={handleConfirmSoftDelete} className="space-y-3">
          <Input
            label="سبب الحذف"
            required
            minLength={2}
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
          />
        </form>
      </SheetOrDialog>

      <TimeModal
        open={timeModal.open}
        title={timeModal.title}
        initialValue={timeModal.initialValue}
        minAllowed={timeModal.minAllowed}
        minReason={timeModal.minReason}
        onSelect={handleTimeSelected}
        onClose={() => setTimeModal((prev) => ({ ...prev, open: false }))}
      />

      {rangeModal && (
        <RangeModal
          open={rangeModal.open}
          workerName={rangeModal.workerName}
          initialTab={rangeModal.tab}
          initialBreaks={recByWorker.get(rangeModal.workerId)?.breaks ?? []}
          initialManualMinutes={recByWorker.get(rangeModal.workerId)?.manualMinutes}
          initialManualReason={recByWorker.get(rangeModal.workerId)?.manualReason}
          initialOverrides={recByWorker.get(rangeModal.workerId)?.overrides ?? []}
          breakKinds={breakKinds}
          onSaveRanges={async (breaks: BreakItem[]) => {
            const prev = recByWorker.get(rangeModal.workerId);
            await safeUpsertAttendance(
              {
                date: data.date,
                workerId: rangeModal.workerId,
                status: prev?.status ?? 'present',
                breaks,
                expectedVersion: prev?.version,
              },
              `نطاقات ${rangeModal.workerName}`,
              'تم حفظ النطاقات الزمنية'
            );
          }}
          onSaveManualHours={async (minutes, reason) => {
            const prev = recByWorker.get(rangeModal.workerId);
            await safeUpsertAttendance(
              {
                date: data.date,
                workerId: rangeModal.workerId,
                status: prev?.status ?? 'present',
                segments: minutes !== null ? [] : prev?.segments ?? [],
                manualMinutes: minutes,
                manualReason: reason || null,
                expectedVersion: prev?.version,
              },
              `ساعات مباشرة ${rangeModal.workerName}`,
              minutes === null ? 'تم إلغاء الساعات المباشرة' : 'تم اعتماد الساعات المباشرة'
            );
          }}
          onSaveOverride={async (ov: AttendanceOverride) => {
            const prev = recByWorker.get(rangeModal.workerId);
            const nextOverrides = [...(prev?.overrides ?? []).filter((x: AttendanceOverride) => x.field !== ov.field), ov];
            await safeUpsertAttendance(
              {
                date: data.date,
                workerId: rangeModal.workerId,
                status: prev?.status ?? 'present',
                overrides: nextOverrides,
                expectedVersion: prev?.version,
              },
              `تجاوز يدوي ${rangeModal.workerName}`,
              'تم تسجيل التجاوز المبرر'
            );
          }}
          onClose={() => setRangeModal(null)}
        />
      )}
    </div>
  );
};

export const ReconcileView: React.FC<{
  data: BootstrapData;
  onNavigate: (tab: string) => void;
  onRefresh: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
}> = ({ data, onNavigate, onRefresh, onError, onToast }) => {
  const presentRecs = data.attendance.filter((a) => a.status === 'present');
  const unassigned = presentRecs.filter((a) => !a.groupId);
  const incompleteTimes = presentRecs.filter(
    (a) => a.evaluated && !a.evaluated.complete && a.manualMinutes === undefined
  );
  const rollCallSet = new Set((data.dayLifecycle?.rollCallNames ?? []).map((n) => normalizeArabic(n)));
  const distributedWithoutRollCall = presentRecs.filter((r) => {
    const w = data.workers.find((x) => x.id === r.workerId);
    if (!w || rollCallSet.size === 0) return false;
    return !rollCallSet.has(normalizeArabic(w.fullName));
  });

  const handleQuickMarkAbsent = async (workerId: string) => {
    try {
      await apiRequest('/api/attendance/upsert', {
        method: 'POST',
        body: { date: data.date, workerId, status: 'absent' },
      });
      onToast('تم تحويل الحالة إلى غائب');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <BentoCard
          title="حاضرون بدون مجموعة"
          subtitle={`بتاريخ ${data.date}`}
        >
          <HeroStat
            value={unassigned.length}
            trend={
              unassigned.length > 0
                ? { text: 'يحتاج توزيعاً', positive: false }
                : { text: 'مكتمل', positive: true }
            }
          />
        </BentoCard>
        <BentoCard
          title="أوقات ناقصة"
          subtitle="دخول / خروج / ساعات مباشر"
        >
          <HeroStat
            value={incompleteTimes.length}
            trend={
              incompleteTimes.length > 0
                ? { text: 'يمنع الإغلاق التام', positive: false }
                : { text: 'مكتمل', positive: true }
            }
          />
        </BentoCard>
        <BentoCard
          title="موزعون خارج قائمة التفقد"
          subtitle="مطابقة التفقد الصباحي مع المشرفين"
        >
          <HeroStat value={distributedWithoutRollCall.length} />
        </BentoCard>
      </div>

      {unassigned.length > 0 && (
        <GroupedSection
          title={`عمال في التفقد بدون توزيع (${unassigned.length})`}
          action={
            <Button size="sm" variant="secondary" onClick={() => onNavigate('distribution')}>
              انتقل للتوزيع
            </Button>
          }
        >
          {unassigned.map((r) => {
            const w = data.workers.find((x) => x.id === r.workerId);
            if (!w) return null;
            return (
              <GroupedRow
                key={r.id}
                icon={<AlertTriangle className="w-4 h-4" style={{ color: 'var(--warning)' }} />}
                title={w.fullName}
                value={
                  <Button size="sm" variant="destructive" onClick={() => handleQuickMarkAbsent(w.id)}>
                    تعيين غائب
                  </Button>
                }
              />
            );
          })}
        </GroupedSection>
      )}

      {incompleteTimes.length > 0 && (
        <GroupedSection
          title={`سجلات بأوقات غير مكتملة (${incompleteTimes.length})`}
          action={
            <Button size="sm" variant="secondary" onClick={() => onNavigate('attendance')}>
              إكمال من شاشة الحضور
            </Button>
          }
        >
          {incompleteTimes.map((r) => {
            const w = data.workers.find((x) => x.id === r.workerId);
            return (
              <GroupedRow
                key={r.id}
                title={w?.fullName ?? r.workerId}
                value={<Chip tone="danger">يحتاج خروج أو إدخال ساعات مباشر</Chip>}
              />
            );
          })}
        </GroupedSection>
      )}
    </div>
  );
};
