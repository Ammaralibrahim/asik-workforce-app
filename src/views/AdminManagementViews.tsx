import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  DatabaseBackup,
  Download,
  FileUp,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  UserPlus,
} from 'lucide-react';
import { apiRequest } from '../client/api.ts';
import {
  ACCENT_OPTIONS,
  UiPreferences,
} from '../client/ui-prefs.ts';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import {
  BentoCard,
  Button,
  Chip,
  DataTable,
  EmptyState,
  GroupedRow,
  GroupedSection,
  HeroStat,
  Input,
  SegmentedControl,
  Select,
  SkeletonBlock,
} from '../components/ui/index.ts';
import type { DataHealthReport } from '../server/services/data-health.ts';
import type { ImportDryRunResult } from '../server/services/importer.ts';
import type { BootstrapData } from './TodayAndWorkersViews.tsx';

export const SettingsView: React.FC<{
  data: BootstrapData;
  onRefresh: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
  uiPrefs?: UiPreferences;
  onUpdateUiPrefs?: (patch: Partial<UiPreferences>) => void;
  onOpenUiKit?: () => void;
}> = ({ data, onRefresh, onError, onToast, uiPrefs, onUpdateUiPrefs, onOpenUiKit }) => {
  const [companyName, setCompanyName] = useState(data.settings.companyName);
  const [projectName, setProjectName] = useState(data.settings.projectName);
  const [siteName, setSiteName] = useState(data.settings.siteName);
  const [dormancyDays, setDormancyDays] = useState(String(data.settings.dormancyThresholdDays));
  const [permitDays, setPermitDays] = useState(String(data.settings.permitAlertLeadDays));
  const [maxEquipHours, setMaxEquipHours] = useState(
    String(Math.round((Number(data.settings.maxEquipmentDailyMinutes ?? 840) / 60) * 10) / 10)
  );
  const [requireExplicitTimes, setRequireExplicitTimes] = useState(Boolean(data.settings.requireExplicitTimesToClose));
  const [showEmptyGroupsInReport, setShowEmptyGroupsInReport] = useState(
    Boolean(data.settings.showEmptyGroupsInReport)
  );
  const [autoBackupEnabled, setAutoBackupEnabled] = useState(
    data.settings.autoBackupEnabled !== false
  );

  // Restore preview & type-to-confirm state
  const [restorePayload, setRestorePayload] = useState<{
    fileName: string;
    backupJson?: string;
    zipBase64?: string;
  } | null>(null);
  const [restorePreview, setRestorePreview] = useState<{
    currentCounts: Record<string, number>;
    incomingCounts: Record<string, number>;
    earliestDate: string | null;
    latestDate: string | null;
    warnings: string[];
  } | null>(null);
  const [restoreConfirmWord, setRestoreConfirmWord] = useState('');
  const [restoreBusy, setRestoreBusy] = useState(false);

  // Users management
  const [users, setUsers] = useState<any[]>([]);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplay, setNewDisplay] = useState('');
  const [newRole, setNewRole] = useState<'site_entry' | 'viewer' | 'auditor' | 'admin'>('site_entry');
  const [newPass, setNewPass] = useState('');

  // Day type override
  const [ovrDate, setOvrDate] = useState(data.date);
  const [ovrType, setOvrType] = useState<'holiday' | 'ramadan' | 'stop_work' | 'normal'>('holiday');
  const [ovrLabel, setOvrLabel] = useState('');

  // Extendable vocabularies
  const [newStCode, setNewStCode] = useState('');
  const [newStLabel, setNewStLabel] = useState('');
  const [newStWorking, setNewStWorking] = useState(true);
  const [newBkCode, setNewBkCode] = useState('');
  const [newBkLabel, setNewBkLabel] = useState('');
  const [newBkCounted, setNewBkCounted] = useState(false);
  const [newNwReason, setNewNwReason] = useState('');
  const [newEqType, setNewEqType] = useState('');

  useEffect(() => {
    apiRequest<any[]>('/api/users').then(setUsers).catch(() => {});
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/settings', {
        method: 'PATCH',
        body: {
          companyName,
          projectName,
          siteName,
          dormancyThresholdDays: Number(dormancyDays),
          permitAlertLeadDays: Number(permitDays),
          maxEquipmentDailyMinutes: Math.max(60, Math.round(Number(maxEquipHours || 14) * 60)),
          requireExplicitTimesToClose: requireExplicitTimes,
          showEmptyGroupsInReport,
          autoBackupEnabled,
        },
      });
      onToast('تم حفظ الإعدادات وتوثيقها في سجل التدقيق');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: {
          username: newUsername,
          displayName: newDisplay,
          role: newRole,
          password: newPass,
        },
      });
      setNewUsername('');
      setNewDisplay('');
      setNewPass('');
      const updated = await apiRequest<any[]>('/api/users');
      setUsers(updated);
      onToast('تمت إضافة المستخدم وتحديد صلاحياته');
    } catch (err) {
      onError(err);
    }
  };

  const handleAddOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/day-type-overrides', {
        method: 'POST',
        body: { date: ovrDate, dayType: ovrType, label: ovrLabel },
      });
      setOvrLabel('');
      onToast('تم حفظ استثناء التقويم');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleBackupDownload = async (format: 'json' | 'zip') => {
    try {
      const res = await apiRequest<{
        fileName: string;
        backupJson?: string;
        zipBase64?: string;
      }>('/api/backup/export', {
        method: 'POST',
        body: { format },
      });
      let blob: Blob;
      if (format === 'zip' && res.zipBase64) {
        const binary = atob(res.zipBase64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        blob = new Blob([bytes], { type: 'application/zip' });
      } else {
        blob = new Blob([res.backupJson ?? ''], { type: 'application/json' });
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast(`تم إنشاء وتحميل النسخة الاحتياطية (${format.toUpperCase()})`);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setRestoreConfirmWord('');
      let payload: { fileName: string; backupJson?: string; zipBase64?: string };
      if (file.name.toLowerCase().endsWith('.zip')) {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
        payload = { fileName: file.name, zipBase64: btoa(binary) };
      } else {
        const text = await file.text();
        payload = { fileName: file.name, backupJson: text };
      }
      const prev = await apiRequest<NonNullable<typeof restorePreview>>('/api/backup/restore/preview', {
        method: 'POST',
        body: payload,
      });
      setRestorePayload(payload);
      setRestorePreview(prev);
    } catch (err) {
      setRestorePayload(null);
      setRestorePreview(null);
      onError(err);
    }
  };

  const handleExecuteRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restorePayload) return;
    setRestoreBusy(true);
    try {
      const res = await apiRequest<{ restored: boolean; safetySnapshot: string }>('/api/backup/restore', {
        method: 'POST',
        body: {
          ...restorePayload,
          confirmToken: restoreConfirmWord.trim(),
        },
      });
      setRestorePayload(null);
      setRestorePreview(null);
      setRestoreConfirmWord('');
      onToast(`تمت استعادة النسخة بنجاح مع حفظ نسخة أمان (${res.safetySnapshot})`);
      onRefresh();
    } catch (err) {
      onError(err);
    } finally {
      setRestoreBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Appearance, Accent, Density & Contrast */}
      {uiPrefs && onUpdateUiPrefs && (
        <GroupedSection
          title="المظهر والكثافة (محلي للجهاز)"
          action={
            onOpenUiKit && (
              <Button size="sm" variant="ghost" onClick={onOpenUiKit}>
                <Palette className="w-3.5 h-3.5" />
                معرض المكوّنات
              </Button>
            )
          }
        >
          <div className="p-3.5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <Select
              label="السمة"
              value={uiPrefs.theme}
              onChange={(v) => onUpdateUiPrefs({ theme: v as UiPreferences['theme'] })}
              options={[
                { value: 'system', label: 'تلقائي حسب النظام' },
                { value: 'light', label: 'فاتح' },
                { value: 'dark', label: 'داكن حقيقي' },
              ]}
            />

            <div className="space-y-1">
              <span className="block text-[length:var(--text-footnote)] font-medium text-[color:var(--text-2)]">
                كثافة الجداول
              </span>
              <SegmentedControl
                className="w-full justify-between"
                value={uiPrefs.density}
                onChange={(d) => onUpdateUiPrefs({ density: d })}
                options={[
                  { id: 'compact', label: 'مضغوط (40px)' },
                  { id: 'comfortable', label: 'مريح (48px)' },
                ]}
              />
            </div>

            <div className="space-y-1">
              <span className="block text-[length:var(--text-footnote)] font-medium text-[color:var(--text-2)]">
                اللون المميز
              </span>
              <div className="flex items-center gap-2 h-[var(--control-h)]">
                {ACCENT_OPTIONS.map((opt) => {
                  const active = uiPrefs.accent === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateUiPrefs({ accent: opt.id })}
                      title={opt.label}
                      aria-label={opt.label}
                      style={{
                        backgroundColor: opt.swatchDark,
                        outline: active ? '2px solid var(--strong)' : 'none',
                        outlineOffset: '2px',
                      }}
                      className="w-6 h-6 rounded-full shrink-0 transition-transform active:scale-95 touch-target-hit"
                    />
                  );
                })}
              </div>
            </div>

            <Button
              variant={uiPrefs.highContrast ? 'primary' : 'secondary'}
              onClick={() => onUpdateUiPrefs({ highContrast: !uiPrefs.highContrast })}
            >
              {uiPrefs.highContrast ? 'التباين العالي: مفعّل' : 'تفعيل التباين العالي'}
            </Button>
          </div>
        </GroupedSection>
      )}

      {/* Company & Policies */}
      <form onSubmit={handleSaveSettings}>
        <GroupedSection
          title="إعدادات الشركة والمشروع والسياسات"
          action={
            <Button type="submit" size="sm" variant="primary">
              <Settings className="w-3.5 h-3.5" />
              حفظ الإعدادات
            </Button>
          }
        >
          <div className="p-3.5 grid grid-cols-1 md:grid-cols-3 gap-3">
            <Input
              label="اسم الشركة"
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
            />
            <Input
              label="اسم المشروع"
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
            />
            <Input
              label="الموقع"
              type="text"
              value={siteName}
              onChange={(e) => setSiteName(e.target.value)}
            />
            <Input
              label="حد تنبيه الغياب المتصل (أيام)"
              type="number"
              min="1"
              dir="ltr"
              value={dormancyDays}
              onChange={(e) => setDormancyDays(e.target.value)}
            />
            <Input
              label="تنبيه انتهاء التصاريح قبل (أيام)"
              type="number"
              min="1"
              dir="ltr"
              value={permitDays}
              onChange={(e) => setPermitDays(e.target.value)}
            />
            <Input
              label="الحد الأقصى اليومي لتشغيل الآلية (ساعات)"
              type="number"
              min="1"
              max="24"
              step="0.5"
              dir="ltr"
              value={maxEquipHours}
              onChange={(e) => setMaxEquipHours(e.target.value)}
            />
          </div>

          <div className="p-3.5 flex flex-wrap gap-6 text-[length:var(--text-footnote)] text-[color:var(--text-2)]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={requireExplicitTimes}
                onChange={(e) => setRequireExplicitTimes(e.target.checked)}
              />
              اشتراط أوقات صريحة لإغلاق اليوم
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showEmptyGroupsInReport}
                onChange={(e) => setShowEmptyGroupsInReport(e.target.checked)}
              />
              إظهار المجموعات الفارغة في التقرير اليومي (افتراضي: مخفية)
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoBackupEnabled}
                onChange={(e) => setAutoBackupEnabled(e.target.checked)}
              />
              النسخ الاحتياطي اليومي التلقائي
            </label>
          </div>
        </GroupedSection>
      </form>

      {/* Calendar Override */}
      <form onSubmit={handleAddOverride}>
        <GroupedSection title="تقويم العطل الرسمية / رمضان / التوقف">
          <div className="p-3.5 grid grid-cols-1 md:grid-cols-4 gap-2.5 items-end">
            <Input
              label="التاريخ"
              type="date"
              required
              dir="ltr"
              value={ovrDate}
              onChange={(e) => setOvrDate(e.target.value)}
            />
            <Select
              label="نوع اليوم"
              value={ovrType}
              onChange={(v) => setOvrType(v as 'holiday' | 'ramadan' | 'stop_work' | 'normal')}
              options={[
                { value: 'holiday', label: 'عطلة رسمية / دينية' },
                { value: 'ramadan', label: 'دوام رمضان' },
                { value: 'stop_work', label: 'توقف بأمر الجهة' },
                { value: 'normal', label: 'يوم عمل عادي' },
              ]}
            />
            <Input
              label="التسمية"
              type="text"
              required
              value={ovrLabel}
              onChange={(e) => setOvrLabel(e.target.value)}
              placeholder="مثال: عطلة عيد الأضحى"
            />
            <Button type="submit" variant="primary" className="w-full">
              إضافة للتقويم
            </Button>
          </div>
        </GroupedSection>
      </form>

      {/* Users & Roles */}
      <GroupedSection title="المستخدمون والأدوار (صلاحيات محمية على الخادم)">
        <form onSubmit={handleCreateUser} className="p-3.5 grid grid-cols-1 md:grid-cols-5 gap-2.5 items-end">
          <Input
            label="اسم المستخدم"
            type="text"
            required
            dir="ltr"
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
            placeholder="username"
          />
          <Input
            label="الاسم الظاهر"
            type="text"
            required
            value={newDisplay}
            onChange={(e) => setNewDisplay(e.target.value)}
            placeholder="الاسم الظاهر"
          />
          <Select
            label="الدور"
            value={newRole}
            onChange={(v) => setNewRole(v as 'site_entry' | 'viewer' | 'auditor' | 'admin')}
            options={[
              { value: 'site_entry', label: 'إدخال موقع' },
              { value: 'viewer', label: 'مشاهد (قراءة وتصدير)' },
              { value: 'auditor', label: 'مدقق (قراءة + تدقيق)' },
              { value: 'admin', label: 'مدير نظام' },
            ]}
          />
          <Input
            label="كلمة المرور"
            type="password"
            required
            minLength={6}
            dir="ltr"
            value={newPass}
            onChange={(e) => setNewPass(e.target.value)}
            placeholder="••••••"
          />
          <Button type="submit" variant="primary" className="w-full">
            <UserPlus className="w-3.5 h-3.5" />
            إنشاء حساب
          </Button>
        </form>

        {users.map((u) => (
          <GroupedRow
            key={u.id}
            title={u.displayName}
            subtitle={<bdi className="font-mono">{u.username}</bdi>}
            value={<Chip tone="neutral"><bdi className="font-mono">{u.role}</bdi></Chip>}
          />
        ))}
      </GroupedSection>

      {/* Extendable Vocabularies & Accounting Export */}
      <GroupedSection title="المفردات المرنة (حالات الدوام وأنواع الاستراحات)">
        <div className="p-3.5 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div
            style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
            className="squircle-md border p-3 space-y-2.5"
          >
            <p className="text-[length:var(--text-footnote)] font-semibold text-[color:var(--text)]">
              حالات الحضور ({data.settings.vocabularies?.attendanceStatuses?.length ?? 0})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {(data.settings.vocabularies?.attendanceStatuses ?? []).map((s: any) => (
                <Chip key={s.code} tone="neutral">
                  {s.label} (<bdi className="font-mono">{s.code}</bdi>)
                </Chip>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-2 pt-1">
              <div className="w-24">
                <Input
                  type="text"
                  dir="ltr"
                  value={newStCode}
                  onChange={(e) => setNewStCode(e.target.value)}
                  placeholder="code"
                />
              </div>
              <div className="flex-1 min-w-[140px]">
                <Input
                  type="text"
                  value={newStLabel}
                  onChange={(e) => setNewStLabel(e.target.value)}
                  placeholder="التسمية بالعربية"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 text-[length:var(--text-caption)] text-[color:var(--text-2)] h-[var(--control-h)]">
                <input type="checkbox" checked={newStWorking} onChange={(e) => setNewStWorking(e.target.checked)} />
                عمل
              </label>
              <Button
                size="sm"
                variant="secondary"
                disabled={!newStCode.trim() || !newStLabel.trim()}
                onClick={async () => {
                  try {
                    const current = data.settings.vocabularies?.attendanceStatuses ?? [];
                    await apiRequest('/api/settings/vocabularies', {
                      method: 'PATCH',
                      body: {
                        attendanceStatuses: [
                          ...current,
                          { code: newStCode.trim(), label: newStLabel.trim(), working: newStWorking },
                        ],
                      },
                    });
                    setNewStCode('');
                    setNewStLabel('');
                    onToast('تمت إضافة حالة حضور جديدة');
                    onRefresh();
                  } catch (err) {
                    onError(err);
                  }
                }}
              >
                <Plus className="w-3.5 h-3.5" /> إضافة
              </Button>
            </div>
          </div>

          <div
            style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
            className="squircle-md border p-3 space-y-2.5"
          >
            <p className="text-[length:var(--text-footnote)] font-semibold text-[color:var(--text)]">
              أنواع الاستراحات والتوقف ({data.settings.vocabularies?.breakKinds?.length ?? 0})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {(data.settings.vocabularies?.breakKinds ?? []).map((b: any) => (
                <Chip key={b.code} tone={b.defaultCounted ? 'info' : 'neutral'}>
                  {b.label} ({b.defaultCounted ? 'محتسبة' : 'مستثناة'})
                </Chip>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-2 pt-1">
              <div className="w-24">
                <Input
                  type="text"
                  dir="ltr"
                  value={newBkCode}
                  onChange={(e) => setNewBkCode(e.target.value)}
                  placeholder="code"
                />
              </div>
              <div className="flex-1 min-w-[140px]">
                <Input
                  type="text"
                  value={newBkLabel}
                  onChange={(e) => setNewBkLabel(e.target.value)}
                  placeholder="نوع الاستراحة"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 text-[length:var(--text-caption)] text-[color:var(--text-2)] h-[var(--control-h)]">
                <input type="checkbox" checked={newBkCounted} onChange={(e) => setNewBkCounted(e.target.checked)} />
                تُحتسب ضمن الدوام
              </label>
              <Button
                size="sm"
                variant="secondary"
                disabled={!newBkCode.trim() || !newBkLabel.trim()}
                onClick={async () => {
                  try {
                    const current = data.settings.vocabularies?.breakKinds ?? [];
                    await apiRequest('/api/settings/vocabularies', {
                      method: 'PATCH',
                      body: {
                        breakKinds: [
                          ...current,
                          { code: newBkCode.trim(), label: newBkLabel.trim(), defaultCounted: newBkCounted },
                        ],
                      },
                    });
                    setNewBkCode('');
                    setNewBkLabel('');
                    onToast('تمت إضافة نوع استراحة جديد');
                    onRefresh();
                  } catch (err) {
                    onError(err);
                  }
                }}
              >
                <Plus className="w-3.5 h-3.5" /> إضافة
              </Button>
            </div>
          </div>

          <div
            style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
            className="squircle-md border p-3 space-y-2.5"
          >
            <p className="text-[length:var(--text-footnote)] font-semibold text-[color:var(--text)]">
              أسباب عدم عمل الآليات ({data.settings.vocabularies?.notWorkedReasons?.length ?? 0})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {(data.settings.vocabularies?.notWorkedReasons ?? []).map((r: any) => (
                <Chip key={r.code} tone="neutral">
                  {r.label}
                </Chip>
              ))}
            </div>
            <div className="flex items-end gap-2 pt-1">
              <div className="flex-1">
                <Input
                  type="text"
                  value={newNwReason}
                  onChange={(e) => setNewNwReason(e.target.value)}
                  placeholder="سبب جديد (مثال: نفاد وقود)"
                />
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={!newNwReason.trim()}
                onClick={async () => {
                  try {
                    const current = data.settings.vocabularies?.notWorkedReasons ?? [];
                    await apiRequest('/api/settings/vocabularies', {
                      method: 'PATCH',
                      body: {
                        notWorkedReasons: [
                          ...current,
                          { code: newNwReason.trim(), label: newNwReason.trim() },
                        ],
                      },
                    });
                    setNewNwReason('');
                    onToast('تمت إضافة سبب عدم عمل جديد للآليات');
                    onRefresh();
                  } catch (err) {
                    onError(err);
                  }
                }}
              >
                <Plus className="w-3.5 h-3.5" /> إضافة
              </Button>
            </div>
          </div>

          <div
            style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
            className="squircle-md border p-3 space-y-2.5"
          >
            <p className="text-[length:var(--text-footnote)] font-semibold text-[color:var(--text)]">
              أنواع الآليات ({data.settings.vocabularies?.equipmentTypes?.length ?? 0})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {(data.settings.vocabularies?.equipmentTypes ?? []).map((t: any) => (
                <Chip key={t.code} tone="neutral">
                  {t.label}
                </Chip>
              ))}
            </div>
            <div className="flex items-end gap-2 pt-1">
              <div className="flex-1">
                <Input
                  type="text"
                  value={newEqType}
                  onChange={(e) => setNewEqType(e.target.value)}
                  placeholder="نوع آلية جديد (مثال: شاحنة قلاب)"
                />
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={!newEqType.trim()}
                onClick={async () => {
                  try {
                    const current = data.settings.vocabularies?.equipmentTypes ?? [];
                    await apiRequest('/api/settings/vocabularies', {
                      method: 'PATCH',
                      body: {
                        equipmentTypes: [
                          ...current,
                          { code: newEqType.trim(), label: newEqType.trim() },
                        ],
                      },
                    });
                    setNewEqType('');
                    onToast('تمت إضافة نوع آلية جديد');
                    onRefresh();
                  } catch (err) {
                    onError(err);
                  }
                }}
              >
                <Plus className="w-3.5 h-3.5" /> إضافة
              </Button>
            </div>
          </div>
        </div>
      </GroupedSection>

      {/* Backup & Restore with Diff Preview */}
      <GroupedSection
        title="النسخ الاحتياطي والاسترجاع الآمن"
        subtitle={
          data.settings.lastAutoBackupAt
            ? `آخر نسخة احتياطية تلقائية: ${String(data.settings.lastAutoBackupAt).slice(0, 16).replace('T', ' ')}`
            : 'تُحفظ نسخة أمان قبل أي عملية استرجاع.'
        }
      >
        <GroupedRow
          icon={<DatabaseBackup className="w-4 h-4" />}
          title="تصدير نسخة كاملة من قاعدة البيانات"
          subtitle="بصيغة JSON أو حزمة ZIP مع بصمة SHA-256 للتحقق والاسترجاع"
          value={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => handleBackupDownload('json')}>
                <Download className="w-3.5 h-3.5" />
                تصدير JSON
              </Button>
              <Button size="sm" variant="primary" onClick={() => handleBackupDownload('zip')}>
                <DatabaseBackup className="w-3.5 h-3.5" />
                تصدير حزمة ZIP
              </Button>
            </div>
          }
        />

        <div className="p-3.5 border-t border-[color:var(--line)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[length:var(--text-footnote)] font-semibold text-[color:var(--text)]">
                استرجاع نسخة احتياطية (JSON أو ZIP)
              </p>
              <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                يُعرض ملخص الفروقات والتحذيرات أولاً، ولا يُنفذ الاسترجاع إلا بعد كتابة كلمة التأكيد.
              </p>
            </div>
            <input
              type="file"
              accept=".json,.zip"
              aria-label="اختيار ملف نسخة احتياطية للاسترجاع"
              onChange={handleSelectRestoreFile}
              className="text-[length:var(--text-caption)] text-[color:var(--text-2)] file:me-3 file:py-1.5 file:px-4 file:rounded-full file:border-0 file:text-[length:var(--text-caption)] file:font-semibold file:bg-[color:var(--strong)] file:text-[color:var(--on-strong)] cursor-pointer"
            />
          </div>

          {restorePreview && restorePayload && (
            <form
              onSubmit={handleExecuteRestore}
              style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
              className="squircle-md border p-3.5 space-y-3 text-[length:var(--text-footnote)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-[color:var(--text)]">
                  معاينة الاسترجاع — <bdi>{restorePayload.fileName}</bdi>
                </p>
                {restorePreview.earliestDate && (
                  <Chip tone="info">
                    النطاق: <bdi className="font-mono">{restorePreview.earliestDate}</bdi> ←{' '}
                    <bdi className="font-mono">{restorePreview.latestDate}</bdi>
                  </Chip>
                )}
              </div>

              {restorePreview.warnings.length > 0 && (
                <div
                  style={{ backgroundColor: 'var(--warning-soft)', borderColor: 'var(--line)' }}
                  className="squircle-md border p-2.5 text-[color:var(--warning)] space-y-1 text-[length:var(--text-caption)]"
                >
                  {restorePreview.warnings.map((w, i) => (
                    <p key={i}>• {w}</p>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[length:var(--text-caption)]">
                {[
                  ['العمال', 'workers'],
                  ['المجموعات', 'groups'],
                  ['سجلات الحضور', 'attendance'],
                  ['الأيام', 'days'],
                ].map(([label, key]) => (
                  <div
                    key={key}
                    style={{ backgroundColor: 'var(--surface-3)', borderColor: 'var(--line)' }}
                    className="squircle-md border p-2.5"
                  >
                    <p className="text-[color:var(--text-3)]">{label}</p>
                    <p className="font-mono font-semibold text-[color:var(--text)] mt-0.5">
                      <bdi>
                        {restorePreview.currentCounts[key] ?? 0} ← {restorePreview.incomingCounts[key] ?? 0}
                      </bdi>
                    </p>
                  </div>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
                <div className="flex-1">
                  <Input
                    label="اكتب كلمة «إعادة» للتأكيد قبل الاستبدال"
                    required
                    value={restoreConfirmWord}
                    onChange={(e) => setRestoreConfirmWord(e.target.value)}
                    placeholder="إعادة"
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setRestorePayload(null);
                    setRestorePreview(null);
                    setRestoreConfirmWord('');
                  }}
                >
                  إلغاء
                </Button>
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={restoreBusy || restoreConfirmWord.trim() !== 'إعادة'}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {restoreBusy ? 'جاري الاسترجاع...' : 'تأكيد استرجاع النسخة'}
                </Button>
              </div>
            </form>
          )}

          {(data.backupHistory?.length ?? 0) > 0 && (
            <div className="pt-2 space-y-1.5">
              <p className="text-[length:var(--text-caption)] font-semibold text-[color:var(--text-2)]">
                سجل النسخ الاحتياطية الأخيرة ({data.backupHistory?.length ?? 0})
              </p>
              <div className="divide-y divide-[color:var(--line)]">
                {(data.backupHistory ?? []).slice(0, 6).map((bh: any) => (
                  <GroupedRow
                    key={bh.id}
                    title={<bdi className="font-mono">{bh.fileName}</bdi>}
                    subtitle={`${bh.reason} · ${bh.createdBy} · ${String(bh.createdAt).slice(0, 16).replace('T', ' ')}`}
                    value={<Chip tone="neutral">{String(bh.format ?? 'json').toUpperCase()}</Chip>}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </GroupedSection>
    </div>
  );
};

export const ImporterView: React.FC<{
  data: BootstrapData;
  onRefresh: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
}> = ({ data, onRefresh, onError, onToast }) => {
  const [dryRun, setDryRun] = useState<ImportDryRunResult | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
      const base64 = btoa(binary);

      const res = await apiRequest<ImportDryRunResult>('/api/imports/dry-run', {
        method: 'POST',
        body: { fileName: file.name, contentBase64: base64 },
      });
      setDryRun(res);
    } catch (err) {
      onError(err);
    }
  };

  const handleCommit = async () => {
    if (!dryRun) return;
    try {
      await apiRequest('/api/imports/commit', { method: 'POST', body: { dryRun } });
      setConfirmOpen(false);
      setDryRun(null);
      onToast('تم تنفيذ الاستيراد وحفظ الدفعة القابلة للتراجع');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleRollback = async (batchId: string) => {
    try {
      await apiRequest(`/api/imports/${batchId}/rollback`, { method: 'POST' });
      onToast('تم التراجع الكامل عن دفعة الاستيراد');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-5">
      <GroupedSection
        title="الاستيراد أحادي الاتجاه (JSON / Excel التخطيطات الثلاثة)"
        subtitle="يقرأ النظام تقارير التوزيع السابقة أو تصدير JSON، يكتشف التاريخ والتخطيط تلقائياً، ويمنع التكرار عبر بصمة SHA-256."
      >
        <div className="p-3.5 space-y-4">
          <div className="flex items-center gap-2 text-[length:var(--text-footnote)] text-[color:var(--text-2)]">
            <FileUp className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <input
              type="file"
              accept=".json,.xlsx"
              onChange={handleFileChange}
              className="block w-full text-[length:var(--text-footnote)] text-[color:var(--text-2)] file:me-3 file:py-1.5 file:px-4 file:rounded-full file:border-0 file:text-[length:var(--text-caption)] file:font-semibold file:bg-[color:var(--strong)] file:text-[color:var(--on-strong)] cursor-pointer"
            />
          </div>

          {dryRun && (
            <div
              style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
              className="squircle-md border p-3.5 space-y-3 text-[length:var(--text-footnote)]"
            >
              <h3 className="font-semibold text-[color:var(--text)]">
                تقرير المعاينة قبل التنفيذ — <bdi>{dryRun.fileName}</bdi>
              </h3>
              {dryRun.duplicate && (
                <p className="font-semibold text-[color:var(--danger)]">
                  هذا الملف مستورد مسبقاً (بصمة SHA-256 مطابقة).
                </p>
              )}
              <ul className="space-y-1 text-[color:var(--text-2)] list-disc ps-4">
                {dryRun.analysisAr.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => setDryRun(null)}>
                  إلغاء
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={dryRun.duplicate}
                  onClick={() => setConfirmOpen(true)}
                >
                  تنفيذ الاستيراد
                </Button>
              </div>
            </div>
          )}
        </div>
      </GroupedSection>

      <GroupedSection title={`سجل دفعات الاستيراد (${data.importBatches.length})`}>
        {data.importBatches.length === 0 ? (
          <EmptyState title="لا توجد عمليات استيراد سابقة" />
        ) : (
          data.importBatches.map((b) => (
            <GroupedRow
              key={b.id}
              title={<bdi>{b.fileName}</bdi>}
              subtitle={b.summaryAr}
              value={
                b.rolledBack ? (
                  <Chip tone="warning">تم التراجع</Chip>
                ) : (
                  <Button size="sm" variant="destructive" onClick={() => handleRollback(b.id)}>
                    <RotateCcw className="w-3.5 h-3.5" />
                    تراجع عن الدفعة
                  </Button>
                )
              }
            />
          ))
        )}
      </GroupedSection>

      <ConfirmModal
        open={confirmOpen}
        title="تأكيد تنفيذ الاستيراد"
        description={`سيتم إضافة ${dryRun?.workersToCreate.length ?? 0} عامل و ${dryRun?.attendanceToCreate.length ?? 0} سجل حضور مغلق كمصدر استيراد.`}
        typeToConfirmWord="استيراد"
        onConfirm={handleCommit}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
};

export const AuditAndErrorsView: React.FC<{
  onError: (err: unknown) => void;
}> = ({ onError }) => {
  const [auditData, setAuditData] = useState<{
    chainVerification: { valid: boolean; checkedCount: number; reason?: string };
    auditLogs: any[];
    errorLogs: any[];
    mergeLogs?: any[];
    domainEvents?: any[];
  } | null>(null);

  useEffect(() => {
    apiRequest<NonNullable<typeof auditData>>('/api/audit').then(setAuditData).catch(onError);
  }, []);

  if (!auditData) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-14 w-full" />
        <SkeletonBlock className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Integrity Banner */}
      <div
        style={{
          backgroundColor: auditData.chainVerification.valid
            ? 'var(--success-soft)'
            : 'var(--danger-soft)',
          borderColor: 'var(--line)',
          color: auditData.chainVerification.valid ? 'var(--success)' : 'var(--danger)',
        }}
        className="bento-card border p-4 flex items-center gap-3 text-[length:var(--text-body)] font-semibold"
      >
        {auditData.chainVerification.valid ? (
          <CheckCircle2 className="w-5 h-5 shrink-0" />
        ) : (
          <ShieldAlert className="w-5 h-5 shrink-0" />
        )}
        <span>
          {auditData.chainVerification.valid
            ? `سلسلة التدقيق المترابطة سليمة وموثقة (${auditData.chainVerification.checkedCount} سجل بدون أي تلاعب)`
            : auditData.chainVerification.reason}
        </span>
      </div>

      {/* Audit Logs */}
      <GroupedSection title="سجل التدقيق غير القابل للتعديل">
        <div className="p-3">
          <DataTable
            rows={auditData.auditLogs}
            rowKey={(l) => l.id}
            enableColumnToggle
            emptyTitle="لا توجد قيود تدقيق"
            columns={[
              {
                key: 'seq',
                header: '#',
                sortable: true,
                sortValue: (l) => l.seq,
                render: (l) => <bdi className="font-mono tabular-nums">{l.seq}</bdi>,
              },
              {
                key: 'timestamp',
                header: 'الوقت',
                render: (l) => (
                  <bdi className="font-mono text-[color:var(--text-3)]">
                    {l.timestamp.slice(0, 19).replace('T', ' ')}
                  </bdi>
                ),
              },
              {
                key: 'actor',
                header: 'المستخدم',
                render: (l) => (
                  <span>
                    {l.actorName} (<bdi className="font-mono">{l.actorRole}</bdi>)
                  </span>
                ),
              },
              {
                key: 'action',
                header: 'العملية',
                render: (l) => <Chip tone="neutral"><bdi className="font-mono">{l.action}</bdi></Chip>,
              },
              {
                key: 'entity',
                header: 'الكيان',
                render: (l) => l.entity,
              },
              {
                key: 'hash',
                header: 'البصمة',
                render: (l) => (
                  <bdi className="font-mono text-[color:var(--text-3)]">{l.hash.slice(0, 12)}</bdi>
                ),
              },
            ]}
            renderMobileCard={(l) => (
              <div className="space-y-1 text-[length:var(--text-caption)]">
                <div className="flex items-center justify-between gap-2">
                  <Chip tone="neutral"><bdi className="font-mono">{l.action}</bdi></Chip>
                  <bdi className="font-mono text-[color:var(--text-3)]">#{l.seq}</bdi>
                </div>
                <p className="text-[color:var(--text)] font-medium">
                  {l.actorName} · {l.entity}
                </p>
                <p className="text-[color:var(--text-3)] font-mono">
                  <bdi>{l.timestamp.slice(0, 19).replace('T', ' ')} · {l.hash.slice(0, 12)}</bdi>
                </p>
              </div>
            )}
          />
        </div>
      </GroupedSection>

      {/* Domain Events Outbox & Merge Logs */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <GroupedSection title="صندوق أحداث النظام (Domain Outbox)">
          {!(auditData.domainEvents?.length) ? (
            <EmptyState title="لا توجد أحداث مسجلة بعد" />
          ) : (
            <div className="max-h-60 overflow-y-auto divide-y divide-[color:var(--line)]">
              {auditData.domainEvents.map((ev: any) => (
                <GroupedRow
                  key={ev.id}
                  title={<bdi className="font-mono text-[color:var(--accent)]">{ev.type}</bdi>}
                  value={<bdi className="font-mono">{ev.timestamp.slice(0, 19).replace('T', ' ')}</bdi>}
                />
              ))}
            </div>
          )}
        </GroupedSection>

        <GroupedSection title={`سجل عمليات الدمج (${auditData.mergeLogs?.length ?? 0})`}>
          {!(auditData.mergeLogs?.length) ? (
            <EmptyState title="لم تُنفذ عمليات دمج" />
          ) : (
            <div className="max-h-60 overflow-y-auto divide-y divide-[color:var(--line)]">
              {auditData.mergeLogs.map((m: any) => (
                <GroupedRow
                  key={m.id}
                  title={`دمج ${m.entityType === 'worker' ? 'عامل' : m.entityType === 'equipment' ? 'آلية' : 'مجموعة'} · ${m.reason}`}
                  subtitle={<bdi className="font-mono">{m.timestamp.slice(0, 19).replace('T', ' ')}</bdi>}
                />
              ))}
            </div>
          )}
        </GroupedSection>
      </div>

      {/* Error Logs */}
      <GroupedSection title={`سجل الأخطاء والتنبيهات (${auditData.errorLogs.length})`}>
        {auditData.errorLogs.length === 0 ? (
          <EmptyState title="لا توجد أخطاء مسجلة" />
        ) : (
          auditData.errorLogs.map((e) => (
            <GroupedRow
              key={e.id}
              title={
                <span>
                  <Chip tone="danger" className="me-2"><bdi className="font-mono">{e.code}</bdi></Chip>
                  {e.message}
                </span>
              }
              subtitle={e.cause}
              value={<bdi className="font-mono">{e.requestId.slice(0, 8)}</bdi>}
            />
          ))
        )}
      </GroupedSection>
    </div>
  );
};

export const DataHealthView: React.FC<{
  onError: (err: unknown) => void;
}> = ({ onError }) => {
  const [report, setReport] = useState<DataHealthReport | null>(null);
  const [loading, setLoading] = useState(false);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<DataHealthReport>('/api/admin/data-health');
      setReport(res);
    } catch (err) {
      onError(err);
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    loadHealth();
  }, [loadHealth]);

  if (!report) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-14 w-full" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <SkeletonBlock className="h-28 w-full" />
          <SkeletonBlock className="h-28 w-full" />
          <SkeletonBlock className="h-28 w-full" />
          <SkeletonBlock className="h-28 w-full" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Status Banner */}
      <div
        style={{
          backgroundColor: report.healthy ? 'var(--success-soft)' : 'var(--warning-soft)',
          borderColor: 'var(--line)',
          color: report.healthy ? 'var(--success)' : 'var(--warning)',
        }}
        className="bento-card border p-4 flex flex-wrap items-center justify-between gap-3 text-[length:var(--text-body)] font-semibold"
      >
        <div className="flex items-center gap-3">
          {report.healthy ? (
            <CheckCircle2 className="w-5 h-5 shrink-0" />
          ) : (
            <ShieldAlert className="w-5 h-5 shrink-0" />
          )}
          <span>
            {report.healthy
              ? 'سلامة البيانات سليمة: لا توجد تكرارات نشطة أو مراجع يتيمة حرجة.'
              : `تم رصد ${report.issues.length} ملاحظة تتطلب المراجعة في سلامة البيانات.`}
          </span>
        </div>
        <Button size="sm" variant="secondary" onClick={loadHealth} disabled={loading}>
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          فحص الآن
        </Button>
      </div>

      {/* Summary Bento Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <BentoCard title="الأيام المتتبعة" icon={<Activity className="w-4 h-4" />}>
          <HeroStat
            value={report.summary.totalDaysTracked}
            dimSuffix={`يوم · ${report.summary.closedDays} مغلق`}
            caption={
              report.summary.earliestDate
                ? `${report.summary.earliestDate} ← ${report.summary.latestEnteredDate}`
                : 'لا توجد أيام مدخلة'
            }
          />
        </BentoCard>
        <BentoCard title="سجلات الحضور اليومية">
          <HeroStat
            value={report.summary.attendanceActiveRecords}
            dimSuffix={`نشط · ${report.summary.attendanceSoftDeletedRecords} محذوف ناعم`}
            caption={`فجوات أيام العمل: ${report.summary.gapDatesCount}`}
          />
        </BentoCard>
        <BentoCard title="القاعدة الدائمة">
          <HeroStat
            value={report.summary.workersTotal}
            dimSuffix={`عامل · ${report.summary.groupsActive} مجموعة فعّالة`}
            caption={`فعّال: ${report.summary.workersActive} · معطّل/مؤرشف: ${report.summary.workersDisabledOrArchived}`}
          />
        </BentoCard>
        <BentoCard title="النسخ الاحتياطي والتدقيق" icon={<DatabaseBackup className="w-4 h-4" />}>
          <HeroStat
            value={report.summary.backupHistoryCount}
            dimSuffix="نسخة مسجلة"
            caption={
              report.summary.lastBackupAt
                ? `آخر نسخة: ${report.summary.lastBackupAt.slice(0, 16).replace('T', ' ')}`
                : 'لم تُؤخذ نسخة بعد'
            }
          />
        </BentoCard>
      </div>

      {/* Diagnostic Issues */}
      <GroupedSection title={`نتائج الفحص والتنبيهات (${report.issues.length})`}>
        {report.issues.length === 0 ? (
          <EmptyState title="سجل نظيف 100%" subtitle="جميع الفحوصات القرائية بدون أي تعارضات." />
        ) : (
          report.issues.map((issue) => (
            <GroupedRow
              key={issue.code}
              title={
                <div className="flex flex-wrap items-center gap-2">
                  <Chip
                    tone={
                      issue.severity === 'blocker' || issue.severity === 'high'
                        ? 'danger'
                        : issue.severity === 'medium'
                        ? 'warning'
                        : 'info'
                    }
                  >
                    {issue.severity}
                  </Chip>
                  <span>{issue.title}</span>
                </div>
              }
              subtitle={
                issue.samples.length > 0
                  ? `${issue.details} — أمثلة: ${issue.samples.join(' · ')}`
                  : issue.details
              }
              value={<bdi className="font-mono">{issue.count}</bdi>}
            />
          ))
        )}
      </GroupedSection>

      {/* Gap Dates & Duplicate Worker Candidates */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GroupedSection title={`أيام عمل بدون سجلات (${report.gapDates.length})`}>
          {report.gapDates.length === 0 ? (
            <EmptyState title="لا توجد فجوات عمل غير مبررة" />
          ) : (
            <div className="p-3.5 flex flex-wrap gap-1.5">
              {report.gapDates.slice(0, 24).map((dt) => (
                <Chip key={dt} tone="neutral">
                  <bdi className="font-mono">{dt}</bdi>
                </Chip>
              ))}
            </div>
          )}
        </GroupedSection>

        <GroupedSection title={`تشابهات محتملة في القاعدة (${report.duplicateWorkers.length})`}>
          {report.duplicateWorkers.length === 0 ? (
            <EmptyState title="لا توجد تكرارات محتملة في دليل العمال" />
          ) : (
            report.duplicateWorkers.map((d, idx) => (
              <GroupedRow
                key={`${d.workerA.id}-${d.workerB.id}-${idx}`}
                title={`${d.workerA.fullName} ↔ ${d.workerB.fullName}`}
                subtitle={d.reason}
                value={
                  <bdi className="font-mono text-[length:var(--text-caption)]">
                    {d.workerA.employeeNo} / {d.workerB.employeeNo}
                  </bdi>
                }
              />
            ))
          )}
        </GroupedSection>
      </div>
    </div>
  );
};
