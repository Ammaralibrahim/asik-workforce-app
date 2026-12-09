import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Edit3,
  GitMerge,
  GripVertical,
  Plus,
  Power,
  PowerOff,
  Search,
  Trash2,
  Truck,
} from 'lucide-react';
import { apiRequest } from '../client/api.ts';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import {
  EquipmentFormModal,
  MergeEquipmentModal,
} from '../components/EquipmentModals.tsx';
import {
  BentoCard,
  Button,
  Chip,
  Combobox,
  type DropdownOption,
  EmptyState,
  GroupedRow,
  GroupedSection,
  HeroStat,
  IconButton,
  Input,
  SegmentedControl,
  SheetOrDialog,
} from '../components/ui/index.ts';
import { normalizeArabic } from '../core/arabic.ts';
import type { Contractor, EquipmentItem } from '../server/types.ts';
import type { BootstrapData } from './TodayAndWorkersViews.tsx';

export const FleetManagerView: React.FC<{
  data: BootstrapData;
  onRefresh: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
  onOpenExtractedReview?: () => void;
}> = ({ data, onRefresh, onError, onToast, onOpenExtractedReview }) => {
  const [search, setSearch] = useState('');
  const [contractorFilter, setContractorFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'active' | 'daily' | 'temporary' | 'disabled' | 'archived'
  >('all');

  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<'create' | 'edit'>('create');
  const [editingEquipment, setEditingEquipment] = useState<EquipmentItem | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeSourceId, setMergeSourceId] = useState<string | undefined>(undefined);

  // Add contractor inline state
  const [addCtrOpen, setAddCtrOpen] = useState(false);
  const [newCtrName, setNewCtrName] = useState('');
  const [newCtrClass, setNewCtrClass] = useState('');

  // Effective-date disable modal
  const [disableModal, setDisableModal] = useState<{
    equipment: EquipmentItem;
    effectiveDate: string;
    reason: string;
  } | null>(null);

  // Hard delete reference check modal
  const [deleteCheck, setDeleteCheck] = useState<{
    equipment: EquipmentItem;
    canHardDelete: boolean;
    references: string[];
  } | null>(null);

  const [dragId, setDragId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  const sortedEquipment = useMemo<EquipmentItem[]>(() => {
    return [...(data.equipment as EquipmentItem[])].sort((a, b) => {
      const sa = a.sortOrder ?? 9999;
      const sb = b.sortOrder ?? 9999;
      if (sa !== sb) return sa - sb;
      return a.name.localeCompare(b.name, 'ar');
    });
  }, [data.equipment]);

  const contractorMap = useMemo(
    () => new Map((data.contractors as Contractor[]).map((c) => [c.id, c])),
    [data.contractors]
  );

  const contractorFilterOptions = useMemo<DropdownOption[]>(
    () => [
      { value: '', label: 'جميع المقاولين والجهات' },
      ...(data.contractors as Contractor[]).map((c) => ({
        value: c.id,
        label: c.name,
        subtitle: c.classification || undefined,
      })),
    ],
    [data.contractors]
  );

  const filtered = useMemo(() => {
    const q = normalizeArabic(search);
    return sortedEquipment.filter((eq) => {
      const lifecycle = eq.status ?? (eq.active === false ? 'disabled' : 'active');
      if (statusFilter === 'active' && lifecycle !== 'active') return false;
      if (statusFilter === 'daily' && (lifecycle !== 'active' || eq.isTemporary || eq.isDaily === false)) {
        return false;
      }
      if (statusFilter === 'temporary' && !eq.isTemporary) return false;
      if (statusFilter === 'disabled' && lifecycle !== 'disabled') return false;
      if (statusFilter === 'archived' && lifecycle !== 'archived') return false;
      if (contractorFilter && eq.contractorId !== contractorFilter) return false;

      if (q) {
        const ctrName = eq.contractorId ? contractorMap.get(eq.contractorId)?.name ?? '' : '';
        const hay = normalizeArabic(`${eq.name} ${eq.code} ${eq.equipmentClass} ${ctrName}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sortedEquipment, statusFilter, contractorFilter, search, contractorMap]);

  const stats = useMemo(() => {
    const active = sortedEquipment.filter((e) => (e.status ?? (e.active === false ? 'disabled' : 'active')) === 'active');
    const daily = active.filter((e) => e.isDaily !== false && !e.isTemporary);
    const temporary = active.filter((e) => e.isTemporary);
    return {
      total: sortedEquipment.length,
      daily: daily.length,
      temporary: temporary.length,
      contractors: data.contractors.length,
    };
  }, [sortedEquipment, data.contractors.length]);

  const handleReorder = async (nextOrderedIds: string[]) => {
    setReordering(true);
    try {
      await apiRequest('/api/equipment/reorder', {
        method: 'POST',
        body: { orderedIds: nextOrderedIds },
      });
      onToast('تم تحديث ترتيب ظهور الآليات في الاستمارة اليومية');
      onRefresh();
    } catch (err) {
      onError(err);
    } finally {
      setReordering(false);
    }
  };

  const moveItem = (equipmentId: string, direction: -1 | 1) => {
    const ids = sortedEquipment.map((e) => e.id);
    const idx = ids.indexOf(equipmentId);
    if (idx < 0) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= ids.length) return;
    const next = [...ids];
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    handleReorder(next);
  };

  const handleDropOn = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const ids = sortedEquipment.map((e) => e.id);
    const fromIdx = ids.indexOf(dragId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...ids];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setDragId(null);
    handleReorder(next);
  };

  const handlePromoteToDaily = async (eq: EquipmentItem) => {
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
      onToast(`تم تثبيت «${eq.name}» ضمن الأسطول اليومي الدائم`);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleConfirmDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disableModal) return;
    try {
      await apiRequest('/api/lifecycle/state', {
        method: 'POST',
        body: {
          entityType: 'equipment',
          entityId: disableModal.equipment.id,
          targetState: 'disabled',
          effectiveDate: disableModal.effectiveDate,
          reason: disableModal.reason.trim() || 'تعطيل آلية من الخدمة',
        },
      });
      onToast(
        `تم تعطيل «${disableModal.equipment.name}» اعتباراً من ${disableModal.effectiveDate} مع حفظ الأيام السابقة`
      );
      setDisableModal(null);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleReactivateOrArchive = async (eq: EquipmentItem, targetState: 'active' | 'archived') => {
    try {
      await apiRequest('/api/lifecycle/state', {
        method: 'POST',
        body: {
          entityType: 'equipment',
          entityId: eq.id,
          targetState,
          reason: targetState === 'active' ? 'إعادة تفعيل الآلية في الأسطول' : 'أرشفة الآلية',
        },
      });
      onToast(targetState === 'active' ? `تمت إعادة تفعيل «${eq.name}»` : `تمت أرشفة «${eq.name}»`);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const openDeleteCheck = async (eq: EquipmentItem) => {
    try {
      const ref = await apiRequest<{ canHardDelete: boolean; references: string[] }>(
        `/api/lifecycle/references?entityType=equipment&entityId=${eq.id}`
      );
      setDeleteCheck({ equipment: eq, ...ref });
    } catch (err) {
      onError(err);
    }
  };

  const handleHardDelete = async () => {
    if (!deleteCheck) return;
    try {
      await apiRequest(`/api/lifecycle/equipment/${deleteCheck.equipment.id}`, {
        method: 'DELETE',
      });
      setDeleteCheck(null);
      onToast('تم حذف الآلية غير المرتبطة بأي سجلات يومية');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleCreateContractor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCtrName.trim()) return;
    try {
      await apiRequest('/api/contractors', {
        method: 'POST',
        body: {
          name: newCtrName.trim(),
          classification: newCtrClass.trim() || undefined,
        },
      });
      setNewCtrName('');
      setNewCtrClass('');
      setAddCtrOpen(false);
      onToast('تمت إضافة الجهة / المقاول بنجاح');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Bento Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <BentoCard title="الأسطول اليومي الثابت" icon={<Truck className="w-4 h-4" />}>
          <HeroStat value={stats.daily} dimSuffix="آلية" caption="تظهر يومياً في السجل" />
        </BentoCard>
        <BentoCard title="الآليات المؤقتة / الطارئة" icon={<CalendarClock className="w-4 h-4" />}>
          <HeroStat value={stats.temporary} dimSuffix="آلية" caption="مضافة ليوم محدد فقط" />
        </BentoCard>
        <BentoCard title="الجهات والمقاولون" icon={<CheckCircle2 className="w-4 h-4" />}>
          <HeroStat value={stats.contractors} dimSuffix="جهة" caption="أقسام الاستمارة الورقية" />
        </BentoCard>
        <BentoCard title="إجمالي سجل الآليات">
          <HeroStat value={stats.total} dimSuffix="معرّف" caption="شامل المؤرشفة والمعطلة" />
        </BentoCard>
      </div>

      {/* Controls Bar */}
      <GroupedSection
        title="إدارة الأسطول اليومي والترتيب"
        subtitle="عدّل الترتيب، ثبّت الآليات الدائمة، أضف آلية أو جهة جديدة، أو عطّل آلية اعتباراً من تاريخ محدد دون كسر تقارير الأيام السابقة."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {onOpenExtractedReview && (
              <Button size="sm" variant="secondary" onClick={onOpenExtractedReview}>
                <ClipboardCheck className="w-3.5 h-3.5" />
                مراجعة الأسطول المستخرج
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => setAddCtrOpen(true)}>
              <Plus className="w-3.5 h-3.5" />
              جهة جديدة
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={sortedEquipment.length < 2}
              onClick={() => {
                setMergeSourceId(undefined);
                setMergeOpen(true);
              }}
            >
              <GitMerge className="w-3.5 h-3.5" />
              دمج مكرر
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                setEditingEquipment(null);
                setFormMode('create');
                setFormOpen(true);
              }}
            >
              <Plus className="w-4 h-4" />
              آلة جديدة
            </Button>
          </div>
        }
      >
        <div className="p-3.5 space-y-3">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
            <div className="lg:col-span-5">
              <SegmentedControl
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                  { id: 'all', label: 'الكل' },
                  { id: 'daily', label: 'يومية' },
                  { id: 'temporary', label: 'مؤقتة' },
                  { id: 'disabled', label: 'معطلة' },
                  { id: 'archived', label: 'مؤرشفة' },
                ]}
              />
            </div>
            <div className="lg:col-span-4">
              <Combobox
                placeholder="تصفية حسب الجهة / المقاول"
                value={contractorFilter}
                onChange={setContractorFilter}
                options={contractorFilterOptions}
              />
            </div>
            <div className="lg:col-span-3">
              <Input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                leadingIcon={<Search className="w-4 h-4" />}
                placeholder="بحث بالاسم أو النوع..."
              />
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              title="لا توجد آليات مطابقة"
              subtitle="أضف آلية جديدة للأسطول اليومي أو عدّل معايير التصفية."
              icon={<Truck className="w-5 h-5" />}
            />
          ) : (
            <div className="space-y-2">
              {filtered.map((eq, idx) => {
                const lifecycle = eq.status ?? (eq.active === false ? 'disabled' : 'active');
                const ctrName = eq.contractorId
                  ? contractorMap.get(eq.contractorId)?.name ?? 'بدون مقاول'
                  : 'ملك الشركة';

                return (
                  <div
                    key={eq.id}
                    draggable={!reordering && statusFilter === 'all' && !search && !contractorFilter}
                    onDragStart={() => setDragId(eq.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleDropOn(eq.id)}
                    style={{
                      backgroundColor: 'var(--surface-2)',
                      borderColor: dragId === eq.id ? 'var(--accent-solid)' : 'var(--line)',
                    }}
                    className="squircle-md border px-3 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="text-[color:var(--text-3)] cursor-grab hidden sm:inline-flex"
                        title="اسحب لتغيير الترتيب أو استخدم أزرار الأسهم"
                      >
                        <GripVertical className="w-4 h-4" />
                      </span>
                      <span
                        style={{ backgroundColor: 'var(--surface-3)', color: 'var(--text-2)' }}
                        className="w-7 h-7 rounded-full flex items-center justify-center font-mono text-[length:var(--text-caption)] tabular-nums shrink-0"
                      >
                        {eq.sortOrder ?? idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-[length:var(--text-body)] text-[color:var(--text)]">
                            {eq.name}
                          </span>
                          {eq.code && (
                            <bdi className="font-mono text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                              ({eq.code})
                            </bdi>
                          )}
                          {eq.isTemporary ? (
                            <Chip tone="warning">طارئة · {eq.temporaryDate}</Chip>
                          ) : eq.isDaily !== false ? (
                            <Chip tone="accent">يومية</Chip>
                          ) : (
                            <Chip tone="neutral">غير يومية</Chip>
                          )}
                          {lifecycle !== 'active' && (
                            <Chip tone={lifecycle === 'disabled' ? 'danger' : 'neutral'} dot>
                              {lifecycle === 'disabled'
                                ? `معطلة${eq.disabledEffectiveDate ? ` من ${eq.disabledEffectiveDate}` : ''}`
                                : 'مؤرشفة'}
                            </Chip>
                          )}
                        </div>
                        <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] truncate">
                          {ctrName} · {eq.equipmentClass}
                          {eq.createdEffectiveDate ? ` · اعتباراً من ${eq.createdEffectiveDate}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <IconButton
                        size="sm"
                        aria-label={`تحريك ${eq.name} لأعلى`}
                        disabled={reordering || idx === 0}
                        onClick={() => moveItem(eq.id, -1)}
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </IconButton>
                      <IconButton
                        size="sm"
                        aria-label={`تحريك ${eq.name} لأسفل`}
                        disabled={reordering || idx === filtered.length - 1}
                        onClick={() => moveItem(eq.id, 1)}
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </IconButton>

                      {eq.isTemporary && lifecycle === 'active' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handlePromoteToDaily(eq)}
                        >
                          تثبيت يومياً
                        </Button>
                      )}

                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditingEquipment(eq);
                          setFormMode('edit');
                          setFormOpen(true);
                        }}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        تعديل
                      </Button>

                      {lifecycle === 'active' ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setDisableModal({
                              equipment: eq,
                              effectiveDate: data.date,
                              reason: 'خروج من الخدمة بالموقع',
                            })
                          }
                        >
                          <PowerOff className="w-3.5 h-3.5" />
                          تعطيل
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleReactivateOrArchive(eq, 'active')}
                        >
                          <Power className="w-3.5 h-3.5" />
                          تفعيل
                        </Button>
                      )}

                      {lifecycle !== 'archived' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleReactivateOrArchive(eq, 'archived')}
                        >
                          <Archive className="w-3.5 h-3.5" />
                          أرشفة
                        </Button>
                      )}

                      <Button
                        size="sm"
                        variant="destructive"
                        aria-label={`حذف ${eq.name}`}
                        onClick={() => openDeleteCheck(eq)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </GroupedSection>

      {/* Contractors Directory */}
      <GroupedSection title={`الجهات والمقاولون (${data.contractors.length})`}>
        {data.contractors.map((c: Contractor) => {
          const count = sortedEquipment.filter(
            (e) => e.contractorId === c.id && (e.status ?? 'active') === 'active'
          ).length;
          return (
            <GroupedRow
              key={c.id}
              icon={<Truck className="w-4 h-4" />}
              title={c.name}
              subtitle={c.classification || 'مقاول آليات'}
              value={<Chip tone="neutral">{count} آلية نشطة</Chip>}
            />
          );
        })}
      </GroupedSection>

      {/* Add/Edit Equipment Modal */}
      <EquipmentFormModal
        open={formOpen}
        mode={formMode}
        date={data.date}
        data={data}
        initialEquipment={editingEquipment}
        onClose={() => setFormOpen(false)}
        onSaved={onRefresh}
        onError={onError}
        onToast={onToast}
      />

      {/* Merge Equipment Modal */}
      <MergeEquipmentModal
        open={mergeOpen}
        data={data}
        initialSourceId={mergeSourceId}
        onClose={() => setMergeOpen(false)}
        onMerged={onRefresh}
        onError={onError}
        onToast={onToast}
      />

      {/* Add Contractor SheetOrDialog */}
      <SheetOrDialog
        open={addCtrOpen}
        onOpenChange={setAddCtrOpen}
        title="إضافة جهة / مقاول آليات جديد"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddCtrOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" form="add-contractor-form" variant="primary">
              حفظ الجهة
            </Button>
          </>
        }
      >
        <form id="add-contractor-form" onSubmit={handleCreateContractor} className="space-y-3">
          <Input
            label="اسم المقاول أو الشركة"
            required
            value={newCtrName}
            onChange={(e) => setNewCtrName(e.target.value)}
            placeholder="مثال: شركة النصر للإنشاءات"
          />
          <Input
            label="التصنيف / الاختصاص (اختياري)"
            value={newCtrClass}
            onChange={(e) => setNewCtrClass(e.target.value)}
            placeholder="مثال: حفريات وآليات ثقيلة"
          />
        </form>
      </SheetOrDialog>

      {/* Disable Equipment with Effective Date */}
      <SheetOrDialog
        open={Boolean(disableModal)}
        onOpenChange={(next) => !next && setDisableModal(null)}
        title={`تعطيل الآلية — ${disableModal?.equipment.name ?? ''}`}
        description="تبقى سجلات وتقارير الأيام السابقة سليمة دون أي مساس، وتختفي الآلية من الأيام المفتوحة بدءاً من تاريخ السريان."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDisableModal(null)}>
              إلغاء
            </Button>
            <Button type="submit" form="disable-eq-form" variant="destructive">
              تأكيد التعطيل
            </Button>
          </>
        }
      >
        {disableModal && (
          <form id="disable-eq-form" onSubmit={handleConfirmDisable} className="space-y-3">
            <Input
              label="تاريخ بدء التعطيل"
              type="date"
              required
              dir="ltr"
              value={disableModal.effectiveDate}
              onChange={(e) =>
                setDisableModal((prev) =>
                  prev ? { ...prev, effectiveDate: e.target.value } : prev
                )
              }
            />
            <Input
              label="سبب التعطيل"
              required
              value={disableModal.reason}
              onChange={(e) =>
                setDisableModal((prev) => (prev ? { ...prev, reason: e.target.value } : prev))
              }
            />
          </form>
        )}
      </SheetOrDialog>

      {/* Hard Delete Reference Check Modal */}
      <ConfirmModal
        open={Boolean(deleteCheck)}
        title={
          deleteCheck?.canHardDelete
            ? `حذف الآلية «${deleteCheck.equipment.name}» نهائياً`
            : `تعذر حذف «${deleteCheck?.equipment.name ?? ''}» نهائياً`
        }
        description={
          deleteCheck?.canHardDelete
            ? 'لا توجد سجلات عمل مرتبطة بهذه الآلية — يمكن حذفها نهائياً بأمان.'
            : `الآلية مرتبطة بسجلات تاريخية (${deleteCheck?.references.join(' · ') ?? ''}). يُمنع الحذف النهائي حفاظاً على التاريخ — استخدم التعطيل أو الأرشفة أو الدمج بدلاً من ذلك.`
        }
        confirmLabel={deleteCheck?.canHardDelete ? 'تأكيد الحذف النهائي' : 'إغلاق'}
        onConfirm={() => {
          if (deleteCheck?.canHardDelete) {
            handleHardDelete();
          } else {
            setDeleteCheck(null);
          }
        }}
        onCancel={() => setDeleteCheck(null)}
      />
    </div>
  );
};
