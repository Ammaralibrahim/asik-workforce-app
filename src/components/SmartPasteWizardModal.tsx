import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Plus,
  Search,
  Sparkles,
  Star,
  UserPlus,
} from 'lucide-react';
import { apiRequest } from '../client/api.ts';
import type { OperationResult } from '../core/operation-result.ts';
import type { MatchDecision, SmartPasteResult } from '../core/smart-paste.ts';
import type { BootstrapData } from '../views/TodayAndWorkersViews.tsx';
import { OperationResultPanel } from './OperationResultPanel.tsx';
import {
  Button,
  Chip,
  Combobox,
  DropdownOption,
  GroupedSection,
  Input,
  SegmentedControl,
  Select,
  SheetOrDialog,
} from './ui/index.ts';

interface SmartPasteWizardModalProps {
  open: boolean;
  mode: 'rollcall' | 'distribution';
  initialGroupId?: string;
  data: BootstrapData;
  onRefresh: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
  onEditWorker?: (workerId: string) => void;
  onClose: () => void;
}

interface WizardTab {
  id: string;
  groupId: string;
  text: string;
  preview: {
    pasteHash: string;
    duplicatePaste: boolean;
    parsed: SmartPasteResult;
    matches: MatchDecision[];
    prevDate: string | null;
    missingFromYesterday: string[];
  } | null;
  selections: Record<string, string>;
  createNewNames: Record<string, boolean>;
  conflictModes: Record<string, 'replace' | 'keep' | 'append_segment'>;
  allowDup: boolean;
}

const DRAFT_STORAGE_PREFIX = 'asik_smartpaste_draft_';

export const SmartPasteWizardModal: React.FC<SmartPasteWizardModalProps> = ({
  open,
  mode,
  initialGroupId,
  data,
  onRefresh,
  onError,
  onToast,
  onEditWorker,
  onClose,
}) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(mode === 'rollcall' ? 2 : 1);
  const [groupSearch, setGroupSearch] = useState('');
  const [favorites, setFavorites] = useState<string[]>([]);
  const [tabs, setTabs] = useState<WizardTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [opResult, setOpResult] = useState<OperationResult | null>(null);
  const [createdNamesReport, setCreatedNamesReport] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    const draftKey = `${DRAFT_STORAGE_PREFIX}${data.date}_${mode}`;
    let savedText = '';
    try {
      savedText = sessionStorage.getItem(draftKey) ?? '';
    } catch {
      // ignore
    }
    const firstId = 'tab-1';
    const defGroup = initialGroupId ?? (mode === 'distribution' ? data.groups[0]?.id ?? '' : '');
    setTabs([
      {
        id: firstId,
        groupId: defGroup,
        text: savedText,
        preview: null,
        selections: {},
        createNewNames: {},
        conflictModes: {},
        allowDup: false,
      },
    ]);
    setActiveTabId(firstId);
    setStep(mode === 'rollcall' ? 2 : initialGroupId ? 2 : 1);
    setOpResult(null);
    setCreatedNamesReport([]);
  }, [open, mode, initialGroupId, data.date, data.groups]);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  const updateActiveTab = (patch: Partial<WizardTab>) => {
    setTabs((prev) => prev.map((t) => (t.id === activeTab?.id ? { ...t, ...patch } : t)));
  };

  useEffect(() => {
    if (!open || !activeTab) return;
    try {
      sessionStorage.setItem(`${DRAFT_STORAGE_PREFIX}${data.date}_${mode}`, activeTab.text);
    } catch {
      // ignore
    }
  }, [open, activeTab?.text, data.date, mode]);

  const filteredGroups = useMemo(() => {
    const active = data.groups.filter((g) => g.active !== false);
    const q = groupSearch.trim().toLowerCase();
    const sorted = [...active].sort((a, b) => {
      const fa = favorites.includes(a.id) ? 0 : 1;
      const fb = favorites.includes(b.id) ? 0 : 1;
      return fa - fb;
    });
    if (!q) return sorted;
    return sorted.filter(
      (g) => g.name.toLowerCase().includes(q) || g.aliases.some((al) => al.toLowerCase().includes(q))
    );
  }, [data.groups, groupSearch, favorites]);

  const workerBaseOptions = useMemo<DropdownOption[]>(
    () =>
      data.workers
        .filter((w) => includeInactive || w.status === 'active')
        .map((w) => ({
          value: w.id,
          label: w.fullName,
          subtitle: `${w.employeeNo} · ${w.trade}${w.status !== 'active' ? ' (غير فعّال)' : ''}`,
          keywords: w.aliases,
        })),
    [data.workers, includeInactive]
  );

  if (!activeTab) return null;

  const activeGroup = data.groups.find((g) => g.id === activeTab.groupId);

  const handleAnalyzeTab = async () => {
    if (!activeTab.text.trim()) return;
    try {
      const res = await apiRequest<NonNullable<WizardTab['preview']>>(
        '/api/attendance/smart-paste/preview',
        {
          method: 'POST',
          body: {
            date: data.date,
            text: activeTab.text,
            targetGroupId: activeTab.groupId || undefined,
            includeInactive,
          },
        }
      );
      const initSel: Record<string, string> = {};
      const initNew: Record<string, boolean> = {};
      const initModes: Record<string, 'replace' | 'keep' | 'append_segment'> = {};

      res.matches.forEach((m, idx) => {
        const key = `${idx}:${m.entry.cleanName}`;
        if (m.selectedWorkerId) {
          initSel[key] = m.selectedWorkerId;
          initModes[key] = 'replace';
        } else if (m.status === 'unmatched') {
          initNew[key] = true;
        }
      });

      updateActiveTab({
        preview: res,
        selections: initSel,
        createNewNames: initNew,
        conflictModes: initModes,
        allowDup: false,
      });
      setStep(3);
    } catch (err) {
      onError(err);
    }
  };

  const handleAddSupervisorTab = () => {
    const newId = `tab-${tabs.length + 1}`;
    setTabs([
      ...tabs,
      {
        id: newId,
        groupId: data.groups[0]?.id ?? '',
        text: '',
        preview: null,
        selections: {},
        createNewNames: {},
        conflictModes: {},
        allowDup: false,
      },
    ]);
    setActiveTabId(newId);
    setStep(1);
  };

  const handleCommitAllTabs = async () => {
    const readyTabs = tabs.filter((t) => t.preview);
    if (readyTabs.length === 0) return;

    try {
      let lastRes: OperationResult | null = null;
      const created: string[] = [];

      for (const t of readyTabs) {
        if (!t.preview) continue;
        const operations: any[] = [];
        let entryIdx = 0;

        for (const block of t.preview.parsed.blocks) {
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
                groupId: t.groupId || undefined,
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
            const workerId = t.selections[key];
            const shouldCreate = t.createNewNames[key] && !workerId;
            if (!workerId && !shouldCreate) continue;
            if (shouldCreate) created.push(entry.cleanName);

            operations.push({
              workerId: workerId || undefined,
              createWorkerName: shouldCreate ? entry.cleanName : undefined,
              groupId: block.groupHeader ?? (t.groupId || undefined),
              directiveKind: kind,
              time,
              breakFrom,
              breakTo,
              conflictMode: t.conflictModes[key] ?? 'replace',
            });
          }
        }

        lastRes = await apiRequest<OperationResult>('/api/attendance/smart-paste/apply', {
          method: 'POST',
          body: {
            date: data.date,
            pasteHash: t.preview.pasteHash,
            allowDuplicateOverride: t.allowDup,
            operations,
          },
        });
      }

      try {
        sessionStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${data.date}_${mode}`);
      } catch {
        // ignore
      }
      setCreatedNamesReport(created);
      setOpResult(lastRes);
      setStep(4);
      onToast('تم تطبيق اللصق الذكي بنجاح');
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
      onClose();
    } catch (err) {
      onError(err);
    }
  };

  const stepOptions = [
    ...(mode === 'distribution' ? [{ id: '1', label: '1. المشرف' }] : []),
    { id: '2', label: mode === 'distribution' ? '2. النص' : '1. النص' },
    { id: '3', label: mode === 'distribution' ? '3. المطابقة' : '2. المطابقة' },
    { id: '4', label: mode === 'distribution' ? '4. النتيجة' : '3. النتيجة' },
  ];

  return (
    <SheetOrDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={
        mode === 'rollcall'
          ? 'معالج التفقد الصباحي — لصق ذكي'
          : 'معالج توزيع العمال على المشرفين'
      }
      description={`تاريخ ${data.date}${activeGroup ? ` · ${activeGroup.name}` : ''}`}
      size="lg"
    >
      <div className="space-y-4">
        {/* Stepper & Multi-Supervisor Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <SegmentedControl
            value={String(step)}
            onChange={(id) => {
              const num = Number(id) as 1 | 2 | 3 | 4;
              if (num === 4 && !opResult) return;
              setStep(num);
            }}
            options={stepOptions}
          />

          {mode === 'distribution' && (
            <div className="flex flex-wrap items-center gap-1.5">
              {tabs.map((t, i) => {
                const gName =
                  data.groups.find((g) => g.id === t.groupId)?.name ?? `مشرف ${i + 1}`;
                const active = t.id === activeTab.id;
                return (
                  <Button
                    key={t.id}
                    size="sm"
                    variant={active ? 'primary' : 'secondary'}
                    onClick={() => setActiveTabId(t.id)}
                  >
                    {gName} {t.preview ? `(${t.preview.matches.length})` : ''}
                  </Button>
                );
              })}
              <Button size="sm" variant="ghost" onClick={handleAddSupervisorTab}>
                <Plus className="w-3.5 h-3.5" /> مشرف آخر
              </Button>
            </div>
          )}
        </div>

        {/* STEP 1: Supervisor Picker */}
        {step === 1 && mode === 'distribution' && (
          <div className="space-y-3">
            <Input
              leadingIcon={<Search className="w-4 h-4" />}
              value={groupSearch}
              onChange={(e) => setGroupSearch(e.target.value)}
              placeholder="ابحث عن اسم المشرف أو المجموعة أو الورشة..."
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {filteredGroups.map((g) => {
                const isFav = favorites.includes(g.id);
                const selected = activeTab.groupId === g.id;
                return (
                  <div
                    key={g.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      updateActiveTab({ groupId: g.id });
                      setStep(2);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        updateActiveTab({ groupId: g.id });
                        setStep(2);
                      }
                    }}
                    style={
                      selected
                        ? {
                            backgroundColor: 'var(--accent-soft)',
                            borderColor: 'var(--accent-500)',
                          }
                        : {
                            backgroundColor: 'var(--surface-2)',
                            borderColor: 'var(--line)',
                          }
                    }
                    className="squircle-lg p-3 border cursor-pointer flex items-center justify-between gap-2 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-[length:var(--text-footnote)] font-semibold text-[color:var(--text)] truncate">
                        {g.name}
                      </p>
                      <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                        {g.kind}
                      </p>
                    </div>
                    <Button
                      variant="icon"
                      size="sm"
                      title="تثبيت في المفضلة"
                      aria-label="تثبيت في المفضلة"
                      onClick={(e) => {
                        e.stopPropagation();
                        setFavorites((prev) =>
                          prev.includes(g.id) ? prev.filter((x) => x !== g.id) : [...prev, g.id]
                        );
                      }}
                    >
                      <Star
                        className="w-3.5 h-3.5"
                        style={{ color: isFav ? 'var(--warning)' : 'var(--text-3)' }}
                      />
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* STEP 2: WhatsApp Paste */}
        {step === 2 && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                الصق رسالة الواتساب كما وصلتك (المسودة تُحفظ تلقائياً).
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  updateActiveTab({
                    text: '1. أحمد محمود العلي\n2. خالد حسن الديب\n3. سامر يوسف\nدخلوا الساعة 7 صباحا\n\nالكل استراحة من 12 إلى 1 ما عدا سامر',
                  })
                }
              >
                إدراج مثال توضيحي
              </Button>
            </div>

            <textarea
              rows={8}
              autoFocus
              value={activeTab.text}
              onChange={(e) => updateActiveTab({ text: e.target.value })}
              placeholder={'مثال:\n1. محمد علي\n2. سعيد حسن\nدخلوا الساعة 7:30 صباحا'}
              style={{
                backgroundColor: 'var(--surface-2)',
                borderColor: 'var(--line)',
                color: 'var(--text)',
              }}
              className="squircle-md w-full p-3.5 text-[length:var(--text-body)] border focus:outline-none focus:border-[color:var(--accent-solid)]"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                {mode === 'distribution' && (
                  <Button variant="secondary" onClick={() => setStep(1)}>
                    <ArrowRight className="w-4 h-4" /> تغيير المشرف
                  </Button>
                )}
                <label className="inline-flex items-center gap-2 text-[length:var(--text-caption)] text-[color:var(--text-2)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeInactive}
                    onChange={(e) => setIncludeInactive(e.target.checked)}
                  />
                  تضمين المعطلين والمؤرشفين
                </label>
              </div>
              <Button
                variant="primary"
                disabled={!activeTab.text.trim()}
                onClick={handleAnalyzeTab}
              >
                <Sparkles className="w-4 h-4" />
                تحليل ومطابقة الأسماء
              </Button>
            </div>
          </div>
        )}

        {/* STEP 3: Review & Matching */}
        {step === 3 && activeTab.preview && (
          <div className="space-y-3">
            {activeTab.preview.duplicatePaste && (
              <div
                style={{
                  backgroundColor: 'var(--warning-soft)',
                  borderColor: 'var(--line)',
                }}
                className="squircle-md p-3 border flex items-center justify-between gap-3 text-[length:var(--text-caption)]"
              >
                <span className="font-medium text-[color:var(--warning)]">
                  تنبيه: تم لصق نفس الرسالة مسبقاً ليوم <bdi>{data.date}</bdi>.
                </span>
                <label className="inline-flex items-center gap-1.5 text-[color:var(--text)]">
                  <input
                    type="checkbox"
                    checked={activeTab.allowDup}
                    onChange={(e) => updateActiveTab({ allowDup: e.target.checked })}
                  />
                  السماح بالتطبيق مرة أخرى
                </label>
              </div>
            )}

            {activeTab.preview.parsed.warnings.length > 0 && (
              <div
                style={{ backgroundColor: 'var(--warning-soft)' }}
                className="squircle-md p-3 text-[length:var(--text-caption)] text-[color:var(--warning)] space-y-1"
              >
                {activeTab.preview.parsed.warnings.map((w, i) => (
                  <p key={i}>• {w}</p>
                ))}
              </div>
            )}

            {activeTab.preview.missingFromYesterday.length > 0 && (
              <div
                style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
                className="squircle-md border p-3 text-[length:var(--text-caption)] text-[color:var(--text-2)]"
              >
                غائب عن يوم العمل السابق (<bdi>{activeTab.preview.prevDate}</bdi>):{' '}
                {activeTab.preview.missingFromYesterday.join('، ')}
              </div>
            )}

            <GroupedSection title={`نتائج المطابقة (${activeTab.preview.matches.length})`}>
              {activeTab.preview.matches.map((m, idx) => {
                const key = `${idx}:${m.entry.cleanName}`;
                const selectedId = activeTab.selections[key] ?? '';
                const isCreate = activeTab.createNewNames[key] ?? false;
                const topCand = m.candidates[0];
                const existingRec = selectedId
                  ? data.attendance.find((a) => a.workerId === selectedId)
                  : undefined;

                // Prioritize top match candidates first in Combobox
                const candIds = new Set(m.candidates.slice(0, 3).map((c) => c.workerId));
                const prioritizedOptions: DropdownOption[] = [
                  ...m.candidates.slice(0, 3).map((c: any) => {
                    const scorePct = c.score > 1 ? Math.round(c.score) : Math.round(c.score * 100);
                    const lastSeenNote = c.lastSeen ? ` · آخر حضور: ${c.lastSeen}` : '';
                    const countNote = c.attendanceCount ? ` (${c.attendanceCount} سجل)` : '';
                    return {
                      value: c.workerId,
                      label: c.fullName,
                      subtitle: `${scorePct}% · ${c.reason}${lastSeenNote}${countNote}`,
                      favorite: true,
                    };
                  }),
                  ...workerBaseOptions.filter((o) => !candIds.has(o.value)),
                ];
                const activeCand = (m.candidates.find((c) => c.workerId === selectedId) ?? topCand) as any;

                return (
                  <div key={key} className="p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-[length:var(--text-body)] font-semibold text-[color:var(--text)]">
                          {m.entry.cleanName}
                        </p>
                        {topCand && topCand.differences.length > 0 && (
                          <p className="text-[length:var(--text-caption)] text-[color:var(--warning)]">
                            {topCand.differences.join(' · ')}
                          </p>
                        )}
                        {activeCand?.lastSeen && (
                          <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                            آخر حضور: <bdi>{activeCand.lastSeen}</bdi>
                            {activeCand.attendanceCount ? ` (${activeCand.attendanceCount} يوم)` : ''}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {activeCand?.isReturning && (
                          <Chip tone="info">عائد بعد غياب {activeCand.daysSinceLastPresent} يوم</Chip>
                        )}
                        {existingRec ? (
                          <Chip tone="warning" icon={<AlertTriangle className="w-3 h-3" />}>
                            مسجل مسبقاً اليوم
                          </Chip>
                        ) : (
                          <Chip tone="success" dot>
                            جاهز للتطبيق
                          </Chip>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 items-center">
                      <Combobox
                        ariaLabel={`مطابقة ${m.entry.cleanName}`}
                        placeholder="— غير مطابق / اختر عاملاً —"
                        value={selectedId}
                        onChange={(val) => {
                          const nextSel = { ...activeTab.selections, [key]: val };
                          const nextNew = { ...activeTab.createNewNames };
                          if (val) nextNew[key] = false;
                          updateActiveTab({ selections: nextSel, createNewNames: nextNew });
                        }}
                        options={prioritizedOptions}
                      />

                      {existingRec ? (
                        <Select
                          ariaLabel={`معالجة تعارض ${m.entry.cleanName}`}
                          value={activeTab.conflictModes[key] ?? 'replace'}
                          onChange={(val) =>
                            updateActiveTab({
                              conflictModes: {
                                ...activeTab.conflictModes,
                                [key]: val as 'replace' | 'keep' | 'append_segment',
                              },
                            })
                          }
                          options={[
                            { value: 'replace', label: 'تحديث بالوقت الجديد' },
                            { value: 'append_segment', label: 'إضافة فترتين (مجزأ)' },
                            { value: 'keep', label: 'الاحتفاظ بالسجل الحالي' },
                          ]}
                        />
                      ) : (
                        !selectedId && (
                          <label className="inline-flex items-center gap-2 text-[length:var(--text-caption)] text-[color:var(--success)] cursor-pointer px-1">
                            <input
                              type="checkbox"
                              checked={isCreate}
                              onChange={(e) =>
                                updateActiveTab({
                                  createNewNames: {
                                    ...activeTab.createNewNames,
                                    [key]: e.target.checked,
                                  },
                                })
                              }
                            />
                            <UserPlus className="w-3.5 h-3.5" /> إنشاء كعامل جديد
                          </label>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </GroupedSection>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button variant="secondary" onClick={() => setStep(2)}>
                <ArrowRight className="w-4 h-4" /> تعديل النص
              </Button>
              <div className="flex flex-wrap items-center gap-2">
                {mode === 'distribution' && (
                  <Button variant="secondary" onClick={handleAddSupervisorTab}>
                    + مشرف آخر قبل الاعتماد
                  </Button>
                )}
                <Button variant="primary" onClick={handleCommitAllTabs}>
                  <CheckCircle2 className="w-4 h-4" />
                  اعتماد وتطبيق الكل ({tabs.filter((t) => t.preview).length} تبويب)
                  <ArrowLeft className="w-4 h-4" />
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* STEP 4: Result + Undo */}
        {step === 4 && (
          <div className="space-y-4">
            <OperationResultPanel
              result={opResult}
              onUndo={handleUndo}
              onDismiss={() => setOpResult(null)}
            />

            {createdNamesReport.length > 0 && (
              <div
                style={{
                  backgroundColor: 'var(--warning-soft)',
                  borderColor: 'var(--separator)',
                }}
                className="squircle-md p-3.5 border space-y-2 text-[length:var(--text-footnote)]"
              >
                <p className="font-semibold text-[color:var(--warning)]">
                  تم إنشاء {createdNamesReport.length} عامل جديد تلقائياً:
                </p>
                <p className="text-[color:var(--text-2)]">
                  {createdNamesReport.join(' · ')} — يمكنك استكمال بياناتهم الآن أو لاحقاً من دليل العمال.
                </p>
                {onEditWorker && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      onClose();
                      onEditWorker('');
                    }}
                  >
                    الانتقال لملف العمال لاستكمال البيانات
                  </Button>
                )}
              </div>
            )}

            <div className="flex justify-end">
              <Button variant="primary" onClick={onClose}>
                إغلاق المعالج
              </Button>
            </div>
          </div>
        )}
      </div>
    </SheetOrDialog>
  );
};
