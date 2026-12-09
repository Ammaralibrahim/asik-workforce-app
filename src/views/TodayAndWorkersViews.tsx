import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  ClipboardPaste,
  Edit3,
  FileText,
  FileWarning,
  GitMerge,
  Lock,
  Plus,
  PowerOff,
  RotateCcw,
  Search,
  Truck,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiRequest } from '../client/api.ts';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import {
  AreaChart,
  type BarDatum,
  BentoCard,
  Button,
  Chip,
  Combobox,
  DataTable,
  DonutProgress,
  EmptyState,
  GroupedRow,
  GroupedSection,
  Heatmap,
  HeroStat,
  Input,
  ListRow,
  MiniBars,
  SegmentedControl,
  Select,
  SheetOrDialog,
} from '../components/ui/index.ts';
import type { WorkArea, WorkGroup, Worker, DayLifecycle } from '../server/types.ts';

export interface BootstrapData {
  date: string;
  today: string;
  dayType: string;
  shift: { start: string; end: string; lunchStart?: string; lunchEnd?: string };
  settings: any;
  workAreas: WorkArea[];
  workers: Worker[];
  groups: (WorkGroup & { effectiveEngineerName?: string; engineerOverrideReason?: string })[];
  attendance: any[];
  softDeletedAttendance?: any[];
  yesterdayDate?: string | null;
  yesterdayPresentCount?: number;
  allAttendanceDatesCount?: number;
  dayLifecycle: DayLifecycle;
  closingReadiness: { canClose: boolean; blockers: string[]; warnings: string[]; recordCount: number };
  alerts: {
    dormancyAlerts: { workerId: string; workerName: string; employeeNo: string; daysAbsent: number; message: string }[];
    permitAlerts: {
      workerId: string;
      workerName: string;
      documentLabel: string;
      documentNumber: string;
      expiryDate: string;
      daysRemaining: number;
      expired: boolean;
    }[];
  };
  contractors: any[];
  equipment: any[];
  equipmentLogs: any[];
  equipmentReportPreview?: any;
  abortedWorks: any[];
  softDeletedAbortedWorks?: any[];
  reportArchive: any[];
  importBatches: any[];
  backupHistory?: any[];
  calendarSummary?: Record<string, { state: 'draft' | 'entered' | 'closed' | 'reopened'; presentCount: number; warningsCount: number }>;
  standingAssignments?: any[];
  domainEvents?: any[];
  serverSavedAt?: string;
}

const DAY_TYPE_AR: Record<string, string> = {
  normal: 'يوم عمل عادي',
  friday: 'يوم جمعة',
  holiday: 'عطلة رسمية',
  ramadan: 'دوام رمضان',
  stop_work: 'توقف بأمر الجهة',
};

export const TodayCommandView: React.FC<{
  data: BootstrapData;
  userName?: string;
  onNavigate: (tab: string) => void;
  onRefresh: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
}> = ({ data, userName, onNavigate, onRefresh, onError, onToast }) => {
  const [timeframe, setTimeframe] = useState<'day' | 'week' | 'month'>('day');
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [reopenModalOpen, setReopenModalOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');

  const activeWorkersCount = data.workers.filter((w) => w.status === 'active').length;
  const presentCount = data.attendance.filter((a) => a.status === 'present').length;
  const waitingCount = data.attendance.filter((a) => a.status === 'present' && !a.groupId).length;
  const distributedCount = presentCount - waitingCount;
  const equipCount = data.equipmentLogs.filter((l) => l.workState && l.workState !== 'unset').length;
  const activeEquipCount =
    data.equipmentReportPreview?.expectedEquipmentCount ??
    data.equipment.filter((e) => e.active !== false && (e.status ?? 'active') === 'active').length;

  const isRollCallNotStarted =
    presentCount === 0 && data.attendance.length === 0 && data.dayLifecycle.state === 'draft';

  let nextActionLabel = isRollCallNotStarted ? 'ابدأ التفقد الصباحي' : 'لصق قائمة التفقد الصباحي';
  let nextActionTab = 'rollcall';
  if (presentCount > 0 && waitingCount > 0) {
    nextActionLabel = `توزيع ${waitingCount} عامل بانتظار التوزيع`;
    nextActionTab = 'distribution';
  } else if (presentCount > 0 && data.dayLifecycle.state !== 'closed') {
    nextActionLabel = 'مراجعة الحضور وإغلاق اليوم';
    nextActionTab = 'attendance';
  } else if (data.dayLifecycle.state === 'closed') {
    nextActionLabel = 'تصدير تقرير التوزيع المعتمد';
    nextActionTab = 'reports';
  }

  const handleCloseDay = async () => {
    try {
      await apiRequest(`/api/days/${data.date}/close`, {
        method: 'POST',
        body: { overrideReason: overrideReason.trim() || undefined },
      });
      setCloseModalOpen(false);
      setOverrideReason('');
      onToast(`تم إغلاق يوم ${data.date} بنجاح`);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleReopenDay = async () => {
    try {
      await apiRequest(`/api/days/${data.date}/reopen`, {
        method: 'POST',
        body: { reason: reopenReason },
      });
      setReopenModalOpen(false);
      setReopenReason('');
      onToast(`تمت إعادة فتح يوم ${data.date}`);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleDormancyAction = async (workerId: string, action: 'suspend' | 'snooze' | 'ignore') => {
    try {
      if (action === 'suspend') {
        await apiRequest(`/api/workers/${workerId}`, {
          method: 'PATCH',
          body: { status: 'suspended', statusReason: 'تعطيل تلقائي بسبب الغياب المتصل' },
        });
        onToast('تم تعطيل العامل مؤقتاً مع حفظ كامل سجلاته السابقة');
      } else if (action === 'snooze') {
        const d = new Date();
        d.setDate(d.getDate() + 3);
        await apiRequest(`/api/workers/${workerId}`, {
          method: 'PATCH',
          body: { dormancySnoozedUntil: d.toISOString().slice(0, 10) },
        });
        onToast('تم تأجيل التذكير لمدة 3 أيام');
      } else {
        await apiRequest(`/api/workers/${workerId}`, {
          method: 'PATCH',
          body: { dormancyIgnored: true },
        });
        onToast('تم تجاهل تنبيه الغياب لهذا العامل');
      }
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const dayStateLabel =
    data.dayLifecycle.state === 'closed'
      ? 'مغلق ومعتمد'
      : data.dayLifecycle.state === 'reopened'
      ? 'معاد فتحه'
      : data.dayLifecycle.state === 'entered'
      ? 'قيد الإدخال'
      : 'مسودة';

  const dayStateTone =
    data.dayLifecycle.state === 'closed'
      ? 'success'
      : data.dayLifecycle.state === 'reopened'
      ? 'info'
      : data.dayLifecycle.state === 'entered'
      ? 'warning'
      : 'neutral';

  // Build real chart series from live attendance, groups, and calendarSummary
  const groupBars = useMemo<BarDatum[]>(() => {
    const counts: BarDatum[] = data.groups
      .filter((g) => g.active !== false)
      .map((g, idx) => {
        const count = data.attendance.filter((a) => a.status === 'present' && a.groupId === g.id).length;
        return {
          id: g.id,
          label: g.name.replace(/^مجموعة\s+/u, ''),
          value: count,
          deltaText: presentCount > 0 ? `${Math.round((count / presentCount) * 100)}%` : undefined,
          tone: idx === 0 && count > 0 ? 'accent' : 'neutral',
        };
      });
    if (waitingCount > 0) {
      counts.push({
        id: 'waiting',
        label: 'انتظار',
        value: waitingCount,
        deltaText: presentCount > 0 ? `${Math.round((waitingCount / presentCount) * 100)}%` : undefined,
        tone: 'highlight',
      });
    }
    return counts.slice(0, 7);
  }, [data.groups, data.attendance, presentCount, waitingCount]);

  const groupAvg = useMemo(() => {
    if (groupBars.length === 0) return undefined;
    const sum = groupBars.reduce((acc, item) => acc + item.value, 0);
    return Math.round((sum / groupBars.length) * 10) / 10;
  }, [groupBars]);

  const areaPoints = useMemo(() => {
    const summaryEntries = Object.entries(data.calendarSummary ?? {})
      .sort(([a], [b]) => a.localeCompare(b));
    const sliceLen = timeframe === 'day' ? 7 : timeframe === 'week' ? 14 : 30;
    const sliced = summaryEntries.slice(-sliceLen);
    if (sliced.length === 0) {
      return [
        {
          label: data.date.slice(5),
          primary: presentCount,
          secondary: activeWorkersCount > 0 ? activeWorkersCount : undefined,
        },
      ];
    }
    return sliced.map(([dateKey, info]) => ({
      label: dateKey.slice(5),
      primary: info.presentCount,
      secondary: activeWorkersCount > 0 ? activeWorkersCount : undefined,
    }));
  }, [data.calendarSummary, data.date, presentCount, activeWorkersCount, timeframe]);

  const heatmapData = useMemo(() => {
    const summaryEntries = Object.entries(data.calendarSummary ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-5);
    const cols = summaryEntries.length > 0 ? summaryEntries.map(([d]) => d.slice(5)) : [data.date.slice(5)];
    const rows = ['حضور مسجل', 'تنبيهات'];
    const cells: { rowLabel: string; colLabel: string; value: number }[] = [];
    for (const col of cols) {
      const fullEntry = summaryEntries.find(([d]) => d.slice(5) === col)?.[1];
      cells.push({
        rowLabel: 'حضور مسجل',
        colLabel: col,
        value: fullEntry ? fullEntry.presentCount : presentCount,
      });
      cells.push({
        rowLabel: 'تنبيهات',
        colLabel: col,
        value: fullEntry ? fullEntry.warningsCount : data.closingReadiness.warnings.length,
      });
    }
    return { rows, cols, cells };
  }, [data.calendarSummary, data.date, presentCount, data.closingReadiness.warnings.length]);

  const coveragePct = presentCount > 0 ? Math.round((distributedCount / presentCount) * 100) : 0;

  const recentFeed = useMemo(() => {
    const events = (data.domainEvents ?? []).slice(0, 5);
    if (events.length > 0) {
      return events.map((ev: any) => ({
        id: ev.id,
        title: ev.summary ?? ev.type,
        subtitle: ev.timestamp ? ev.timestamp.slice(0, 16).replace('T', ' ') : data.date,
        chipLabel: ev.type?.includes('close') ? 'إغلاق' : ev.type?.includes('report') ? 'تقرير' : 'تحديث',
        tone: (ev.type?.includes('close') ? 'success' : ev.type?.includes('warn') ? 'warning' : 'accent') as 'success' | 'warning' | 'accent',
      }));
    }
    return data.attendance.slice(0, 5).map((rec) => {
      const w = data.workers.find((x) => x.id === rec.workerId);
      const grp = rec.groupId ? data.groups.find((g) => g.id === rec.groupId) : null;
      return {
        id: rec.id,
        title: w?.fullName ?? rec.workerId,
        subtitle: grp ? grp.name : 'بانتظار التوزيع على مشرف',
        chipLabel: rec.status === 'present' ? (grp ? 'موزع' : 'انتظار') : 'غير حاضر',
        tone: (rec.status === 'present' ? (grp ? 'success' : 'warning') : 'neutral') as 'success' | 'warning' | 'neutral',
        tab: grp ? 'attendance' : 'distribution',
      };
    });
  }, [data.domainEvents, data.attendance, data.workers, data.groups, data.date]);

  return (
    <div className="space-y-5">
      {/* Dual-weight Hero Welcome Row + Timeframe Pill Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-[length:var(--text-caption)] text-[color:var(--text-3)]">
            <span>{data.settings.projectName}</span>
            <span>·</span>
            <bdi className="font-mono">{data.date}</bdi>
            <span>·</span>
            <span>{DAY_TYPE_AR[data.dayType] ?? data.dayType}</span>
          </div>
          <h2
            style={{ fontSize: 'var(--text-large)' }}
            className="font-medium tracking-tight leading-tight text-[color:var(--text)]"
          >
            مرحباً بعودتك،{' '}
            <span className="text-[color:var(--text-3)] font-normal">
              {userName || data.settings.companyName}
            </span>
          </h2>
        </div>

        <SegmentedControl
          value={timeframe}
          onChange={setTimeframe}
          ariaLabel="نطاق المؤشرات"
          options={[
            { id: 'day', label: 'اليوم' },
            { id: 'week', label: 'أسبوع' },
            { id: 'month', label: 'شهر' },
          ]}
        />
      </div>

      {/* Primary Bento Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Hero Card (2 columns) — Strictly Today's attendance, never master catalog count */}
        <BentoCard
          size="lg"
          glow
          className="md:col-span-2"
          title="الحاضرون اليوم"
          subtitle={
            isRollCallNotStarted
              ? `لم يبدأ تفقد يوم ${data.date} بعد`
              : `الإجراء التالي: ${nextActionLabel}`
          }
          action={
            <div className="flex items-center gap-1.5">
              {isRollCallNotStarted && <Chip tone="neutral">لم يبدأ التفقد</Chip>}
              <Chip tone={dayStateTone} dot>{dayStateLabel}</Chip>
            </div>
          }
        >
          <div className="flex flex-col justify-between gap-5 h-full">
            <div className="space-y-2">
              <HeroStat
                value={presentCount}
                dimSuffix={isRollCallNotStarted ? 'لم يبدأ التفقد' : `بتاريخ ${data.date}`}
                trend={{
                  text: isRollCallNotStarted
                    ? '0 مُسجّل اليوم'
                    : waitingCount > 0
                    ? `${waitingCount} بانتظار التوزيع`
                    : `${distributedCount} موزع`,
                  positive: waitingCount === 0 && presentCount > 0,
                  highlight: presentCount > 0 && waitingCount === 0,
                }}
                caption={`جاهزية الإغلاق: ${data.closingReadiness.blockers.length} نواقص · ${data.closingReadiness.warnings.length} تنبيهات`}
              />
              {data.yesterdayDate && (
                <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] tabular-nums">
                  أمس (<bdi className="font-mono">{data.yesterdayDate}</bdi>):{' '}
                  <bdi className="font-mono font-medium">{data.yesterdayPresentCount ?? 0}</bdi> حاضر
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button variant="primary" onClick={() => onNavigate(nextActionTab)}>
                {nextActionLabel}
                <ArrowLeft className="w-4 h-4" />
              </Button>

              {isRollCallNotStarted && (
                <Button variant="secondary" onClick={() => onNavigate('smartpaste')}>
                  <ClipboardPaste className="w-4 h-4" />
                  لصق ذكي
                </Button>
              )}

              {data.dayLifecycle.state !== 'closed' ? (
                <Button variant="secondary" onClick={() => setCloseModalOpen(true)}>
                  <Lock className="w-4 h-4" />
                  إغلاق اليوم
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => setReopenModalOpen(true)}>
                  <RotateCcw className="w-4 h-4" />
                  إعادة فتح اليوم
                </Button>
              )}
            </div>
          </div>
        </BentoCard>

        {/* Distribution Coverage Card */}
        <BentoCard
          title="تغطية التوزيع"
          subtitle={`ضمن ${data.groups.length} مجموعة ومشرف`}
          icon={<Users className="w-4 h-4" />}
          action={
            <Button size="sm" variant="ghost" onClick={() => onNavigate('distribution')}>
              التفاصيل
            </Button>
          }
        >
          <div className="flex items-center justify-between gap-4 pt-1">
            <HeroStat
              value={distributedCount}
              dimSuffix={waitingCount > 0 ? `+${waitingCount} انتظار` : 'مكتمل'}
              caption="العاملون الموزعون على المشرفين"
            />
            <DonutProgress percent={coveragePct} label="نسبة التوزيع" size={72} />
          </div>
        </BentoCard>

        {/* Equipment Logs Card */}
        <BentoCard
          title="تشغيل الآليات"
          subtitle="سجلات الموقع اليومية"
          icon={<Truck className="w-4 h-4" />}
          action={
            <Button size="sm" variant="ghost" onClick={() => onNavigate('equipment')}>
              فتح
            </Button>
          }
        >
          <HeroStat
            value={equipCount}
            dimSuffix={`/ ${activeEquipCount} آلية`}
            trend={
              equipCount > 0
                ? { text: 'مسجل اليوم', positive: true }
                : { text: 'بانتظار الإدخال', positive: false }
            }
            caption="آليات العمل والانتظار المسجلة بتاريخ اليوم"
          />
        </BentoCard>
      </div>

      {/* Bento Analytics Row (Pure SVG Token Charts) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <BentoCard
          className="lg:col-span-5"
          title="توزيع الحاضرين على المشرفين"
          subtitle="عدد العمال في كل مجموعة مع المتوسط"
          icon={<BarChart3 className="w-4 h-4" />}
        >
          <MiniBars
            data={groupBars}
            ariaLabel="توزيع الحاضرين على المشرفين"
            unit="عامل"
            averageValue={groupAvg}
            averageLabel="المتوسط"
          />
        </BentoCard>

        <BentoCard
          className="lg:col-span-4"
          title="منحنى الحضور اليومي"
          subtitle={timeframe === 'day' ? 'آخر 7 أيام' : timeframe === 'week' ? 'آخر 14 يوماً' : 'آخر 30 يوماً'}
          icon={<Activity className="w-4 h-4" />}
        >
          <AreaChart
            data={areaPoints}
            ariaLabel="منحنى الحضور اليومي مقارنة بسقف القاعدة"
            primaryLabel="الحاضرون"
            secondaryLabel="سقف القاعدة"
            unit="عامل"
          />
        </BentoCard>

        <BentoCard
          className="lg:col-span-3"
          title="كثافة الأيام الأخيرة"
          subtitle="الحضور والتنبيهات المسجلة"
        >
          <Heatmap
            rows={heatmapData.rows}
            cols={heatmapData.cols}
            cells={heatmapData.cells}
            ariaLabel="خريطة كثافة الحضور والتنبيهات"
            unit="سجل"
          />
        </BentoCard>
      </div>

      {/* Recent Operations & Alerts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <BentoCard
          title="أحدث الحركات والدوام اليوم"
          subtitle="عرض مضغوط للحالات والأحداث الأخيرة"
          action={
            <Button size="sm" variant="secondary" onClick={() => onNavigate('attendance')}>
              سجل الحضور
            </Button>
          }
        >
          {recentFeed.length === 0 ? (
            <p className="py-6 text-center text-[length:var(--text-caption)] text-[color:var(--text-3)]">
              لم تسجل حركات لهذا اليوم بعد — ابدأ بالتفقد الصباحي.
            </p>
          ) : (
            <div className="divide-y divide-[color:var(--line)]">
              {recentFeed.map((item: any) => (
                <ListRow
                  key={item.id}
                  avatarText={String(item.title).trim().slice(0, 2)}
                  title={item.title}
                  subtitle={item.subtitle}
                  chip={{ label: item.chipLabel, tone: item.tone, dot: true }}
                  onMenuClick={() => onNavigate(item.tab ?? 'audit')}
                  menuLabel={`فتح تفاصيل ${item.title}`}
                />
              ))}
            </div>
          )}
        </BentoCard>

        {/* Dormancy & Permit Alerts */}
        {(data.alerts.dormancyAlerts.length > 0 || data.alerts.permitAlerts.length > 0) ? (
          <div className="space-y-4">
            {data.alerts.dormancyAlerts.length > 0 && (
              <GroupedSection title={`تنبيهات الغياب المتصل (${data.alerts.dormancyAlerts.length})`}>
                {data.alerts.dormancyAlerts.map((al) => (
                  <div key={al.workerId} className="p-3.5 space-y-2.5">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--warning)' }} />
                      <p className="text-[length:var(--text-footnote)] text-[color:var(--text)]">{al.message}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="destructive" onClick={() => handleDormancyAction(al.workerId, 'suspend')}>
                        تعطيل مؤقت
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => handleDormancyAction(al.workerId, 'snooze')}>
                        تذكيري بعد 3 أيام
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => handleDormancyAction(al.workerId, 'ignore')}>
                        تجاهل
                      </Button>
                    </div>
                  </div>
                ))}
              </GroupedSection>
            )}

            {data.alerts.permitAlerts.length > 0 && (
              <GroupedSection title={`تنبيهات انتهاء التصاريح الأمنية (${data.alerts.permitAlerts.length})`}>
                {data.alerts.permitAlerts.map((pa, idx) => (
                  <GroupedRow
                    key={`${pa.workerId}-${idx}`}
                    icon={<FileWarning className="w-4 h-4" style={{ color: pa.expired ? 'var(--danger)' : 'var(--warning)' }} />}
                    title={pa.workerName}
                    subtitle={`${pa.documentLabel} (${pa.documentNumber})`}
                    value={
                      <Chip tone={pa.expired ? 'danger' : 'warning'} dot>
                        {pa.expired ? `منتهي (${pa.expiryDate})` : `ينتهي خلال ${pa.daysRemaining} يوم`}
                      </Chip>
                    }
                  />
                ))}
              </GroupedSection>
            )}
          </div>
        ) : (
          <BentoCard
            title="تنبيهات التصاريح والغياب"
            subtitle="متابعة التصاريح الأمنية والانقطاع المتصل"
          >
            <div className="flex items-center gap-2.5 py-6 text-[length:var(--text-footnote)]" style={{ color: 'var(--success)' }}>
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <span>لا توجد تصاريح منتهية أو حالات غياب متصل تتطلب إجراءً حالياً.</span>
            </div>
          </BentoCard>
        )}
      </div>

      {/* Close Day SheetOrDialog */}
      <SheetOrDialog
        open={closeModalOpen}
        onOpenChange={setCloseModalOpen}
        title={`قائمة فحص إغلاق يوم ${data.date}`}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCloseModalOpen(false)}>
              إلغاء
            </Button>
            <Button
              variant="primary"
              disabled={!data.closingReadiness.canClose && !overrideReason.trim()}
              onClick={handleCloseDay}
            >
              اعتماد وإغلاق اليوم
            </Button>
          </>
        }
      >
        <div className="space-y-3.5 text-[length:var(--text-footnote)]">
          {data.closingReadiness.blockers.length === 0 && data.closingReadiness.warnings.length === 0 ? (
            <div className="flex items-center gap-2 font-medium" style={{ color: 'var(--success)' }}>
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>جميع الفحوصات مكتملة وجاهزة للإغلاق.</span>
            </div>
          ) : (
            <div className="space-y-2.5">
              {data.closingReadiness.blockers.length > 0 && (
                <div
                  style={{ backgroundColor: 'var(--danger-soft)', borderColor: 'var(--line)' }}
                  className="squircle-md border p-3 space-y-1 text-[color:var(--danger)]"
                >
                  <p className="font-semibold">نواقص تمنع الإغلاق:</p>
                  {data.closingReadiness.blockers.map((b, i) => (
                    <p key={i}>• {b}</p>
                  ))}
                </div>
              )}
              {data.closingReadiness.warnings.length > 0 && (
                <div
                  style={{ backgroundColor: 'var(--warning-soft)', borderColor: 'var(--line)' }}
                  className="squircle-md border p-3 space-y-1 text-[color:var(--warning)]"
                >
                  <p className="font-semibold">تنبيهات للمراجعة:</p>
                  {data.closingReadiness.warnings.map((w, i) => (
                    <p key={i}>• {w}</p>
                  ))}
                </div>
              )}
            </div>
          )}

          {!data.closingReadiness.canClose && (
            <Input
              label="سبب التجاوز (اختياري للإغلاق مع علامة غير نهائي)"
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="مثال: تعذر استلام ساعة خروج الورشة المسائية"
            />
          )}
        </div>
      </SheetOrDialog>

      {/* Reopen Day SheetOrDialog */}
      <SheetOrDialog
        open={reopenModalOpen}
        onOpenChange={setReopenModalOpen}
        title={`إعادة فتح يوم ${data.date}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReopenModalOpen(false)}>
              إلغاء
            </Button>
            <Button variant="primary" disabled={reopenReason.trim().length < 3} onClick={handleReopenDay}>
              تنفيذ إعادة الفتح
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-[length:var(--text-footnote)]">
          <Input
            label="سبب إعادة الفتح"
            required
            value={reopenReason}
            onChange={(e) => setReopenReason(e.target.value)}
            placeholder="مثال: تعديل وقت انصراف مجموعة اللحام"
          />
          <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
            تُحفظ نسخة اليوم قبل إعادة الفتح تلقائياً في سجل التدقيق المتسلسل.
          </p>
        </div>
      </SheetOrDialog>
    </div>
  );
};

export const WorkersView: React.FC<{
  data: BootstrapData;
  onRefresh: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
  onNavigate?: (tab: string) => void;
}> = ({ data, onRefresh, onError, onToast, onNavigate }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'disabled' | 'archived' | 'suspended'>('all');
  const [fullName, setFullName] = useState('');
  const [trade, setTrade] = useState('عامل عادي');
  const [phone, setPhone] = useState('');
  const [defaultGroupId, setDefaultGroupId] = useState('');
  const [markPresentToday, setMarkPresentToday] = useState(false);

  // Permit modal
  const [permitWorker, setPermitWorker] = useState<Worker | null>(null);
  const [docLabel, setDocLabel] = useState('تصريح دخول المطار T2');
  const [docNumber, setDocNumber] = useState('');
  const [docExpiry, setDocExpiry] = useState('');

  // Status / Lifecycle modal
  const [statusTarget, setStatusTarget] = useState<{ worker: Worker; nextState: 'active' | 'disabled' | 'archived' } | null>(null);
  const [lifecycleReason] = useState('تحديث الحالة');

  // Edit worker modal
  const [editWorker, setEditWorker] = useState<Worker | null>(null);
  const [editName, setEditName] = useState('');
  const [editTrade, setEditTrade] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editAliases, setEditAliases] = useState('');

  // Merge workers modal
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergeReason, setMergeReason] = useState('عامل مكرر الاسم');

  // Hard delete modal
  const [deleteCheck, setDeleteCheck] = useState<{
    worker: Worker;
    canHardDelete: boolean;
    references: string[];
  } | null>(null);

  const filtered = useMemo(
    () =>
      data.workers.filter((w) => {
        if (statusFilter !== 'all' && w.status !== statusFilter) return false;
        if (search.trim()) {
          const q = search.trim();
          return w.fullName.includes(q) || w.employeeNo.includes(q) || w.trade.includes(q);
        }
        return true;
      }),
    [data.workers, statusFilter, search]
  );

  const groupOptions = useMemo(
    () =>
      data.groups
        .filter((g) => g.active !== false)
        .map((g) => ({ value: g.id, label: g.name, subtitle: g.kind })),
    [data.groups]
  );

  const workerOptions = useMemo(
    () =>
      data.workers.map((w) => ({
        value: w.id,
        label: w.fullName,
        subtitle: `${w.employeeNo} · ${w.trade}`,
      })),
    [data.workers]
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/workers', {
        method: 'POST',
        body: {
          fullName,
          trade,
          phone: phone || undefined,
          defaultGroupId: defaultGroupId || undefined,
          markPresentDate: markPresentToday ? data.date : undefined,
        },
      });
      setFullName('');
      setPhone('');
      onToast(markPresentToday ? 'تمت إضافة العامل وتسجيله حاضراً اليوم بدون الحاجة لوقت دخول' : 'تمت إضافة العامل بنجاح');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleAddPermit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permitWorker) return;
    try {
      await apiRequest(`/api/workers/${permitWorker.id}`, {
        method: 'PATCH',
        body: {
          addDocument: {
            kind: 'access_permit',
            label: docLabel,
            number: docNumber,
            expiryDate: docExpiry || undefined,
          },
        },
      });
      setPermitWorker(null);
      setDocNumber('');
      setDocExpiry('');
      onToast('تمت إضافة الوثيقة/التصريح للعامل');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleLifecycleChange = async () => {
    if (!statusTarget) return;
    try {
      await apiRequest('/api/lifecycle/state', {
        method: 'POST',
        body: {
          entityType: 'worker',
          entityId: statusTarget.worker.id,
          targetState: statusTarget.nextState,
          reason: lifecycleReason.trim() || 'تحديث حالة العامل',
        },
      });
      setStatusTarget(null);
      onToast('تم تحديث حالة العامل وحفظ السجل التاريخي');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editWorker) return;
    try {
      await apiRequest(`/api/workers/${editWorker.id}`, {
        method: 'PATCH',
        body: {
          fullName: editName,
          trade: editTrade,
          phone: editPhone,
          aliases: editAliases.split(/[،,]/).map((s) => s.trim()).filter(Boolean),
        },
      });
      setEditWorker(null);
      onToast('تم تعديل بيانات العامل');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleMergeWorkers = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/workers/merge', {
        method: 'POST',
        body: {
          sourceWorkerId: mergeSourceId,
          targetWorkerId: mergeTargetId,
          reason: mergeReason,
        },
      });
      setMergeOpen(false);
      onToast('تم دمج العاملين ونقل السجلات مع حفظ نسخة التراجع');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const openHardDeleteCheck = async (w: Worker) => {
    try {
      const ref = await apiRequest<{ canHardDelete: boolean; references: string[] }>(
        `/api/lifecycle/references?entityType=worker&entityId=${w.id}`
      );
      setDeleteCheck({ worker: w, ...ref });
    } catch (err) {
      onError(err);
    }
  };

  const handleConfirmHardDelete = async () => {
    if (!deleteCheck) return;
    try {
      await apiRequest(`/api/lifecycle/worker/${deleteCheck.worker.id}`, { method: 'DELETE' });
      setDeleteCheck(null);
      onToast('تم الحذف النهائي للسجل غير المرتبط');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const totalCatalogCount = data.workers.length;
  const activeCatalogCount = data.workers.filter((w) => w.status === 'active').length;
  const disabledCatalogCount = data.workers.filter((w) => w.status === 'disabled' || w.status === 'suspended').length;
  const archivedCatalogCount = data.workers.filter((w) => w.status === 'archived').length;

  const sourceLabelAr = (src?: string) =>
    src === 'smart_paste'
      ? 'لصق ذكي'
      : src === 'attendance'
      ? 'سجل الحضور'
      : src === 'import'
      ? 'استيراد'
      : 'يدوي';

  return (
    <div className="space-y-5">
      {/* Master Catalog Summary Strip (strictly permanent catalog, separate from Today's count) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <BentoCard title="العمال في القاعدة" subtitle="إجمالي الدليل الدائم">
          <HeroStat value={totalCatalogCount} dimSuffix="مسجل" />
        </BentoCard>
        <BentoCard title="حالة القاعدة: فعّال">
          <HeroStat value={activeCatalogCount} dimSuffix="عامل فعّال" />
        </BentoCard>
        <BentoCard title="معطّل / موقوف">
          <HeroStat value={disabledCatalogCount} dimSuffix="غير مدرج تلقائياً" />
        </BentoCard>
        <BentoCard title="مؤرشف">
          <HeroStat value={archivedCatalogCount} dimSuffix="سجل تاريخي محفوظ" />
        </BentoCard>
      </div>

      {/* Add Worker Form */}
      <form onSubmit={handleCreate}>
        <GroupedSection title="إضافة عامل جديد">
          <div className="p-3.5 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <div className="md:col-span-2">
                <Input
                  label="الاسم الثلاثي"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="الاسم الثلاثي للعامل"
                />
              </div>
              <Input
                label="المهنة"
                required
                value={trade}
                onChange={(e) => setTrade(e.target.value)}
                placeholder="حداد، نجار..."
              />
              <Combobox
                label="المجموعة الافتراضية"
                placeholder="اختياري"
                value={defaultGroupId}
                onChange={setDefaultGroupId}
                options={groupOptions}
              />
              <Button type="submit" variant="primary" className="w-full">
                <Plus className="w-4 h-4" />
                حفظ العامل
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-[length:var(--text-caption)] text-[color:var(--text-2)]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={markPresentToday}
                  onChange={(e) => setMarkPresentToday(e.target.checked)}
                />
                تسجيله حاضراً في يوم <bdi className="font-mono">{data.date}</bdi> فوراً (بدون اشتراط وقت دخول)
              </label>
              <div className="w-52">
                <Input
                  type="text"
                  dir="ltr"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="رقم الهاتف (اختياري)"
                />
              </div>
            </div>
          </div>
        </GroupedSection>
      </form>

      {/* Filter & DataTable */}
      <GroupedSection
        title={`دليل العمال (${filtered.length})`}
        action={
          data.workers.length >= 2 && (
            <Button size="sm" variant="secondary" onClick={() => setMergeOpen(true)}>
              <GitMerge className="w-3.5 h-3.5" />
              دمج عامل مكرر
            </Button>
          )
        }
      >
        <div className="p-3.5 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <SegmentedControl
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { id: 'all', label: 'الكل' },
                { id: 'active', label: 'نشط' },
                { id: 'disabled', label: 'معطل' },
                { id: 'archived', label: 'مؤرشف' },
                { id: 'suspended', label: 'موقوف' },
              ]}
            />
            <div className="w-full md:w-72">
              <Input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                leadingIcon={<Search className="w-4 h-4" />}
                placeholder="بحث بالاسم أو الرقم الوظيفي أو المهنة..."
              />
            </div>
          </div>

          <DataTable
            rows={filtered}
            rowKey={(w) => w.id}
            enableColumnToggle
            emptyTitle="لا يوجد عمال مطابقون"
            emptySubtitle="أضف العامل الأول من النموذج أعلاه أو استورد قائمة من الاستيراد أو التفقد."
            columns={[
              {
                key: 'employeeNo',
                header: 'الرقم',
                sortable: true,
                sortValue: (w) => w.employeeNo,
                render: (w) => <bdi className="font-mono text-[color:var(--text-3)]">{w.employeeNo}</bdi>,
              },
              {
                key: 'fullName',
                header: 'الاسم',
                sortable: true,
                sortValue: (w) => w.fullName,
                render: (w) => <span className="font-medium text-[color:var(--text)]">{w.fullName}</span>,
              },
              { key: 'trade', header: 'المهنة', render: (w) => w.trade },
              {
                key: 'group',
                header: 'المجموعة',
                render: (w) => data.groups.find((g) => g.id === w.defaultGroupId)?.name ?? '—',
              },
              {
                key: 'permits',
                header: 'التصاريح',
                render: (w) => (
                  <span className="text-[length:var(--text-caption)] text-[color:var(--text-2)]">
                    {w.documents.length > 0
                      ? w.documents.map((d) => `${d.label} (${d.expiryDate ?? '—'})`).join(' · ')
                      : 'لا يوجد'}
                  </span>
                ),
              },
              {
                key: 'firstSeen',
                header: 'أول ظهور / المصدر',
                sortable: true,
                sortValue: (w) => w.firstSeenDate ?? w.createdAt ?? '',
                render: (w) => (
                  <div className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                    <bdi className="font-mono">{w.firstSeenDate ?? w.createdAt?.slice(0, 10) ?? '—'}</bdi>
                    {' · '}
                    <span>{sourceLabelAr(w.creationSource)}</span>
                  </div>
                ),
              },
              {
                key: 'status',
                header: 'الحالة',
                render: (w) => (
                  <Chip
                    tone={
                      w.status === 'active'
                        ? 'success'
                        : w.status === 'disabled' || w.status === 'suspended'
                        ? 'warning'
                        : 'neutral'
                    }
                    dot
                  >
                    {w.status === 'active'
                      ? 'نشط'
                      : w.status === 'disabled'
                      ? 'معطل'
                      : w.status === 'archived'
                      ? 'مؤرشف'
                      : w.status === 'suspended'
                      ? 'موقوف'
                      : 'منتهي الخدمة'}
                  </Chip>
                ),
              },
              {
                key: 'actions',
                header: 'إجراءات',
                hideable: false,
                render: (w) => (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditWorker(w);
                        setEditName(w.fullName);
                        setEditTrade(w.trade);
                        setEditPhone(w.phone ?? '');
                        setEditAliases(w.aliases.join('، '));
                      }}
                    >
                      <Edit3 className="w-3 h-3" /> تعديل
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setPermitWorker(w)}>
                      + تصريح
                    </Button>
                    {onNavigate && (
                      <Button size="sm" variant="ghost" onClick={() => onNavigate('reports')}>
                        <FileText className="w-3 h-3" /> ملخص الساعات
                      </Button>
                    )}
                    {w.status === 'active' ? (
                      <Button size="sm" variant="ghost" onClick={() => setStatusTarget({ worker: w, nextState: 'disabled' })}>
                        تعطيل
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => setStatusTarget({ worker: w, nextState: 'active' })}>
                        تفعيل
                      </Button>
                    )}
                    {w.status !== 'archived' && (
                      <Button size="sm" variant="ghost" onClick={() => setStatusTarget({ worker: w, nextState: 'archived' })}>
                        أرشفة
                      </Button>
                    )}
                    <Button size="sm" variant="destructive" onClick={() => openHardDeleteCheck(w)}>
                      حذف
                    </Button>
                  </div>
                ),
              },
            ]}
            renderMobileCard={(w) => (
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[color:var(--text)]">{w.fullName}</p>
                    <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                      <bdi className="font-mono">{w.employeeNo}</bdi> · {w.trade} · أول ظهور:{' '}
                      <bdi className="font-mono">{w.firstSeenDate ?? w.createdAt?.slice(0, 10) ?? '—'}</bdi> ({sourceLabelAr(w.creationSource)})
                    </p>
                  </div>
                  <Chip tone={w.status === 'active' ? 'success' : 'warning'} dot>
                    {w.status === 'active' ? 'نشط' : w.status === 'archived' ? 'مؤرشف' : 'معطل'}
                  </Chip>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setEditWorker(w);
                      setEditName(w.fullName);
                      setEditTrade(w.trade);
                      setEditPhone(w.phone ?? '');
                      setEditAliases(w.aliases.join('، '));
                    }}
                  >
                    تعديل
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setPermitWorker(w)}>
                    + تصريح
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => openHardDeleteCheck(w)}>
                    حذف
                  </Button>
                </div>
              </div>
            )}
          />
        </div>
      </GroupedSection>

      {/* Add Permit SheetOrDialog */}
      <SheetOrDialog
        open={Boolean(permitWorker)}
        onOpenChange={(open) => !open && setPermitWorker(null)}
        title={`إضافة وثيقة / تصريح — ${permitWorker?.fullName ?? ''}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPermitWorker(null)}>
              إلغاء
            </Button>
            <Button type="submit" form="permit-form" variant="primary">
              حفظ الوثيقة
            </Button>
          </>
        }
      >
        <form id="permit-form" onSubmit={handleAddPermit} className="space-y-3">
          <Input label="نوع الوثيقة" required value={docLabel} onChange={(e) => setDocLabel(e.target.value)} />
          <Input label="رقم التصريح أو البطاقة" required value={docNumber} onChange={(e) => setDocNumber(e.target.value)} />
          <Input label="تاريخ الانتهاء" type="date" dir="ltr" value={docExpiry} onChange={(e) => setDocExpiry(e.target.value)} />
        </form>
      </SheetOrDialog>

      <ConfirmModal
        open={Boolean(statusTarget)}
        title={`تغيير حالة ${statusTarget?.worker.fullName ?? ''}`}
        description="تغيير حالة العامل (تعطيل/أرشفة/تفعيل) يحفظ جميع السجلات التاريخية دون أي حذف."
        confirmLabel="تأكيد التغيير"
        onConfirm={handleLifecycleChange}
        onCancel={() => setStatusTarget(null)}
      />

      {/* Edit Worker SheetOrDialog */}
      <SheetOrDialog
        open={Boolean(editWorker)}
        onOpenChange={(open) => !open && setEditWorker(null)}
        title="تعديل بيانات العامل"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditWorker(null)}>
              إلغاء
            </Button>
            <Button type="submit" form="edit-worker-form" variant="primary">
              حفظ التعديل
            </Button>
          </>
        }
      >
        <form id="edit-worker-form" onSubmit={handleSaveEdit} className="space-y-3">
          <Input label="الاسم الكامل" required value={editName} onChange={(e) => setEditName(e.target.value)} />
          <Input label="المهنة" required value={editTrade} onChange={(e) => setEditTrade(e.target.value)} />
          <Input label="رقم الهاتف" dir="ltr" value={editPhone} onChange={(e) => setEditPhone(e.target.value)} />
          <Input label="ألقاب أو صيغ بديلة (مفصولة بفاصلة)" value={editAliases} onChange={(e) => setEditAliases(e.target.value)} />
        </form>
      </SheetOrDialog>

      {/* Merge Workers SheetOrDialog */}
      <SheetOrDialog
        open={mergeOpen}
        onOpenChange={setMergeOpen}
        title="دمج عامل مكرر"
        description="تُنقل كافة السجلات والألقاب من العامل المصدر إلى العامل الهدف، ويُؤرشف المصدر مع سجل دمج قابل للتدقيق."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setMergeOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" form="merge-workers-form" variant="primary" disabled={!mergeSourceId || !mergeTargetId}>
              تنفيذ الدمج
            </Button>
          </>
        }
      >
        <form id="merge-workers-form" onSubmit={handleMergeWorkers} className="space-y-3">
          <Combobox
            label="العامل المصدر (سيُؤرشف)"
            required
            value={mergeSourceId}
            onChange={setMergeSourceId}
            options={workerOptions}
          />
          <Combobox
            label="العامل الهدف (سيبقى)"
            required
            value={mergeTargetId}
            onChange={setMergeTargetId}
            options={workerOptions}
          />
          <Input label="سبب الدمج" required value={mergeReason} onChange={(e) => setMergeReason(e.target.value)} />
        </form>
      </SheetOrDialog>

      {/* Hard Delete SheetOrDialog */}
      <SheetOrDialog
        open={Boolean(deleteCheck)}
        onOpenChange={(open) => !open && setDeleteCheck(null)}
        title={`فحص الحذف النهائي — ${deleteCheck?.worker.fullName ?? ''}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteCheck(null)}>
              إغلاق
            </Button>
            {deleteCheck?.canHardDelete && (
              <Button variant="destructive" onClick={handleConfirmHardDelete}>
                تأكيد الحذف النهائي
              </Button>
            )}
          </>
        }
      >
        {deleteCheck && (
          deleteCheck.canHardDelete ? (
            <p className="text-[length:var(--text-footnote)] text-[color:var(--text-2)]">
              لا توجد أي سجلات مرتبطة بهذا العامل. يمكنك حذفه نهائياً.
            </p>
          ) : (
            <div
              style={{ backgroundColor: 'var(--danger-soft)', borderColor: 'var(--line)' }}
              className="squircle-md border p-3 text-[color:var(--danger)] space-y-1 text-[length:var(--text-footnote)]"
            >
              <p className="font-semibold">لا يمكن الحذف النهائي لوجود المراجع التالية:</p>
              <p>{deleteCheck.references.join(' · ')}</p>
              <p className="text-[length:var(--text-caption)]">
                استخدم «تعطيل» أو «أرشفة» أو «دمج» للحفاظ على سلامة السجلات.
              </p>
            </div>
          )
        )}
      </SheetOrDialog>
    </div>
  );
};

export const DistributionView: React.FC<{
  data: BootstrapData;
  onRefresh: () => void;
  onError: (err: unknown) => void;
  onToast: (msg: string) => void;
  onOpenSmartPaste?: (groupId?: string) => void;
  onNavigate?: (tab: string) => void;
}> = ({ data, onRefresh, onError, onToast, onOpenSmartPaste, onNavigate }) => {
  const [groupName, setGroupName] = useState('');
  const [groupKind, setGroupKind] = useState<WorkGroup['kind']>('foreman');
  const [engineerName, setEngineerName] = useState('');
  const [workAreaId, setWorkAreaId] = useState('');

  // Edit group master engineer & name modal
  const [editGroupTarget, setEditGroupTarget] = useState<WorkGroup | null>(null);
  const [editGrpName, setEditGrpName] = useState('');
  const [editGrpEngineer, setEditGrpEngineer] = useState('');

  // Per-day engineer override modal
  const [overrideEngTarget, setOverrideEngTarget] = useState<(WorkGroup & { effectiveEngineerName?: string; engineerOverrideReason?: string }) | null>(null);
  const [overrideEngName, setOverrideEngName] = useState('');
  const [overrideEngReason, setOverrideEngReason] = useState('');

  // Disable wizard state
  const [disablePreview, setDisablePreview] = useState<{
    group: WorkGroup;
    standingCount: number;
    openDayRecordsCount: number;
    closedDayRecordsCount: number;
    subGroups: { id: string; name: string }[];
  } | null>(null);
  const [standingAction, setStandingAction] = useState<'reassign' | 'end'>('reassign');
  const [reassignGroupId, setReassignGroupId] = useState('');
  const [openDaysAction, setOpenDaysAction] = useState<'move' | 'unassign'>('unassign');
  const [openDaysTargetGroupId, setOpenDaysTargetGroupId] = useState('');
  const [subGroupAction, setSubGroupAction] = useState<'disable_all' | 'promote' | 'move'>('promote');
  const [disableReason, setDisableReason] = useState('');

  // Merge groups state
  const [mergeGrpOpen, setMergeGrpOpen] = useState(false);
  const [mergeSrcGrp, setMergeSrcGrp] = useState('');
  const [mergeTgtGrp, setMergeTgtGrp] = useState('');
  const [mergeGrpReason, setMergeGrpReason] = useState('توحيد مجموعتين');

  // Aborted work form & deleted list toggle
  const [abortedArea, setAbortedArea] = useState('');
  const [abortedDesc, setAbortedDesc] = useState('');
  const [abortedReason, setAbortedReason] = useState('');
  const [abortedHours, setAbortedHours] = useState('2');
  const [abortedWorkers, setAbortedWorkers] = useState('4');
  const [showDeletedAborted, setShowDeletedAborted] = useState(false);

  const presentRecords = data.attendance.filter((a) => a.status === 'present');
  const waitingRecords = presentRecords.filter((a) => !a.groupId);

  const activeGroupOptions = useMemo(
    () =>
      data.groups
        .filter((g) => g.active !== false)
        .map((g) => ({ value: g.id, label: g.name, subtitle: g.kind })),
    [data.groups]
  );

  const allGroupOptions = useMemo(
    () => data.groups.map((g) => ({ value: g.id, label: g.name, subtitle: g.kind })),
    [data.groups]
  );

  const openDisableWizard = async (groupId: string) => {
    try {
      const prev = await apiRequest<NonNullable<typeof disablePreview>>(`/api/groups/${groupId}/disable-preview`);
      setDisablePreview(prev);
      setDisableReason('');
    } catch (err) {
      onError(err);
    }
  };

  const handleConfirmDisableWizard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disablePreview) return;
    try {
      await apiRequest(`/api/groups/${disablePreview.group.id}/disable`, {
        method: 'POST',
        body: {
          standingAction,
          reassignGroupId: standingAction === 'reassign' ? reassignGroupId || undefined : undefined,
          openDaysAction,
          openDaysTargetGroupId: openDaysAction === 'move' ? openDaysTargetGroupId || undefined : undefined,
          subGroupAction,
          reason: disableReason,
        },
      });
      setDisablePreview(null);
      onToast('تم تعطيل المجموعة ومعالجة التكليفات والأيام المفتوحة مع حفظ الأيام المغلقة');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleMergeGroups = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/groups/merge', {
        method: 'POST',
        body: { sourceGroupId: mergeSrcGrp, targetGroupId: mergeTgtGrp, reason: mergeGrpReason },
      });
      setMergeGrpOpen(false);
      onToast('تم دمج المجموعتين بنجاح');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/groups', {
        method: 'POST',
        body: {
          name: groupName,
          kind: groupKind,
          engineerName: engineerName.trim() || undefined,
          workAreaId: workAreaId || undefined,
        },
      });
      setGroupName('');
      setEngineerName('');
      onToast('تم إنشاء المجموعة / المشرف بنجاح');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleSaveEditGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editGroupTarget) return;
    try {
      await apiRequest(`/api/groups/${editGroupTarget.id}`, {
        method: 'PATCH',
        body: { name: editGrpName, engineerName: editGrpEngineer },
      });
      setEditGroupTarget(null);
      onToast('تم تحديث بيانات المجموعة الدائمة');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleSaveDayEngineerOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideEngTarget) return;
    try {
      await apiRequest(`/api/days/${data.date}/group-engineer-override`, {
        method: 'POST',
        body: {
          groupId: overrideEngTarget.id,
          engineerName: overrideEngName.trim() ? overrideEngName.trim() : null,
          reason: overrideEngReason.trim() || undefined,
        },
      });
      setOverrideEngTarget(null);
      onToast(`تم تحديث المهندس المشرف ليوم ${data.date} فقط`);
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleSoftDeleteAborted = async (id: string) => {
    try {
      await apiRequest(`/api/aborted-works/${id}/soft-delete`, { method: 'POST', body: { reason: 'حذف من اليوم' } });
      onToast('تم نقل سجل العمل المتوقف إلى سجل المحذوفات القابل للاستعادة');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleRestoreAborted = async (id: string) => {
    try {
      await apiRequest(`/api/aborted-works/${id}/restore`, { method: 'POST' });
      onToast('تمت استعادة سجل العمل المتوقف');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleAssignWorker = async (workerId: string, groupId: string) => {
    try {
      await apiRequest('/api/attendance/upsert', {
        method: 'POST',
        body: {
          date: data.date,
          workerId,
          status: 'present',
          groupId: groupId || null,
        },
      });
      onToast('تم تحديث توزيع العامل');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  const handleAddAborted = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/aborted-works', {
        method: 'POST',
        body: {
          date: data.date,
          area: abortedArea,
          description: abortedDesc,
          reason: abortedReason,
          lostHours: Number(abortedHours),
          workersCount: Number(abortedWorkers),
        },
      });
      setAbortedArea('');
      setAbortedDesc('');
      setAbortedReason('');
      onToast('تم تسجيل العمل المتوقف في سجل اليوم');
      onRefresh();
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-5">
      {/* Smart Paste Distribution Action Bar */}
      <GroupedSection
        title="التوزيع اليومي على المشرفين والمجموعات"
        subtitle="وزّع العمال يدوياً أو الصق رسالة المشرف مباشرة باللصق الذكي مع حفظ الأيام المغلقة."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {data.groups.length >= 2 && (
              <Button size="sm" variant="secondary" onClick={() => setMergeGrpOpen(true)}>
                <GitMerge className="w-3.5 h-3.5" /> دمج مجموعتين
              </Button>
            )}
            {onOpenSmartPaste && (
              <Button size="sm" variant="primary" onClick={() => onOpenSmartPaste()}>
                <ClipboardPaste className="w-3.5 h-3.5" />
                لصق ذكي لتوزيع مشرف
              </Button>
            )}
          </div>
        }
      >
        <form onSubmit={handleCreateGroup} className="p-3.5 grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
          <Input
            label="إضافة مشرف / مجموعة عمل"
            required
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            placeholder="مثال: مجموعة أبو خليل"
          />
          <Select
            label="النوع"
            value={groupKind}
            onChange={(v) => setGroupKind(v as WorkGroup['kind'])}
            options={[
              { value: 'foreman', label: 'رئيس ورشة / مراقب' },
              { value: 'engineer', label: 'مهندس موقع' },
              { value: 'workshop', label: 'ورشة (قص / لحام)' },
              { value: 'safety', label: 'سلامة مهنية' },
              { value: 'mobile', label: 'فرقة متحركة' },
              { value: 'service', label: 'خدمات' },
            ]}
          />
          <Input
            label="المهندس المسؤول (دائم)"
            value={engineerName}
            onChange={(e) => setEngineerName(e.target.value)}
            placeholder="اختياري — مثال: م. طارق"
          />
          <Select
            label="منطقة العمل T2"
            placeholder="اختياري"
            allowClear
            value={workAreaId}
            onChange={setWorkAreaId}
            options={data.workAreas.map((a) => ({ value: a.id, label: `${a.name} (${a.code})` }))}
          />
          <Button type="submit" variant="secondary" className="w-full">
            <Users className="w-4 h-4" />
            إضافة المجموعة
          </Button>
        </form>
      </GroupedSection>

      {/* Waiting for Distribution */}
      {waitingRecords.length > 0 && (
        <GroupedSection title={`عمال بانتظار التوزيع (${waitingRecords.length})`}>
          <div className="p-3.5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {waitingRecords.map((rec) => {
              const w = data.workers.find((x) => x.id === rec.workerId);
              if (!w) return null;
              const standing = (data.standingAssignments ?? []).find(
                (sa: any) =>
                  sa.active &&
                  sa.workerId === w.id &&
                  (!sa.effectiveFrom || sa.effectiveFrom <= data.date) &&
                  (!sa.effectiveTo || sa.effectiveTo >= data.date)
              );
              const suggestedGrp = standing ? data.groups.find((g) => g.id === standing.groupId) : undefined;
              return (
                <div
                  key={rec.id}
                  style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
                  className="squircle-md border p-3 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span style={{ backgroundColor: 'var(--warning)' }} className="w-2 h-2 rounded-full shrink-0" />
                      <p className="text-[length:var(--text-body)] font-medium text-[color:var(--text)] truncate">
                        {w.fullName}
                      </p>
                    </div>
                    <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">{w.trade}</p>
                    {suggestedGrp && (
                      <p className="text-[length:var(--text-caption)] text-[color:var(--accent)] mt-0.5">
                        اقتراح ثابت: {suggestedGrp.name}
                      </p>
                    )}
                  </div>
                  <div className="w-40 shrink-0">
                    <Combobox
                      placeholder="اختر مجموعة..."
                      value=""
                      onChange={(gid) => gid && handleAssignWorker(w.id, gid)}
                      options={activeGroupOptions}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </GroupedSection>
      )}

      {/* Groups Board */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {data.groups.map((grp) => {
          const members = presentRecords.filter((r) => r.groupId === grp.id);
          const isInactive = grp.active === false || grp.lifecycleState === 'disabled' || grp.lifecycleState === 'archived';
          return (
            <GroupedSection
              key={grp.id}
              title={grp.name}
              subtitle={`${grp.kind} · ${members.length} عمال${
                grp.effectiveEngineerName ? ` · المهندس: ${grp.effectiveEngineerName}` : ''
              }`}
              action={
                <div className="flex flex-wrap items-center gap-1.5">
                  {grp.engineerOverrideReason && (
                    <Chip tone="info">تجاوز ليوم {data.date}</Chip>
                  )}
                  {isInactive && <Chip tone="neutral">معطلة/مؤرشفة</Chip>}
                  {!isInactive && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setOverrideEngTarget(grp);
                        setOverrideEngName(grp.effectiveEngineerName ?? '');
                        setOverrideEngReason(grp.engineerOverrideReason ?? '');
                      }}
                    >
                      تغيير المهندس لهذا اليوم
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEditGroupTarget(grp);
                      setEditGrpName(grp.name);
                      setEditGrpEngineer(grp.engineerName ?? '');
                    }}
                  >
                    <Edit3 className="w-3 h-3" /> تعديل
                  </Button>
                  {onOpenSmartPaste && !isInactive && (
                    <Button size="sm" variant="ghost" onClick={() => onOpenSmartPaste(grp.id)}>
                      لصق قائمة
                    </Button>
                  )}
                  {onNavigate && (
                    <Button size="sm" variant="ghost" onClick={() => onNavigate('reports')}>
                      ملخص الساعات
                    </Button>
                  )}
                  {!isInactive ? (
                    <Button size="sm" variant="destructive" onClick={() => openDisableWizard(grp.id)}>
                      <PowerOff className="w-3 h-3" /> تعطيل
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        await apiRequest('/api/lifecycle/state', {
                          method: 'POST',
                          body: { entityType: 'group', entityId: grp.id, targetState: 'active', reason: 'إعادة تفعيل' },
                        });
                        onToast('تمت إعادة تفعيل المجموعة');
                        onRefresh();
                      }}
                    >
                      تفعيل
                    </Button>
                  )}
                </div>
              }
            >
              {members.length === 0 ? (
                <div className="p-4 text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                  لا يوجد عمال موزعون على هذه المجموعة اليوم
                </div>
              ) : (
                members.map((rec) => {
                  const w = data.workers.find((x) => x.id === rec.workerId);
                  if (!w) return null;
                  return (
                    <GroupedRow
                      key={rec.id}
                      title={w.fullName}
                      value={
                        <div className="w-44">
                          <Select
                            value={rec.groupId ?? ''}
                            onChange={(gid) => handleAssignWorker(w.id, gid)}
                            options={[
                              { value: '', label: 'إعادة للانتظار' },
                              ...activeGroupOptions,
                            ]}
                          />
                        </div>
                      }
                    />
                  );
                })
              )}
            </GroupedSection>
          );
        })}
      </div>

      {/* Aborted Work Logger */}
      <GroupedSection title={`الأعمال المتوقفة / المعطلة (${data.abortedWorks.length})`}>
        <form onSubmit={handleAddAborted} className="p-3.5 grid grid-cols-1 md:grid-cols-6 gap-2.5 items-end">
          <Input
            required
            value={abortedArea}
            onChange={(e) => setAbortedArea(e.target.value)}
            placeholder="المنطقة (مثال: بوابة 4)"
          />
          <div className="md:col-span-2">
            <Input
              required
              value={abortedDesc}
              onChange={(e) => setAbortedDesc(e.target.value)}
              placeholder="وصف العمل المتوقف"
            />
          </div>
          <Input
            required
            value={abortedReason}
            onChange={(e) => setAbortedReason(e.target.value)}
            placeholder="السبب (تأخر تصريح...)"
          />
          <Input
            type="number"
            min="0"
            step="0.5"
            dir="ltr"
            value={abortedHours}
            onChange={(e) => setAbortedHours(e.target.value)}
            placeholder="ساعات الضياع"
          />
          <Button type="submit" variant="secondary" className="w-full">
            تسجيل توقف
          </Button>
        </form>
        {data.abortedWorks.map((aw) => (
          <GroupedRow
            key={aw.id}
            title={`${aw.area} — ${aw.description}`}
            subtitle={aw.reason}
            value={
              <div className="flex items-center gap-2">
                <span>{aw.lostHours} س · {aw.workersCount} عمال</span>
                {data.dayLifecycle.state !== 'closed' && (
                  <Button size="sm" variant="destructive" onClick={() => handleSoftDeleteAborted(aw.id)}>
                    حذف من اليوم
                  </Button>
                )}
              </div>
            }
          />
        ))}
        {(data.softDeletedAbortedWorks?.length ?? 0) > 0 && (
          <div className="p-3 border-t border-[color:var(--line)] space-y-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setShowDeletedAborted((v) => !v)}
            >
              أعمال متوقفة محذوفة لهذا اليوم ({data.softDeletedAbortedWorks?.length ?? 0})
            </Button>
            {showDeletedAborted && (
              <div className="divide-y divide-[color:var(--line)]">
                {(data.softDeletedAbortedWorks ?? []).map((aw) => (
                  <GroupedRow
                    key={aw.id}
                    title={`${aw.area} — ${aw.description}`}
                    subtitle={`حُذف بواسطة ${aw.deletedBy ?? 'مستخدم'} · ${aw.deleteReason ?? ''}`}
                    value={
                      <Button size="sm" variant="secondary" onClick={() => handleRestoreAborted(aw.id)}>
                        <RotateCcw className="w-3.5 h-3.5" /> استعادة
                      </Button>
                    }
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </GroupedSection>

      {/* Edit Group Persistent Modal */}
      <SheetOrDialog
        open={Boolean(editGroupTarget)}
        onOpenChange={(o) => !o && setEditGroupTarget(null)}
        title={`تعديل المجموعة الدائمة — ${editGroupTarget?.name ?? ''}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditGroupTarget(null)}>إلغاء</Button>
            <Button type="submit" form="edit-grp-form" variant="primary">حفظ التعديل الدائم</Button>
          </>
        }
      >
        <form id="edit-grp-form" onSubmit={handleSaveEditGroup} className="space-y-3">
          <Input label="اسم المجموعة" required value={editGrpName} onChange={(e) => setEditGrpName(e.target.value)} />
          <Input
            label="المهندس المسؤول الدائم"
            value={editGrpEngineer}
            onChange={(e) => setEditGrpEngineer(e.target.value)}
            placeholder="اتركه فارغاً لإزالة المهندس الافتراضي"
          />
        </form>
      </SheetOrDialog>

      {/* Per-Day Group Engineer Override Modal */}
      <SheetOrDialog
        open={Boolean(overrideEngTarget)}
        onOpenChange={(o) => !o && setOverrideEngTarget(null)}
        title={`تغيير المهندس ليوم ${data.date} فقط`}
        description={`المجموعة: ${overrideEngTarget?.name ?? ''} (لا يؤثر على الأيام الأخرى أو الإعداد الدائم)`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOverrideEngTarget(null)}>إلغاء</Button>
            <Button type="submit" form="override-eng-form" variant="primary">حفظ ليوم {data.date}</Button>
          </>
        }
      >
        <form id="override-eng-form" onSubmit={handleSaveDayEngineerOverride} className="space-y-3">
          <Input
            label="اسم المهندس لهذا اليوم (اتركه فارغاً للعودة للافتراضي)"
            value={overrideEngName}
            onChange={(e) => setOverrideEngName(e.target.value)}
            placeholder="مثال: م. خالد"
          />
          <Input
            label="سبب التبديل"
            value={overrideEngReason}
            onChange={(e) => setOverrideEngReason(e.target.value)}
            placeholder="مثال: مناوبة مسائية أو إجازة المهندس الأساسي"
          />
        </form>
      </SheetOrDialog>

      {/* Group Disable Impact Wizard */}
      <SheetOrDialog
        open={Boolean(disablePreview)}
        onOpenChange={(open) => !open && setDisablePreview(null)}
        title={`معالج تعطيل المجموعة — ${disablePreview?.group.name ?? ''}`}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDisablePreview(null)}>
              إلغاء
            </Button>
            <Button type="submit" form="disable-grp-form" variant="destructive">
              تأكيد التعطيل
            </Button>
          </>
        }
      >
        {disablePreview && (
          <form id="disable-grp-form" onSubmit={handleConfirmDisableWizard} className="space-y-3.5 text-[length:var(--text-footnote)]">
            <div
              style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
              className="squircle-md border p-3 space-y-1 tabular-nums"
            >
              <p>• التكليفات الثابتة المرتبطة: <strong className="font-mono">{disablePreview.standingCount}</strong></p>
              <p>• سجلات الحضور في أيام مفتوحة: <strong className="font-mono">{disablePreview.openDayRecordsCount}</strong></p>
              <p>• سجلات في أيام مغلقة (تُحفظ كما هي دون مساس): <strong className="font-mono">{disablePreview.closedDayRecordsCount}</strong></p>
              <p>• مجموعات فرعية: <strong className="font-mono">{disablePreview.subGroups.length}</strong></p>
            </div>

            <Select
              label="1. معالجة التكليفات الثابتة للعمال"
              value={standingAction}
              onChange={(v) => setStandingAction(v as 'reassign' | 'end')}
              options={[
                { value: 'reassign', label: 'إعادة إسناد إلى مشرف/مجموعة بديلة' },
                { value: 'end', label: 'إنهاء الارتباط الافتراضي' },
              ]}
            />
            {standingAction === 'reassign' && (
              <Combobox
                placeholder="اختر المجموعة البديلة..."
                value={reassignGroupId}
                onChange={setReassignGroupId}
                options={activeGroupOptions.filter((g) => g.value !== disablePreview.group.id)}
              />
            )}

            <Select
              label="2. معالجة عمال الأيام المفتوحة فقط"
              value={openDaysAction}
              onChange={(v) => setOpenDaysAction(v as 'move' | 'unassign')}
              options={[
                { value: 'unassign', label: 'إرجاع لقائمة «بانتظار التوزيع»' },
                { value: 'move', label: 'نقلهم إلى مجموعة أخرى' },
              ]}
            />
            {openDaysAction === 'move' && (
              <Combobox
                placeholder="اختر المجموعة المستهدفة..."
                value={openDaysTargetGroupId}
                onChange={setOpenDaysTargetGroupId}
                options={activeGroupOptions.filter((g) => g.value !== disablePreview.group.id)}
              />
            )}

            {disablePreview.subGroups.length > 0 && (
              <Select
                label="3. المجموعات الفرعية التابعة"
                value={subGroupAction}
                onChange={(v) => setSubGroupAction(v as 'disable_all' | 'promote' | 'move')}
                options={[
                  { value: 'promote', label: 'ترقية المجموعات الفرعية لتصبح مستقلة' },
                  { value: 'disable_all', label: 'تعطيل جميع المجموعات الفرعية معها' },
                ]}
              />
            )}

            <Input
              label="سبب التعطيل"
              required
              minLength={2}
              value={disableReason}
              onChange={(e) => setDisableReason(e.target.value)}
              placeholder="مثال: انتهاء عقد المشرف أو دمج الورشة"
            />
          </form>
        )}
      </SheetOrDialog>

      {/* Merge Groups Modal */}
      <SheetOrDialog
        open={mergeGrpOpen}
        onOpenChange={setMergeGrpOpen}
        title="دمج مجموعتين"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setMergeGrpOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" form="merge-grp-form" variant="primary" disabled={!mergeSrcGrp || !mergeTgtGrp}>
              دمج الآن
            </Button>
          </>
        }
      >
        <form id="merge-grp-form" onSubmit={handleMergeGroups} className="space-y-3">
          <Combobox
            label="المجموعة المصدر (تُؤرشف)"
            required
            value={mergeSrcGrp}
            onChange={setMergeSrcGrp}
            options={allGroupOptions}
          />
          <Combobox
            label="المجموعة الهدف (تبقى)"
            required
            value={mergeTgtGrp}
            onChange={setMergeTgtGrp}
            options={allGroupOptions}
          />
          <Input
            label="سبب الدمج"
            required
            value={mergeGrpReason}
            onChange={(e) => setMergeGrpReason(e.target.value)}
          />
        </form>
      </SheetOrDialog>
    </div>
  );
};
