import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  GitMerge,
  Layers,
  Plus,
  Truck,
} from 'lucide-react';
import { apiRequest } from '../client/api.ts';
import {
  DEFAULT_NOT_WORKED_REASONS,
  EXTRACTED_FORM_TITLE,
  findSimilarEquipment,
} from '../core/equipment-fleet.ts';
import { parseTimeInput } from '../core/time.ts';
import type { Contractor, EquipmentItem } from '../server/types.ts';
import type { BootstrapData } from '../views/TodayAndWorkersViews.tsx';
import {
  Button,
  Chip,
  Combobox,
  type DropdownOption,
  Input,
  SegmentedControl,
  Select,
  SheetOrDialog,
} from './ui/index.ts';

/* ============================================================================
 * 1. First-Run Extracted Fleet Review Modal («مراجعة الأسطول المستخرج»)
 * ============================================================================ */
export const FirstRunExtractedFleetModal: React.FC<{
  open: boolean;
  data: BootstrapData;
  onClose: () => void;
  onApproved: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
}> = ({ open, data, onClose, onApproved, onError, onToast }) => {
  const [contractorsDraft, setContractorsDraft] = useState<
    { id: string; name: string; sortOrder: number }[]
  >([]);
  const [equipmentDraft, setEquipmentDraft] = useState<
    {
      id: string;
      name: string;
      equipmentClass: string;
      contractorId: string;
      code: string;
      sortOrder: number;
      isDaily: boolean;
    }[]
  >([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setContractorsDraft(
        [...data.contractors]
          .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999))
          .map((c, idx) => ({
            id: c.id,
            name: c.name,
            sortOrder: c.sortOrder ?? idx + 1,
          }))
      );
      setEquipmentDraft(
        [...data.equipment]
          .filter((e) => !e.isTemporary && (e.status ?? 'active') === 'active')
          .sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999))
          .map((e, idx) => ({
            id: e.id,
            name: e.name,
            equipmentClass: e.equipmentClass,
            contractorId: e.contractorId ?? '',
            code: e.code ?? '',
            sortOrder: e.sortOrder ?? idx + 1,
            isDaily: e.isDaily !== false,
          }))
      );
    }
  }, [open, data.contractors, data.equipment]);

  const handleApprove = async () => {
    setSaving(true);
    try {
      await apiRequest('/api/equipment/approve-extracted', {
        method: 'POST',
        body: {
          contractors: contractorsDraft,
          equipment: equipmentDraft,
        },
      });
      onToast('تم اعتماد وتثبيت أسطول الآليات اليومي الثابت بنجاح ✓');
      onApproved();
      onClose();
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SheetOrDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="مراجعة الأسطول المستخرج من الاستمارة المرجعية"
      description={`نموذج «${EXTRACTED_FORM_TITLE}» — راجع الأسماء والجهات والترتيب قبل الاعتماد النهائي للأسطول اليومي.`}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            مراجعة لاحقاً
          </Button>
          <Button variant="primary" loading={saving} onClick={handleApprove}>
            <ClipboardCheck className="w-4 h-4" />
            اعتماد وتثبيت الأسطول ({equipmentDraft.length} آلية)
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div
          style={{ backgroundColor: 'var(--info-soft)', borderColor: 'var(--line)', color: 'var(--info)' }}
          className="squircle-md border p-3 flex items-start gap-2 text-[length:var(--text-footnote)]"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">
              تم استخراج <bdi className="font-mono">{contractorsDraft.length}</bdi> جهات و{' '}
              <bdi className="font-mono">{equipmentDraft.length}</bdi> آلية يومية بالترتيب الحرفي للاستمارة الورقية.
            </p>
            <p className="text-[length:var(--text-caption)] opacity-90 mt-0.5">
              يمكنك تعديل أي اسم أو رمز الآن، أو اعتماد القائمة كما هي لتظهر تلقائياً في كل يوم عمل مفتوح.
            </p>
          </div>
        </div>

        <div className="space-y-3 max-h-[52vh] overflow-y-auto pe-1">
          {contractorsDraft.map((ctr) => {
            const rows = equipmentDraft.filter((e) => e.contractorId === ctr.id);
            return (
              <div
                key={ctr.id}
                style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
                className="squircle-md border p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex-1">
                    <Input
                      aria-label={`اسم جهة ${ctr.name}`}
                      value={ctr.name}
                      onChange={(e) =>
                        setContractorsDraft((prev) =>
                          prev.map((c) => (c.id === ctr.id ? { ...c, name: e.target.value } : c))
                        )
                      }
                    />
                  </div>
                  <Chip tone="neutral">{rows.length} آلية</Chip>
                </div>

                <div className="space-y-2">
                  {rows.map((eq, idx) => (
                    <div
                      key={eq.id}
                      style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--line)' }}
                      className="squircle-sm border p-2 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                    >
                      <span className="sm:col-span-1 text-center font-mono text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                        {idx + 1}
                      </span>
                      <div className="sm:col-span-5">
                        <Input
                          aria-label={`اسم الآلية ${eq.name}`}
                          value={eq.name}
                          onChange={(e) =>
                            setEquipmentDraft((prev) =>
                              prev.map((item) =>
                                item.id === eq.id ? { ...item, name: e.target.value } : item
                              )
                            )
                          }
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <Input
                          aria-label={`نوع الآلية ${eq.name}`}
                          value={eq.equipmentClass}
                          onChange={(e) =>
                            setEquipmentDraft((prev) =>
                              prev.map((item) =>
                                item.id === eq.id
                                  ? { ...item, equipmentClass: e.target.value }
                                  : item
                              )
                            )
                          }
                        />
                      </div>
                      <label className="sm:col-span-2 inline-flex items-center justify-end gap-1.5 text-[length:var(--text-caption)] text-[color:var(--text-2)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={eq.isDaily}
                          onChange={(e) =>
                            setEquipmentDraft((prev) =>
                              prev.map((item) =>
                                item.id === eq.id ? { ...item, isDaily: e.target.checked } : item
                              )
                            )
                          }
                        />
                        <span>يومية</span>
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </SheetOrDialog>
  );
};

/* ============================================================================
 * 2. Create / Edit Equipment Modal (with Arabic similarity & inline Contractor/Type)
 * ============================================================================ */
export const EquipmentFormModal: React.FC<{
  open: boolean;
  mode: 'create' | 'edit';
  date: string;
  data: BootstrapData;
  initialEquipment?: EquipmentItem | null;
  initialName?: string;
  onClose: () => void;
  onSaved: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
}> = ({
  open,
  mode,
  date,
  data,
  initialEquipment,
  initialName,
  onClose,
  onSaved,
  onError,
  onToast,
}) => {
  const [name, setName] = useState('');
  const [equipmentClass, setEquipmentClass] = useState('تركس (جرافة)');
  const [ownership, setOwnership] = useState<'hired' | 'owned'>('hired');
  const [contractorId, setContractorId] = useState('');
  const [newContractorMode, setNewContractorMode] = useState(false);
  const [newContractorName, setNewContractorName] = useState('');
  const [code, setCode] = useState('');
  const [scheduleMode, setScheduleMode] = useState<'daily' | 'temporary'>('daily');
  const [defaultBreakMode, setDefaultBreakMode] = useState<'taken' | 'none' | 'unknown'>('taken');
  const [insertAfterId, setInsertAfterId] = useState('');
  const [notes, setNotes] = useState('');
  const [allowDuplicateOverride, setAllowDuplicateOverride] = useState(false);
  const [customTypes, setCustomTypes] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAllowDuplicateOverride(false);
    setNewContractorMode(false);
    setNewContractorName('');
    if (mode === 'edit' && initialEquipment) {
      setName(initialEquipment.name);
      setEquipmentClass(initialEquipment.equipmentClass || 'آلية موقع');
      setOwnership(initialEquipment.ownership ?? 'hired');
      setContractorId(initialEquipment.contractorId ?? '');
      setCode(initialEquipment.code ?? '');
      setScheduleMode(initialEquipment.isTemporary ? 'temporary' : 'daily');
      setDefaultBreakMode(initialEquipment.defaultBreakMode ?? 'taken');
      setInsertAfterId('');
      setNotes(initialEquipment.notes ?? '');
    } else {
      setName(initialName ?? '');
      setEquipmentClass('بوب كات');
      setOwnership('hired');
      setContractorId(data.contractors[0]?.id ?? '');
      setCode('');
      setScheduleMode('daily');
      setDefaultBreakMode('taken');
      setInsertAfterId('');
      setNotes('');
    }
  }, [open, mode, initialEquipment, initialName, data.contractors]);

  const typeOptions = useMemo<DropdownOption[]>(() => {
    const base = new Set<string>([
      'تركس (جرافة)',
      'حفارة',
      'حفارة صغيرة',
      'حفارة لودر (GCB)',
      'بوب كات',
      'مدحلة',
      'مدحلة صغيرة',
      'رافعة',
      'كرايدر (ممهدة طرق)',
      'صهريج',
      'قلاب / شاحنة',
      'آلية موقع',
    ]);
    for (const vt of data.settings?.vocabularies?.equipmentTypes ?? []) {
      if (vt.label) base.add(vt.label);
    }
    for (const eq of data.equipment) {
      if (eq.equipmentClass) base.add(eq.equipmentClass);
    }
    for (const ct of customTypes) {
      base.add(ct);
    }
    return [...base].map((t) => ({ value: t, label: t }));
  }, [data.settings?.vocabularies?.equipmentTypes, data.equipment, customTypes]);

  const contractorOptions = useMemo<DropdownOption[]>(
    () =>
      data.contractors.map((c: Contractor) => ({
        value: c.id,
        label: c.name,
        subtitle: c.classification || undefined,
      })),
    [data.contractors]
  );

  const placementOptions = useMemo<DropdownOption[]>(() => {
    const active = data.equipment
      .filter((e: EquipmentItem) => (e.status ?? 'active') !== 'archived' && e.id !== initialEquipment?.id)
      .sort((a: EquipmentItem, b: EquipmentItem) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));
    return active.map((e: EquipmentItem) => {
      const cName = data.contractors.find((c) => c.id === e.contractorId)?.name ?? 'بدون مقاول';
      return {
        value: e.id,
        label: `بعد: ${e.name}`,
        subtitle: cName,
      };
    });
  }, [data.equipment, data.contractors, initialEquipment?.id]);

  const similarityCheck = useMemo(() => {
    if (!name.trim()) return { similar: [] };
    const others = data.equipment.filter(
      (e: EquipmentItem) => (e.status ?? 'active') !== 'archived' && e.id !== initialEquipment?.id
    );
    return findSimilarEquipment(
      name,
      ownership === 'hired' && !newContractorMode ? contractorId || undefined : undefined,
      others
    );
  }, [name, ownership, contractorId, newContractorMode, data.equipment, initialEquipment?.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      if (mode === 'create') {
        await apiRequest('/api/equipment', {
          method: 'POST',
          body: {
            name: name.trim(),
            equipmentClass: equipmentClass.trim() || 'آلية موقع',
            ownership,
            contractorId: ownership === 'hired' && !newContractorMode ? contractorId || undefined : undefined,
            newContractorName: ownership === 'hired' && newContractorMode ? newContractorName.trim() : undefined,
            code: code.trim(),
            isDaily: scheduleMode === 'daily',
            isTemporary: scheduleMode === 'temporary',
            temporaryDate: scheduleMode === 'temporary' ? date : undefined,
            effectiveDate: date,
            defaultBreakMode,
            insertAfterEquipmentId: insertAfterId || undefined,
            notes: notes.trim() || undefined,
            allowDuplicateOverride,
          },
        });
        onToast(
          scheduleMode === 'daily'
            ? 'تمت إضافة الآلية للأسطول اليومي الثابت بنجاح'
            : `تمت إضافة الآلية المؤقتة ليوم ${date} فقط`
        );
      } else if (initialEquipment) {
        let resolvedContractorId = contractorId;
        if (ownership === 'hired' && newContractorMode && newContractorName.trim()) {
          const createdCtr = await apiRequest<Contractor>('/api/contractors', {
            method: 'POST',
            body: { name: newContractorName.trim() },
          });
          resolvedContractorId = createdCtr.id;
        }
        await apiRequest(`/api/equipment/${initialEquipment.id}`, {
          method: 'PATCH',
          body: {
            name: name.trim(),
            equipmentClass: equipmentClass.trim() || 'آلية موقع',
            contractorId: ownership === 'hired' ? resolvedContractorId || null : null,
            code: code.trim(),
            isDaily: scheduleMode === 'daily',
            isTemporary: scheduleMode === 'temporary',
            temporaryDate: scheduleMode === 'temporary' ? date : null,
            defaultBreakMode,
            notes: notes.trim() || null,
            promoteEffectiveDate: date,
          },
        });
        onToast('تم تحديث بيانات الآلية');
      }
      onSaved();
      onClose();
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SheetOrDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={mode === 'create' ? 'إضافة آلية جديدة' : `تعديل الآلية — ${initialEquipment?.name ?? ''}`}
      description={
        scheduleMode === 'daily'
          ? 'الآليات اليومية تظهر تلقائياً في سجل اليوم والأيام القادمة مع الحفاظ على ترتيب الأسطول.'
          : `الآلية المؤقتة تظهر في يوم ${date} فقط وتوسم كـ «طارئة» ويمكن ترقيتها ليومية لاحقاً.`
      }
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button
            type="submit"
            form="equipment-form-modal"
            variant="primary"
            loading={saving}
            disabled={!name.trim() || (Boolean(similarityCheck.exactMatch) && !allowDuplicateOverride)}
          >
            {mode === 'create' ? (
              <>
                <Plus className="w-4 h-4" />
                حفظ الآلية
              </>
            ) : (
              'حفظ التعديلات'
            )}
          </Button>
        </>
      }
    >
      <form id="equipment-form-modal" onSubmit={handleSubmit} className="space-y-3.5">
        <div className="space-y-1.5">
          <span className="block text-[length:var(--text-footnote)] font-medium text-[color:var(--text-2)]">
            نمط الظهور في السجل اليومي
          </span>
          <SegmentedControl
            className="w-full justify-between"
            value={scheduleMode}
            onChange={setScheduleMode}
            options={[
              { id: 'daily', label: 'تعمل يومياً (أسطول ثابت)' },
              { id: 'temporary', label: `لهذا اليوم فقط (${date})` },
            ]}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="اسم الآلية"
            required
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setAllowDuplicateOverride(false);
            }}
            placeholder="مثال: بوب كات 3 أو حفارة كات"
          />

          <Combobox
            label="نوع الآلية"
            required
            value={equipmentClass}
            onChange={(val) => setEquipmentClass(val)}
            options={typeOptions}
            placeholder="اختر أو اكتب نوعاً جديداً..."
            onCreateOption={(newType) => {
              setCustomTypes((prev) => [...prev, newType]);
              setEquipmentClass(newType);
            }}
            createLabel="إضافة نوع جديد"
          />
        </div>

        {(similarityCheck.exactMatch || similarityCheck.similar.length > 0) && (
          <div
            style={{
              backgroundColor: similarityCheck.exactMatch ? 'var(--danger-soft)' : 'var(--warning-soft)',
              borderColor: 'var(--line)',
              color: similarityCheck.exactMatch ? 'var(--danger)' : 'var(--warning)',
            }}
            className="squircle-md border p-3 space-y-1.5 text-[length:var(--text-caption)]"
          >
            <div className="flex items-start gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                {similarityCheck.exactMatch ? (
                  <p>توجد آلية مطابقة بالاسم («{similarityCheck.exactMatch.name}») تحت نفس الجهة!</p>
                ) : (
                  <p>
                    تنبيه تشابه أسماء:{' '}
                    {similarityCheck.similar.map((s) => s.item.name).join('، ')}
                  </p>
                )}
              </div>
            </div>
            {similarityCheck.exactMatch && (
              <label className="inline-flex items-center gap-2 cursor-pointer text-[color:var(--text)]">
                <input
                  type="checkbox"
                  checked={allowDuplicateOverride}
                  onChange={(e) => setAllowDuplicateOverride(e.target.checked)}
                />
                <span>أؤكد أنها آلية مستقلة عن الآلية المشابهة (إضافة على مسؤوليتي)</span>
              </label>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
          <Select
            label="الملكية"
            value={ownership}
            onChange={(v) => setOwnership(v as 'hired' | 'owned')}
            options={[
              { value: 'hired', label: 'مستأجرة (تتبع مقاول/جهة)' },
              { value: 'owned', label: 'ملك الشركة' },
            ]}
          />

          <Input
            label="رقم اللوحة / الرمز (اختياري)"
            dir="ltr"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="مثال: BC-03"
          />
        </div>

        {ownership === 'hired' && (
          <div className="space-y-2">
            {!newContractorMode ? (
              <div className="space-y-1.5">
                <Combobox
                  label="الجهة / المقاول"
                  placeholder="ابحث عن المقاول أو اكتب اسماً جديداً..."
                  value={contractorId}
                  onChange={setContractorId}
                  options={contractorOptions}
                  onCreateOption={(typedCtr) => {
                    setNewContractorName(typedCtr);
                    setNewContractorMode(true);
                  }}
                />
                <button
                  type="button"
                  onClick={() => setNewContractorMode(true)}
                  style={{ color: 'var(--accent)' }}
                  className="inline-flex items-center gap-1 text-[length:var(--text-caption)] font-medium hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  إضافة جهة / مقاول جديد فوراً
                </button>
              </div>
            ) : (
              <div
                style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
                className="squircle-md border p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[length:var(--text-caption)] font-semibold text-[color:var(--text)]">
                    جهة جديدة
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setNewContractorMode(false)}
                  >
                    اختيار من القائمة
                  </Button>
                </div>
                <Input
                  required
                  value={newContractorName}
                  onChange={(e) => setNewContractorName(e.target.value)}
                  placeholder="اسم الشركة أو المالك الجديد"
                />
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select
            label="الاستراحة الافتراضية"
            value={defaultBreakMode}
            onChange={(v) => setDefaultBreakMode(v as 'taken' | 'none' | 'unknown')}
            options={[
              { value: 'taken', label: 'تأخذ استراحة (تُخصم من الصافي)' },
              { value: 'none', label: 'تعمل خلال الاستراحة' },
              { value: 'unknown', label: 'غير محدد' },
            ]}
          />

          {mode === 'create' && (
            <Combobox
              label="ترتيب الظهور في الاستمارة"
              placeholder="نهاية مجموعة الجهة تلقائياً"
              value={insertAfterId}
              onChange={setInsertAfterId}
              options={placementOptions}
            />
          )}
        </div>

        <Input
          label="ملاحظات إضافية"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="أي تفاصيل تشغيلية عن الآلية أو السائق..."
        />
      </form>
    </SheetOrDialog>
  );
};

/* ============================================================================
 * 3. Merge Duplicate Equipment Modal
 * ============================================================================ */
export const MergeEquipmentModal: React.FC<{
  open: boolean;
  data: BootstrapData;
  initialSourceId?: string;
  onClose: () => void;
  onMerged: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
}> = ({ open, data, initialSourceId, onClose, onMerged, onError, onToast }) => {
  const [sourceId, setSourceId] = useState(initialSourceId ?? '');
  const [targetId, setTargetId] = useState('');
  const [reason, setReason] = useState('دمج سجل مكرر لنفس الآلية');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setSourceId(initialSourceId ?? '');
      setTargetId('');
      setReason('دمج سجل مكرر لنفس الآلية');
    }
  }, [open, initialSourceId]);

  const options = useMemo<DropdownOption[]>(
    () =>
      data.equipment
        .filter((e: EquipmentItem) => (e.status ?? 'active') !== 'archived')
        .map((e: EquipmentItem) => {
          const ctr = data.contractors.find((c) => c.id === e.contractorId)?.name ?? 'بدون مقاول';
          return {
            value: e.id,
            label: e.name,
            subtitle: `${ctr}${e.code ? ` · ${e.code}` : ''}`,
          };
        }),
    [data.equipment, data.contractors]
  );

  const handleMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceId || !targetId || sourceId === targetId) return;
    setSaving(true);
    try {
      await apiRequest('/api/equipment/merge', {
        method: 'POST',
        body: { sourceEquipmentId: sourceId, targetEquipmentId: targetId, reason },
      });
      onToast('تم دمج الآليتين ونقل السجلات مع حفظ نسخة التراجع');
      onMerged();
      onClose();
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SheetOrDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="دمج آلية مكررة مع آلية أخرى"
      description="تُنقل جميع السجلات اليومية في الأيام المفتوحة من الآلية المصدر إلى الآلية الهدف، وتُؤرشف المصدر دون فقدان لقطات الأيام المغلقة."
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button
            type="submit"
            form="merge-equipment-form"
            variant="primary"
            loading={saving}
            disabled={!sourceId || !targetId || sourceId === targetId || reason.trim().length < 2}
          >
            <GitMerge className="w-4 h-4" />
            تأكيد الدمج
          </Button>
        </>
      }
    >
      <form id="merge-equipment-form" onSubmit={handleMerge} className="space-y-3">
        <Combobox
          label="الآلية المصدر (التي ستُؤرشف)"
          required
          value={sourceId}
          onChange={setSourceId}
          options={options}
        />
        <Combobox
          label="الآلية الهدف (التي ستستمر)"
          required
          value={targetId}
          onChange={setTargetId}
          options={options.filter((o) => o.value !== sourceId)}
        />
        <Input
          label="سبب الدمج"
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </form>
    </SheetOrDialog>
  );
};

/* ============================================================================
 * 4. Bulk Equipment Log Action Modal (with Preview + Undo token callback)
 * ============================================================================ */
export const BulkEquipmentActionModal: React.FC<{
  open: boolean;
  date: string;
  selectedEquipments: EquipmentItem[];
  reasons: { code: string; label: string }[];
  defaultShift: { start: string; end: string; lunchStart?: string; lunchEnd?: string };
  onClose: () => void;
  onApplied: (undoToken?: string) => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
}> = ({
  open,
  date,
  selectedEquipments,
  reasons,
  defaultShift,
  onClose,
  onApplied,
  onError,
  onToast,
}) => {
  const [action, setAction] = useState<'set_times' | 'copy_yesterday' | 'mark_not_worked' | 'clear'>(
    'set_times'
  );
  const [startTime, setStartTime] = useState(defaultShift.start || '07:00');
  const [breakMode, setBreakMode] = useState<'taken' | 'none'>('taken');
  const [breakStart, setBreakStart] = useState(defaultShift.lunchStart || '12:00');
  const [breakEnd, setBreakEnd] = useState(defaultShift.lunchEnd || '13:00');
  const [endTime, setEndTime] = useState(defaultShift.end || '16:00');
  const [notWorkedReason, setNotWorkedReason] = useState(
    reasons[0]?.label ?? DEFAULT_NOT_WORKED_REASONS[0].label
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setStartTime(defaultShift.start || '07:00');
      setBreakStart(defaultShift.lunchStart || '12:00');
      setBreakEnd(defaultShift.lunchEnd || '13:00');
      setEndTime(defaultShift.end || '16:00');
    }
  }, [open, defaultShift]);

  const reasonOptions = useMemo<DropdownOption[]>(
    () => (reasons.length > 0 ? reasons : DEFAULT_NOT_WORKED_REASONS).map((r) => ({ value: r.label, label: r.label })),
    [reasons]
  );

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const pStart = parseTimeInput(startTime) ?? startTime;
      const pBs = parseTimeInput(breakStart) ?? breakStart;
      const pBe = parseTimeInput(breakEnd) ?? breakEnd;
      const pEnd = parseTimeInput(endTime) ?? endTime;

      const res = await apiRequest<{
        undoToken?: string;
        summary?: { ok: number };
      }>('/api/equipment-logs/bulk', {
        method: 'POST',
        body: {
          date,
          equipmentIds: selectedEquipments.map((eq) => eq.id),
          action,
          ...(action === 'set_times'
            ? {
                startTime: pStart,
                breakMode,
                breakStart: breakMode === 'taken' ? pBs : undefined,
                breakEnd: breakMode === 'taken' ? pBe : undefined,
                endTime: pEnd,
              }
            : {}),
          ...(action === 'mark_not_worked' ? { notWorkedReason } : {}),
        },
      });
      onToast(`تم تنفيذ الإجراء الجماعي على ${res.summary?.ok ?? selectedEquipments.length} آلية`);
      onApplied(res.undoToken);
      onClose();
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SheetOrDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="إجراء جماعي للآليات المحددة"
      description={`سيُطبق على ${selectedEquipments.length} آلية بتاريخ ${date} مع إمكانية التراجع الفوري.`}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button type="submit" form="bulk-eq-form" variant="primary" loading={saving}>
            <Layers className="w-4 h-4" />
            تطبيق على ({selectedEquipments.length})
          </Button>
        </>
      }
    >
      <form id="bulk-eq-form" onSubmit={handleApply} className="space-y-4">
        <div
          style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
          className="squircle-md border p-2.5 flex flex-wrap gap-1.5 max-h-28 overflow-y-auto"
        >
          {selectedEquipments.map((eq) => (
            <Chip key={eq.id} tone="neutral" icon={<Truck className="w-3 h-3" />}>
              {eq.name}
            </Chip>
          ))}
        </div>

        <Select
          label="نوع الإجراء"
          value={action}
          onChange={(v) => setAction(v as typeof action)}
          options={[
            { value: 'set_times', label: 'تعيين أوقات الدخول والاستراحة والخروج' },
            { value: 'copy_yesterday', label: 'نسخ أوقات وحالات اليوم السابق' },
            { value: 'mark_not_worked', label: 'تحديد «لم تعمل» مع السبب' },
            { value: 'clear', label: 'تفريغ الأوقات وإعادة الحالة إلى «لم يُسجَّل»' },
          ]}
        />

        {action === 'set_times' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="دخول"
                dir="ltr"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                placeholder="07:00"
              />
              <Input
                label="خروج"
                dir="ltr"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                placeholder="16:00"
              />
            </div>

            <Select
              label="وضع الاستراحة"
              value={breakMode}
              onChange={(v) => setBreakMode(v as 'taken' | 'none')}
              options={[
                { value: 'taken', label: 'بفترة استراحة (تُخصم)' },
                { value: 'none', label: 'عملت خلال الاستراحة (دون خصم)' },
              ]}
            />

            {breakMode === 'taken' && (
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="استراحة (من)"
                  dir="ltr"
                  value={breakStart}
                  onChange={(e) => setBreakStart(e.target.value)}
                  placeholder="12:00"
                />
                <Input
                  label="استراحة (إلى)"
                  dir="ltr"
                  value={breakEnd}
                  onChange={(e) => setBreakEnd(e.target.value)}
                  placeholder="13:00"
                />
              </div>
            )}
          </div>
        )}

        {action === 'mark_not_worked' && (
          <Combobox
            label="سبب عدم العمل"
            value={notWorkedReason}
            onChange={setNotWorkedReason}
            options={reasonOptions}
            onCreateOption={(custom) => setNotWorkedReason(custom)}
            createLabel="استخدام السبب"
          />
        )}
      </form>
    </SheetOrDialog>
  );
};
