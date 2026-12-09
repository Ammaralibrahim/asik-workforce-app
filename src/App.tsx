import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  CloudOff,
  Copy,
  FileSpreadsheet,
  FileUp,
  HelpCircle,
  Home,
  LayoutGrid,
  LogOut,
  Moon,
  Palette,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, ClientApiError, setAuthToken } from './client/api.ts';
import {
  flushOfflineQueue,
  listQueuedWrites,
  OfflineConflict,
  removeQueuedWrite,
} from './client/offline-queue.ts';
import {
  applyUiPrefs,
  loadUiPrefs,
  saveUiPrefs,
  UiPreferences,
} from './client/ui-prefs.ts';
import { CommandPalette } from './components/CommandPalette.tsx';
import { DateNavigator } from './components/DateNavigator.tsx';
import { FirstRunExtractedFleetModal } from './components/EquipmentModals.tsx';
import { SmartPasteWizardModal } from './components/SmartPasteWizardModal.tsx';
import {
  BentoCard,
  Button,
  Chip,
  GroupedRow,
  GroupedSection,
  IconButton,
  SegmentedControl,
  SheetOrDialog,
  SkeletonBlock,
  TopToast,
} from './components/ui/index.ts';
import { addDays, isDateKey, todayDamascus } from './core/time.ts';
import { AuditAndErrorsView, DataHealthView, ImporterView, SettingsView } from './views/AdminManagementViews.tsx';
import { AuthScreen, AuthSession } from './views/AuthScreen.tsx';
import { EquipmentView, ReportsView } from './views/EquipmentAndReportsViews.tsx';
import { FleetManagerView } from './views/FleetManagerView.tsx';
import {
  AttendanceView,
  ReconcileView,
  SmartPasteRollCallView,
} from './views/SmartPasteAndAttendanceViews.tsx';
import {
  BootstrapData,
  DistributionView,
  TodayCommandView,
  WorkersView,
} from './views/TodayAndWorkersViews.tsx';
import { UiKitDevView } from './views/UiKitDevView.tsx';

type NavId =
  | 'today'
  | 'rollcall'
  | 'distribution'
  | 'reconcile'
  | 'attendance'
  | 'equipment'
  | 'fleet'
  | 'workers'
  | 'reports'
  | 'imports'
  | 'audit'
  | 'data-health'
  | 'settings'
  | 'more'
  | 'not_found';

const LEGACY_FINANCE_PATH_RE = /^\/?(payroll|statements|rates|payments|accounts|finance|cost-codes|advances)(\/|$)/i;

const DAILY_SUBTABS: {
  id: 'today' | 'rollcall' | 'distribution' | 'reconcile' | 'attendance' | 'equipment';
  label: string;
}[] = [
  { id: 'today', label: 'اليوم' },
  { id: 'rollcall', label: 'التفقد' },
  { id: 'distribution', label: 'التوزيع' },
  { id: 'reconcile', label: 'المطابقة' },
  { id: 'attendance', label: 'الحضور' },
  { id: 'equipment', label: 'الآليات' },
];

const ADMIN_SUBTABS: {
  id: 'settings' | 'imports' | 'audit' | 'data-health';
  label: string;
  requiresSettings?: boolean;
  requiresImport?: boolean;
  requiresAudit?: boolean;
}[] = [
  { id: 'settings', label: 'الإعدادات', requiresSettings: true },
  { id: 'imports', label: 'الاستيراد', requiresImport: true },
  { id: 'audit', label: 'سجل التدقيق', requiresAudit: true },
  { id: 'data-health', label: 'سلامة البيانات', requiresAudit: true },
];

const NAV_LABELS: Record<NavId, string> = {
  today: 'اليوم',
  rollcall: 'التفقد الصباحي',
  distribution: 'توزيع المجموعات',
  reconcile: 'المطابقة اليومية',
  attendance: 'سجل الحضور',
  workers: 'دليل العمال',
  equipment: 'الآليات والمقاولون',
  fleet: 'إدارة الأسطول',
  reports: 'التقارير وملخص الساعات',
  imports: 'استيراد البيانات',
  audit: 'سجل التدقيق',
  'data-health': 'سلامة البيانات',
  settings: 'الإعدادات',
  more: 'المزيد والأدلة',
  not_found: 'صفحة غير متوفرة',
};

const HELP_TIPS: Record<string, string[]> = {
  today: [
    'راقب ملخص الحضور والآليات والرسوم البيانية وتنبيهات الغياب والبطاقات المنتهية من شاشة واحدة.',
    'استخدم زر «إغلاق اليوم» لاعتماد السجل التشغيلي وحفظ بصمة اليوم في سجل التدقيق.',
    'يمكن إعادة فتح أي يوم مغلق مع توثيق السبب في سجل التدقيق المتسلسل.',
  ],
  rollcall: [
    'الصق رسالة التفقد الصباحي أو استخدم معالج اللصق متعدد التبويبات.',
    'يمكن فتح المعالج الذكي لاختيار المشرف وحفظ المسودة تلقائياً أثناء العمل.',
    'عند وجود أسماء غير مطابقة، اختر العامل المقترح أو أنشئ عاملاً جديداً مباشرة.',
  ],
  distribution: [
    'وزّع العمال الحاضرين على المجموعات ومناطق العمل أو عيّن لكل عامل مجموعة دائمة.',
    'استخدم «إلغاء التفعيل» لتوزيع عمال مجموعة معطّلة دون المساس بالأيام المغلقة.',
    'يمكن دمج مجموعتين مكررتين مع نقل كامل السجلات وتوثيق العملية.',
  ],
  reconcile: [
    'قارن بين قائمة التفقد الصباحي وتوزيع المجموعات وساعات الدخول والخروج.',
    'أي عامل حاضر بدون مجموعة أو بوقت ناقص يظهر هنا للمعالجة السريعة.',
  ],
  attendance: [
    'اضغط على خانة الدخول أو الخروج لفتح نافذة اختيار الوقت بنقرتين.',
    'استخدم «تفصيل / نطاقات» لإدخال استراحات متعددة أو ساعات مباشرة أو تجاوز موثق السبب.',
    'في حال انقطاع الإنترنت تُحفظ التعديلات في طابور محلي وتُزامن تلقائياً عند العودة.',
  ],
  equipment: [
    'تظهر آليات الأسطول اليومي الثابت تلقائياً كل يوم مفتوح حسب الترتيب المعتمد في الاستمارة.',
    'انقر على خانات الدخول والاستراحة والخروج للكتابة المباشرة أو اختيار الوقت بنقرتين مع الحفظ التلقائي.',
    'استخدم «إدارة الأسطول» لتعديل الترتيب أو إضافة آليات دائمة/مؤقتة أو التعطيل اعتباراً من تاريخ محدد.',
  ],
  fleet: [
    'رتّب ظهور الآليات في الاستمارة بالسحب أو بأزرار الأسهم.',
    'عطّل أي آلية اعتباراً من تاريخ محدد مع بقاء تقارير الأيام السابقة سليمة دون تغيير.',
  ],
  reports: [
    'استعرض وصدّر تقرير عمل الآليات اليومي (Excel و PDF) المحقق آلياً ومطابقاً للاستمارة الورقية.',
    'استعرض وصدّر «ملخص الحضور والساعات» و«تقرير فترة الآليات» مع إمكانية مقارنة النسخ المؤرشفة.',
  ],
};

function readInitialDateFromUrl(): string {
  if (typeof window === 'undefined') return todayDamascus();
  const params = new URLSearchParams(window.location.search);
  const d = params.get('d');
  if (d && isDateKey(d)) return d;
  return todayDamascus();
}

function isUiKitRoute(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.pathname === '/dev/ui-kit';
}

function isLegacyFinanceLocation(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname;
  const hash = window.location.hash.replace(/^#/, '');
  return LEGACY_FINANCE_PATH_RE.test(path) || LEGACY_FINANCE_PATH_RE.test(hash);
}

function readInitialTabFromUrl(): NavId {
  return isLegacyFinanceLocation() ? 'not_found' : 'today';
}

function userInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'م';
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`;
}

export default function App() {
  const [authStatus, setAuthStatus] = useState<{
    loaded: boolean;
    needsSetup: boolean;
    companyName: string;
    projectName: string;
  }>({
    loaded: false,
    needsSetup: false,
    companyName: 'ASIK ENGINEERING CONSTRUCTION',
    projectName: 'مطار دمشق الدولي — الصالة الثانية (T2)',
  });
  const [session, setSession] = useState<AuthSession | null>(null);
  const [activeTab, setActiveTab] = useState<NavId>(readInitialTabFromUrl);
  const [lastDailyTab, setLastDailyTab] = useState<NavId>('today');
  const [lastWorkforceTab, setLastWorkforceTab] = useState<NavId>('rollcall');
  const [lastAdminTab, setLastAdminTab] = useState<NavId>('settings');
  const [selectedDate, setSelectedDate] = useState<string>(readInitialDateFromUrl);
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [loading, setLoading] = useState(false);

  const [uiPrefs, setUiPrefs] = useState<UiPreferences>(loadUiPrefs);
  const [resolvedDark, setResolvedDark] = useState<boolean>(() => applyUiPrefs(loadUiPrefs()));
  const [showUiKit, setShowUiKit] = useState<boolean>(isUiKitRoute);

  const [helpOpen, setHelpOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [hasUnsavedDraft, setHasUnsavedDraft] = useState(false);

  const [wizardState, setWizardState] = useState<{
    open: boolean;
    mode: 'rollcall' | 'distribution';
    initialGroupId?: string;
  }>({ open: false, mode: 'rollcall' });
  const [fleetReviewOpen, setFleetReviewOpen] = useState(false);
  const [fleetReviewDismissed, setFleetReviewDismissed] = useState(false);

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [queuedCount, setQueuedCount] = useState(0);
  const [syncConflicts, setSyncConflicts] = useState<OfflineConflict[]>([]);
  const [syncing, setSyncing] = useState(false);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    cause: string;
    code?: string;
    requestId?: string;
  } | null>(null);

  const updateUiPrefs = useCallback((patch: Partial<UiPreferences>) => {
    setUiPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveUiPrefs(next);
      setResolvedDark(applyUiPrefs(next));
      return next;
    });
  }, []);

  useEffect(() => {
    setResolvedDark(applyUiPrefs(uiPrefs));
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (uiPrefs.theme === 'system') {
        setResolvedDark(applyUiPrefs(uiPrefs));
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [uiPrefs]);

  useEffect(() => {
    if (showUiKit) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('d') !== selectedDate) {
      params.set('d', selectedDate);
      const nextUrl = `${window.location.pathname}?${params.toString()}${window.location.hash}`;
      window.history.replaceState({ date: selectedDate }, '', nextUrl);
    }
  }, [selectedDate, showUiKit]);

  useEffect(() => {
    const onPopState = () => {
      setShowUiKit(isUiKitRoute());
      setSelectedDate(readInitialDateFromUrl());
      if (isLegacyFinanceLocation()) setActiveTab('not_found');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (session) setCommandOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [session]);

  useEffect(() => {
    apiRequest<{
      needsSetup: boolean;
      companyName: string;
      projectName: string;
    }>('/api/auth/status')
      .then((res) =>
        setAuthStatus({
          loaded: true,
          needsSetup: res.needsSetup,
          companyName: res.companyName,
          projectName: res.projectName,
        })
      )
      .catch(() =>
        setAuthStatus((prev) => ({
          ...prev,
          loaded: true,
        }))
      );
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 4500);
  }, []);

  const handleError = useCallback((err: unknown) => {
    if (err instanceof ClientApiError) {
      setErrorBanner({
        message: err.payload.message,
        cause: err.payload.cause,
        code: err.payload.code,
        requestId: err.payload.requestId,
      });
    } else if (err instanceof Error) {
      setErrorBanner({ message: 'تعذر إتمام الطلب', cause: err.message });
    } else {
      setErrorBanner({ message: 'حدث خطأ غير متوقع', cause: 'أعد المحاولة' });
    }
  }, []);

  const fetchBootstrap = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    try {
      const data = await apiRequest<BootstrapData>(`/api/bootstrap?date=${selectedDate}`);
      setBootstrap(data);
      if (
        data.settings &&
        data.settings.fleetReviewCompleted === false &&
        Array.isArray(data.equipment) &&
        data.equipment.length > 0 &&
        !fleetReviewDismissed
      ) {
        setFleetReviewOpen(true);
      }
    } catch (err) {
      handleError(err);
    } finally {
      setLoading(false);
    }
  }, [session, selectedDate, handleError]);

  useEffect(() => {
    if (session) {
      fetchBootstrap();
    }
  }, [session, selectedDate, fetchBootstrap]);

  const refreshQueueCount = useCallback(async () => {
    const items = await listQueuedWrites();
    setQueuedCount(items.length);
  }, []);

  const handleSyncOfflineQueue = useCallback(async () => {
    if (!session || syncing) return;
    setSyncing(true);
    try {
      const res = await flushOfflineQueue();
      await refreshQueueCount();
      if (res.synced > 0) {
        showToast(`تمت مزامنة ${res.synced} تعديل من الطابور المحلي`);
        fetchBootstrap();
      }
      if (res.conflicts.length > 0) {
        setSyncConflicts(res.conflicts);
      }
    } finally {
      setSyncing(false);
    }
  }, [session, syncing, refreshQueueCount, showToast, fetchBootstrap]);

  useEffect(() => {
    refreshQueueCount();
    const onOnline = () => {
      setIsOnline(true);
      handleSyncOfflineQueue();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refreshQueueCount, handleSyncOfflineQueue]);

  const resolveConflictKeepMine = async (conflict: OfflineConflict) => {
    try {
      const patchedBody = { ...conflict.item.body };
      delete patchedBody.expectedVersion;
      await apiRequest(conflict.item.path, { method: conflict.item.method, body: patchedBody });
      await removeQueuedWrite(conflict.item.id);
      setSyncConflicts((prev) => prev.filter((c) => c.item.id !== conflict.item.id));
      await refreshQueueCount();
      showToast('تم اعتماد نسختك وتحديث السجل');
      fetchBootstrap();
    } catch (err) {
      handleError(err);
    }
  };

  const resolveConflictKeepServer = async (conflict: OfflineConflict) => {
    await removeQueuedWrite(conflict.item.id);
    setSyncConflicts((prev) => prev.filter((c) => c.item.id !== conflict.item.id));
    await refreshQueueCount();
    showToast('تم الإبقاء على نسخة الخادم وحذف التعديل المعلّق');
    fetchBootstrap();
  };

  const handleDateChange = (nextDate: string) => {
    const maxFuture = Number(bootstrap?.settings?.maxFutureDays ?? 1);
    const today = bootstrap?.today ?? todayDamascus();
    const maxAllowed = addDays(today, maxFuture);
    if (nextDate > maxAllowed) {
      showToast(`لا يمكن اختيار تاريخ يتجاوز ${maxAllowed}`);
      return;
    }
    setSelectedDate(nextDate);
    setHasUnsavedDraft(false);
  };

  const navigateTo = useCallback((rawTab: string) => {
    if (rawTab === 'smartpaste') {
      setWizardState({ open: true, mode: 'rollcall' });
      return;
    }
    if (LEGACY_FINANCE_PATH_RE.test(rawTab)) {
      setActiveTab('not_found');
      return;
    }
    if (typeof window !== 'undefined' && isLegacyFinanceLocation()) {
      window.history.replaceState({ date: selectedDate }, '', `/?d=${selectedDate}`);
    }
    const mapped = (rawTab === 'groups' ? 'distribution' : rawTab) as NavId;
    if (
      mapped === 'today' ||
      mapped === 'rollcall' ||
      mapped === 'distribution' ||
      mapped === 'reconcile' ||
      mapped === 'attendance' ||
      mapped === 'equipment'
    ) {
      setLastDailyTab(mapped);
    }
    if (
      mapped === 'rollcall' ||
      mapped === 'distribution' ||
      mapped === 'reconcile' ||
      mapped === 'attendance' ||
      mapped === 'workers'
    ) {
      setLastWorkforceTab(mapped);
    }
    if (mapped === 'settings' || mapped === 'imports' || mapped === 'audit' || mapped === 'data-health') {
      setLastAdminTab(mapped);
    }
    setActiveTab(mapped);
  }, [selectedDate]);

  const openUiKit = useCallback(() => {
    setShowUiKit(true);
    if (typeof window !== 'undefined') {
      window.history.pushState({ uikit: true }, '', '/dev/ui-kit');
    }
  }, []);

  const exitUiKit = useCallback(() => {
    setShowUiKit(false);
    if (typeof window !== 'undefined') {
      window.history.pushState({ date: selectedDate }, '', `/?d=${selectedDate}`);
    }
  }, [selectedDate]);

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setSession(null);
    setBootstrap(null);
  };

  const copyProblemDetails = async () => {
    const details = JSON.stringify(
      {
        tab: activeTab,
        date: selectedDate,
        user: session?.user.username,
        role: session?.user.role,
        queuedCount,
        lastError: errorBanner,
        timestamp: new Date().toISOString(),
      },
      null,
      2
    );
    await navigator.clipboard.writeText(details);
    showToast('تم نسخ تفاصيل المشكلة للحافظة');
  };

  if (showUiKit) {
    return (
      <div style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }} className="min-h-dvh">
        <UiKitDevView prefs={uiPrefs} onUpdatePrefs={updateUiPrefs} onExit={exitUiKit} />
      </div>
    );
  }

  if (!authStatus.loaded) {
    return (
      <div
        style={{ backgroundColor: 'var(--bg)', color: 'var(--text-3)' }}
        className="min-h-dvh flex items-center justify-center text-[length:var(--text-body)]"
      >
        جاري تهيئة النظام...
      </div>
    );
  }

  if (!session) {
    return (
      <AuthScreen
        needsSetup={authStatus.needsSetup}
        companyName={authStatus.companyName}
        projectName={authStatus.projectName}
        onAuthenticated={(s) => setSession(s)}
      />
    );
  }

  const canSeeSettings = session.permissions.includes('settings.write');
  const canSeeAudit = session.permissions.includes('audit.read');
  const canSeeImport = session.permissions.includes('import.execute');
  const canWriteAttendance = session.permissions.includes('attendance.write');

  const isDailyActive =
    activeTab === 'today' ||
    activeTab === 'rollcall' ||
    activeTab === 'distribution' ||
    activeTab === 'reconcile' ||
    activeTab === 'attendance' ||
    activeTab === 'equipment';
  const isWorkforceActive =
    activeTab === 'rollcall' ||
    activeTab === 'distribution' ||
    activeTab === 'reconcile' ||
    activeTab === 'attendance' ||
    activeTab === 'workers';
  const isAdminActive =
    activeTab === 'settings' || activeTab === 'imports' || activeTab === 'audit' || activeTab === 'data-health';

  const visibleAdminSubtabs = ADMIN_SUBTABS.filter((t) => {
    if (t.requiresSettings && !canSeeSettings) return false;
    if (t.requiresImport && !canSeeImport) return false;
    if (t.requiresAudit && !canSeeAudit) return false;
    return true;
  });

  const desktopPills: { id: string; label: string; active: boolean; onClick: () => void }[] = [
    {
      id: 'daily',
      label: 'العمليات اليومية',
      active: isDailyActive,
      onClick: () => navigateTo(lastDailyTab),
    },
    {
      id: 'resources',
      label: 'الموارد',
      active: activeTab === 'workers',
      onClick: () => navigateTo('workers'),
    },
    {
      id: 'reports',
      label: 'التقارير',
      active: activeTab === 'reports',
      onClick: () => navigateTo('reports'),
    },
    ...(visibleAdminSubtabs.length > 0
      ? [
          {
            id: 'admin',
            label: 'الإدارة',
            active: isAdminActive,
            onClick: () =>
              navigateTo(
                visibleAdminSubtabs.some((t) => t.id === lastAdminTab)
                  ? lastAdminTab
                  : visibleAdminSubtabs[0].id
              ),
          },
        ]
      : []),
  ];

  const alertsTotal =
    (bootstrap?.alerts.dormancyAlerts.length ?? 0) +
    (bootstrap?.alerts.permitAlerts.length ?? 0) +
    syncConflicts.length +
    queuedCount;

  const activeTitle = NAV_LABELS[activeTab] ?? 'اليوم';
  const currentHelpTips = HELP_TIPS[activeTab] ?? HELP_TIPS.today;

  return (
    <div
      style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }}
      className="min-h-dvh lg:p-3.5"
    >
      {/* Centered Floating Dark Bento Shell (1440px) */}
      <div
        style={{
          backgroundColor: 'var(--shell-bg)',
          borderColor: 'var(--line)',
        }}
        className="max-w-[1440px] mx-auto min-h-[calc(100dvh-28px)] lg:bento-shell lg:border flex flex-col overflow-x-clip"
      >
        {/* Top Translucent Bento Header Bar */}
        <header
          style={{
            borderColor: 'var(--line)',
            zIndex: 'var(--z-nav)' as unknown as number,
          }}
          className="apple-glass sticky top-0 border-b px-3.5 sm:px-6 h-[58px] flex items-center justify-between gap-3 no-print shrink-0 lg:rounded-t-[32px]"
        >
          {/* Start (Right RTL): Brand Mark + Name */}
          <div className="flex items-center gap-2.5 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => navigateTo('today')}
              className="flex items-center gap-2.5 text-start focus:outline-none"
            >
              <span
                style={{
                  backgroundColor: 'var(--accent-solid)',
                  color: 'var(--accent-solid-fg)',
                }}
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 font-bold text-sm"
              >
                A
              </span>
              <div className="min-w-0">
                <p className="text-[14px] font-semibold tracking-tight text-[color:var(--text)] truncate">
                  <bdi>ASIK Workforce</bdi>
                </p>
                <p className="hidden xl:block text-[11px] text-[color:var(--text-3)] truncate max-w-[180px]">
                  <bdi>{bootstrap?.settings.projectName ?? authStatus.projectName}</bdi>
                </p>
              </div>
            </button>
          </div>

          {/* Center (Desktop >= 1024px): Floating Pill Nav */}
          <nav
            aria-label="التنقل الرئيسي"
            style={{
              backgroundColor: 'var(--surface)',
              borderColor: 'var(--line)',
            }}
            className="hidden lg:flex items-center gap-1 rounded-full border p-1"
          >
            {desktopPills.map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={pill.onClick}
                aria-current={pill.active ? 'page' : undefined}
                style={
                  pill.active
                    ? {
                        backgroundColor: 'var(--strong)',
                        color: 'var(--on-strong)',
                        boxShadow: 'var(--shadow-xs)',
                      }
                    : { color: 'var(--text-2)' }
                }
                className={`rounded-full h-[34px] px-4 text-[13px] whitespace-nowrap transition-[background-color,color,transform] duration-[var(--dur-fast)] ease-[var(--ease-apple)] active:scale-[0.97] ${
                  pill.active
                    ? 'font-semibold'
                    : 'font-medium hover:text-[color:var(--text)] hover:bg-[color:var(--surface-2)]'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </nav>

          {/* End (Left RTL): Search Circle · Notifications Bell · User Avatar */}
          <div className="flex items-center gap-2 shrink-0">
            <span className="lg:hidden text-[13px] font-semibold text-[color:var(--text)] me-1">
              {activeTitle}
            </span>

            {/* Search Circle (Ctrl/Cmd + K) */}
            <IconButton
              onClick={() => setCommandOpen(true)}
              aria-label="بحث وأوامر سريعة (Ctrl+K)"
              title="بحث وأوامر سريعة (Ctrl+K)"
            >
              <Search className="w-4 h-4" />
            </IconButton>

            {/* Notifications Bell Circle Popover */}
            <Popover.Root open={notifOpen} onOpenChange={setNotifOpen}>
              <Popover.Trigger asChild>
                <button
                  type="button"
                  aria-label="الإشعارات والتنبيهات"
                  title="الإشعارات والتنبيهات"
                  data-ui-tool="icon-circle"
                  style={{
                    backgroundColor: 'var(--surface-2)',
                    color: 'var(--text-2)',
                    borderColor: 'var(--line)',
                  }}
                  className="relative h-[36px] w-[36px] rounded-full border flex items-center justify-center hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text)] transition-colors touch-target-hit"
                >
                  <Bell className="w-4 h-4" />
                  {alertsTotal > 0 && (
                    <span
                      style={{ backgroundColor: 'var(--danger)' }}
                      className="absolute top-1.5 end-1.5 w-2 h-2 rounded-full"
                    />
                  )}
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  align="end"
                  sideOffset={8}
                  style={{
                    zIndex: 'var(--z-dropdown)' as unknown as number,
                    backgroundColor: 'var(--surface-2)',
                    borderColor: 'var(--line)',
                    boxShadow: 'var(--shadow-lg)',
                  }}
                  className="w-80 squircle-lg border p-3.5 space-y-2.5 focus:outline-none"
                >
                  <div className="flex items-center justify-between">
                    <p className="text-[14px] font-semibold text-[color:var(--text)]">
                      التنبيهات النشطة
                    </p>
                    <Chip tone={alertsTotal > 0 ? 'warning' : 'success'} dot>
                      {alertsTotal} تنبيه
                    </Chip>
                  </div>
                  {alertsTotal === 0 ? (
                    <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] py-3 text-center">
                      لا توجد تنبيهات معلّقة حالياً.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-64 overflow-y-auto text-[length:var(--text-caption)]">
                      {queuedCount > 0 && (
                        <div
                          style={{ backgroundColor: 'var(--surface-3)' }}
                          className="squircle-md p-2.5 flex items-center justify-between gap-2"
                        >
                          <span className="text-[color:var(--text)]">
                            تعديلات بانتظار المزامنة: <bdi className="font-mono">{queuedCount}</bdi>
                          </span>
                          <Button size="sm" variant="primary" onClick={handleSyncOfflineQueue}>
                            مزامنة
                          </Button>
                        </div>
                      )}
                      {bootstrap?.alerts.dormancyAlerts.slice(0, 4).map((al) => (
                        <button
                          key={al.workerId}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            navigateTo('today');
                          }}
                          style={{ backgroundColor: 'var(--warning-soft)' }}
                          className="w-full text-start squircle-md p-2.5 text-[color:var(--warning)] hover:opacity-90"
                        >
                          {al.message}
                        </button>
                      ))}
                      {bootstrap?.alerts.permitAlerts.slice(0, 4).map((pa, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            navigateTo('today');
                          }}
                          style={{
                            backgroundColor: pa.expired ? 'var(--danger-soft)' : 'var(--warning-soft)',
                            color: pa.expired ? 'var(--danger)' : 'var(--warning)',
                          }}
                          className="w-full text-start squircle-md p-2.5 hover:opacity-90"
                        >
                          {pa.workerName}: {pa.documentLabel} ({pa.expired ? 'منتهي' : `${pa.daysRemaining} يوم`})
                        </button>
                      ))}
                    </div>
                  )}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>

            {/* User Avatar Circle Menu */}
            <Popover.Root open={userMenuOpen} onOpenChange={setUserMenuOpen}>
              <Popover.Trigger asChild>
                <button
                  type="button"
                  aria-label="حساب المستخدم والخيارات"
                  style={{
                    backgroundColor: 'var(--surface-3)',
                    color: 'var(--text)',
                    borderColor: 'var(--line)',
                  }}
                  className="h-[36px] w-[36px] rounded-full border flex items-center justify-center text-[12px] font-semibold hover:bg-[color:var(--surface-hover)] transition-colors touch-target-hit"
                >
                  {userInitials(session.user.displayName)}
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  align="end"
                  sideOffset={8}
                  style={{
                    zIndex: 'var(--z-dropdown)' as unknown as number,
                    backgroundColor: 'var(--surface-2)',
                    borderColor: 'var(--line)',
                    boxShadow: 'var(--shadow-lg)',
                  }}
                  className="w-64 squircle-lg border p-2 space-y-1 focus:outline-none"
                >
                  <div style={{ borderColor: 'var(--line)' }} className="px-2.5 py-2 border-b mb-1">
                    <p className="text-[length:var(--text-footnote)] font-semibold text-[color:var(--text)] truncate">
                      {session.user.displayName}
                    </p>
                    <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] font-mono">
                      <bdi>{session.user.role}</bdi>
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => updateUiPrefs({ theme: resolvedDark ? 'light' : 'dark' })}
                    className="w-full squircle-md px-2.5 py-2 flex items-center justify-between text-[length:var(--text-footnote)] text-[color:var(--text)] hover:bg-[color:var(--surface-3)]"
                  >
                    <span className="inline-flex items-center gap-2">
                      {resolvedDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                      {resolvedDark ? 'التبديل للوضع الفاتح' : 'التبديل للوضع الداكن'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      setHelpOpen(true);
                    }}
                    className="w-full squircle-md px-2.5 py-2 flex items-center gap-2 text-[length:var(--text-footnote)] text-[color:var(--text)] hover:bg-[color:var(--surface-3)]"
                  >
                    <HelpCircle className="w-4 h-4" />
                    <span>مساعدة الشاشة والاختصارات</span>
                  </button>

                  {canSeeSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        openUiKit();
                      }}
                      className="w-full squircle-md px-2.5 py-2 flex items-center gap-2 text-[length:var(--text-footnote)] text-[color:var(--text)] hover:bg-[color:var(--surface-3)]"
                    >
                      <Palette className="w-4 h-4" />
                      <span>دليل المكوّنات (UI Kit)</span>
                    </button>
                  )}

                  <div style={{ borderColor: 'var(--line)' }} className="pt-1 mt-1 border-t">
                    <button
                      type="button"
                      onClick={handleLogout}
                      style={{ color: 'var(--danger)' }}
                      className="w-full squircle-md px-2.5 py-2 flex items-center gap-2 text-[length:var(--text-footnote)] hover:bg-[color:var(--danger-soft)]"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>تسجيل الخروج</span>
                    </button>
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </div>
        </header>

        {/* Sub-Toolbar: Date Navigator + Section Segmented Subtabs + Sync Status */}
        <div
          style={{ borderColor: 'var(--line)' }}
          className="px-3.5 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-2.5 no-print"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <DateNavigator
              date={selectedDate}
              today={bootstrap?.today ?? todayDamascus()}
              maxFutureDays={Number(bootstrap?.settings?.maxFutureDays ?? 1)}
              dayState={bootstrap?.dayLifecycle?.state ?? 'draft'}
              calendarSummary={bootstrap?.calendarSummary}
              hasUnsavedDraft={hasUnsavedDraft}
              onChangeDate={handleDateChange}
            />

            {!isOnline && (
              <Chip tone="warning" icon={<CloudOff className="w-3.5 h-3.5" />}>
                غير متصل بالشبكة
              </Chip>
            )}

            {queuedCount > 0 && (
              <Button
                size="sm"
                variant="secondary"
                onClick={handleSyncOfflineQueue}
                disabled={syncing}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span className="tabular-nums">مزامنة ({queuedCount})</span>
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {isDailyActive && (
              <SegmentedControl
                ariaLabel="العمليات اليومية"
                value={activeTab as 'today' | 'rollcall' | 'distribution' | 'reconcile' | 'attendance' | 'equipment'}
                onChange={(next) => navigateTo(next)}
                options={DAILY_SUBTABS}
              />
            )}

            {isAdminActive && visibleAdminSubtabs.length > 0 && (
              <SegmentedControl
                ariaLabel="أقسام الإدارة"
                value={activeTab as 'settings' | 'imports' | 'audit' | 'data-health'}
                onChange={(next) => navigateTo(next)}
                options={visibleAdminSubtabs}
              />
            )}

            {canWriteAttendance && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setWizardState({ open: true, mode: 'rollcall' })}
                className="hidden md:inline-flex"
              >
                <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                معالج اللصق الذكي
              </Button>
            )}
          </div>
        </div>

        {/* Main Bento Content Viewport */}
        <main className="flex-1 px-3.5 sm:px-6 py-5 pb-28 lg:pb-8 w-full">
          {errorBanner && (
            <div
              style={{
                backgroundColor: 'var(--danger-soft)',
                borderColor: 'var(--line)',
              }}
              className="bento-card border mb-5 p-4 flex flex-wrap items-center justify-between gap-3 text-[length:var(--text-footnote)]"
            >
              <div className="min-w-0">
                <p className="font-semibold text-[color:var(--danger)]">{errorBanner.message}</p>
                <p className="text-[color:var(--text-2)] mt-0.5">{errorBanner.cause}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button size="sm" variant="secondary" onClick={copyProblemDetails}>
                  <Copy className="w-3.5 h-3.5" />
                  نسخ تفاصيل المشكلة
                </Button>
                <IconButton size="sm" onClick={() => setErrorBanner(null)} aria-label="إغلاق التنبيه">
                  <X className="w-4 h-4" />
                </IconButton>
              </div>
            </div>
          )}

          {syncConflicts.length > 0 && (
            <BentoCard
              title={`تعارض تزامن (${syncConflicts.length})`}
              subtitle="تم تعديل السجل من مستخدم آخر"
              icon={<AlertTriangle className="w-4 h-4" style={{ color: 'var(--warning)' }} />}
              action={
                <Button size="sm" variant="ghost" onClick={() => setSyncConflicts([])}>
                  إخفاء مؤقتاً
                </Button>
              }
              className="mb-5"
            >
              <div className="space-y-2.5">
                {syncConflicts.map((c) => (
                  <div
                    key={c.item.id}
                    style={{
                      backgroundColor: 'var(--surface-2)',
                      borderColor: 'var(--line)',
                    }}
                    className="squircle-lg border p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <p className="font-semibold text-[color:var(--text)]">{c.item.label}</p>
                      <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] mt-0.5">
                        {c.cause}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="primary" onClick={() => resolveConflictKeepMine(c)}>
                        اعتماد نسختي (تجاوز)
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => resolveConflictKeepServer(c)}>
                        اعتماد نسخة الخادم
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </BentoCard>
          )}

          {loading && !bootstrap ? (
            <div className="space-y-4">
              <SkeletonBlock className="h-32 w-full" />
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <SkeletonBlock className="h-36 w-full" />
                <SkeletonBlock className="h-36 w-full" />
                <SkeletonBlock className="h-36 w-full" />
                <SkeletonBlock className="h-36 w-full" />
              </div>
            </div>
          ) : (
            bootstrap && (
              <>
                {activeTab === 'today' && (
                  <TodayCommandView
                    data={bootstrap}
                    userName={session.user.displayName}
                    onNavigate={navigateTo}
                    onRefresh={fetchBootstrap}
                    onError={handleError}
                    onToast={showToast}
                  />
                )}
                {activeTab === 'rollcall' && (
                  <SmartPasteRollCallView
                    data={bootstrap}
                    onRefresh={fetchBootstrap}
                    onError={handleError}
                    onToast={showToast}
                    onOpenWizard={() => setWizardState({ open: true, mode: 'rollcall' })}
                    onDraftChange={setHasUnsavedDraft}
                  />
                )}
                {activeTab === 'distribution' && (
                  <DistributionView
                    data={bootstrap}
                    onRefresh={fetchBootstrap}
                    onError={handleError}
                    onToast={showToast}
                    onOpenSmartPaste={(groupId) =>
                      setWizardState({ open: true, mode: 'distribution', initialGroupId: groupId })
                    }
                    onNavigate={navigateTo}
                  />
                )}
                {activeTab === 'reconcile' && (
                  <ReconcileView
                    data={bootstrap}
                    onNavigate={navigateTo}
                    onRefresh={fetchBootstrap}
                    onError={handleError}
                    onToast={showToast}
                  />
                )}
                {activeTab === 'attendance' && (
                  <AttendanceView
                    data={bootstrap}
                    onRefresh={fetchBootstrap}
                    onError={handleError}
                    onToast={showToast}
                    onOfflineQueued={refreshQueueCount}
                  />
                )}
                {activeTab === 'equipment' && (
                  <EquipmentView
                    data={bootstrap}
                    onRefresh={fetchBootstrap}
                    onError={handleError}
                    onToast={showToast}
                    onOpenExtractedReview={() => setFleetReviewOpen(true)}
                  />
                )}
                {activeTab === 'fleet' && (
                  <FleetManagerView
                    data={bootstrap}
                    onRefresh={fetchBootstrap}
                    onError={handleError}
                    onToast={showToast}
                    onOpenExtractedReview={() => setFleetReviewOpen(true)}
                  />
                )}
                {activeTab === 'workers' && (
                  <WorkersView
                    data={bootstrap}
                    onRefresh={fetchBootstrap}
                    onError={handleError}
                    onToast={showToast}
                    onNavigate={navigateTo}
                  />
                )}
                {activeTab === 'not_found' && (
                  <BentoCard
                    size="lg"
                    title="الصفحة غير متوفرة (404)"
                    subtitle="تم اقتصار النظام حالياً على الإدارة التشغيلية فقط"
                  >
                    <div className="py-4 space-y-4">
                      <p className="text-[length:var(--text-body)] text-[color:var(--text-2)]">
                        هذا المسار غير متاح في النسخة التشغيلية الحالية من نظام ASIK Workforce.
                      </p>
                      <Button variant="primary" onClick={() => navigateTo('today')}>
                        <ArrowRight className="w-4 h-4" />
                        العودة إلى لوحة اليوم
                      </Button>
                    </div>
                  </BentoCard>
                )}
                {activeTab === 'reports' && (
                  <ReportsView
                    data={bootstrap}
                    onRefresh={fetchBootstrap}
                    onError={handleError}
                    onToast={showToast}
                  />
                )}
                {activeTab === 'imports' && (
                  <ImporterView
                    data={bootstrap}
                    onRefresh={fetchBootstrap}
                    onError={handleError}
                    onToast={showToast}
                  />
                )}
                {activeTab === 'audit' && <AuditAndErrorsView onError={handleError} />}
                {activeTab === 'data-health' && <DataHealthView onError={handleError} />}
                {activeTab === 'settings' && (
                  <SettingsView
                    data={bootstrap}
                    onRefresh={fetchBootstrap}
                    onError={handleError}
                    onToast={showToast}
                    uiPrefs={uiPrefs}
                    onUpdateUiPrefs={updateUiPrefs}
                    onOpenUiKit={openUiKit}
                  />
                )}
                {activeTab === 'more' && (
                  <div className="space-y-4">
                    <GroupedSection title="الشاشات والإدارة" icon={<LayoutGrid className="w-4 h-4" />}>
                      <GroupedRow
                        icon={<Truck className="w-4 h-4" />}
                        title="إدارة الأسطول والآليات"
                        subtitle="ترتيب الأسطول، الإضافة، التعطيل بتاريخ سريان، والدمج"
                        chevron
                        onClick={() => navigateTo('fleet')}
                      />
                      <GroupedRow
                        icon={<Users className="w-4 h-4" />}
                        title="دليل العمال"
                        chevron
                        onClick={() => navigateTo('workers')}
                      />
                      <GroupedRow
                        icon={<FileSpreadsheet className="w-4 h-4" />}
                        title="التقارير"
                        chevron
                        onClick={() => navigateTo('reports')}
                      />
                      {canSeeImport && (
                        <GroupedRow
                          icon={<FileUp className="w-4 h-4" />}
                          title="استيراد البيانات"
                          chevron
                          onClick={() => navigateTo('imports')}
                        />
                      )}
                      {canSeeAudit && (
                        <GroupedRow
                          icon={<ShieldCheck className="w-4 h-4" />}
                          title="سجل التدقيق"
                          chevron
                          onClick={() => navigateTo('audit')}
                        />
                      )}
                      {canSeeAudit && (
                        <GroupedRow
                          icon={<Activity className="w-4 h-4" />}
                          title="سلامة البيانات"
                          subtitle="فحص الفجوات والتكرارات والمراجع اليتيمة والنسخ الاحتياطي"
                          chevron
                          onClick={() => navigateTo('data-health')}
                        />
                      )}
                      {canSeeSettings && (
                        <GroupedRow
                          icon={<Settings className="w-4 h-4" />}
                          title="الإعدادات والمظهر"
                          chevron
                          onClick={() => navigateTo('settings')}
                        />
                      )}
                      {canSeeSettings && (
                        <GroupedRow
                          icon={<Palette className="w-4 h-4" />}
                          title="دليل مكوّنات الواجهة (UI Kit)"
                          chevron
                          onClick={openUiKit}
                        />
                      )}
                    </GroupedSection>
                  </div>
                )}
              </>
            )
          )}
        </main>
      </div>

      {/* Contextual Circular Primary FAB on Mobile for Smart Paste */}
      {canWriteAttendance && (activeTab === 'today' || isWorkforceActive) && (
        <button
          type="button"
          aria-label="فتح اللصق الذكي السريع"
          onClick={() => setWizardState({ open: true, mode: 'rollcall' })}
          style={{
            backgroundColor: 'var(--strong)',
            color: 'var(--on-strong)',
            boxShadow: 'var(--shadow-lg)',
            zIndex: 'var(--z-nav)' as unknown as number,
          }}
          className="lg:hidden fixed bottom-20 end-4 w-12 h-12 rounded-full flex items-center justify-center active:scale-95 transition-transform no-print"
        >
          <Sparkles className="w-5 h-5" />
        </button>
      )}

      {/* Mobile Floating Capsule 5-Tab Bottom Bar (Safe Area Protected) */}
      <div
        style={{ zIndex: 'var(--z-nav)' as unknown as number }}
        className="lg:hidden fixed bottom-2 inset-x-3 pb-safe pointer-events-none no-print"
      >
        <nav
          aria-label="تنقل الجوال"
          style={{
            borderColor: 'var(--line)',
            boxShadow: 'var(--shadow-lg)',
          }}
          className="apple-glass pointer-events-auto rounded-full border p-1 grid grid-cols-5 gap-1"
        >
          {[
            { id: 'today', label: 'اليوم', icon: Home, active: activeTab === 'today', onClick: () => navigateTo('today') },
            { id: 'workforce', label: 'العمالة', icon: Users, active: isWorkforceActive, onClick: () => navigateTo(lastWorkforceTab) },
            { id: 'equipment', label: 'الآليات', icon: Truck, active: activeTab === 'equipment', onClick: () => navigateTo('equipment') },
            { id: 'reports', label: 'التقارير', icon: FileSpreadsheet, active: activeTab === 'reports', onClick: () => navigateTo('reports') },
            {
              id: 'more',
              label: 'المزيد',
              icon: LayoutGrid,
              active: activeTab === 'more' || isAdminActive,
              onClick: () => setActiveTab('more'),
            },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={tab.onClick}
                style={
                  tab.active
                    ? { backgroundColor: 'var(--strong)', color: 'var(--on-strong)' }
                    : { color: 'var(--text-3)' }
                }
                className={`h-[46px] rounded-full flex flex-col items-center justify-center gap-0.5 text-[10px] transition-colors ${
                  tab.active ? 'font-semibold' : 'font-medium'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Command Palette */}
      <CommandPalette
        open={commandOpen}
        data={bootstrap}
        canWriteAttendance={canWriteAttendance}
        onClose={() => setCommandOpen(false)}
        onNavigate={navigateTo}
        onOpenSmartPaste={() => setWizardState({ open: true, mode: 'rollcall' })}
      />

      {/* Smart Paste Multi-Supervisor Modal */}
      {bootstrap && (
        <SmartPasteWizardModal
          open={wizardState.open}
          mode={wizardState.mode}
          initialGroupId={wizardState.initialGroupId}
          data={bootstrap}
          onRefresh={fetchBootstrap}
          onError={handleError}
          onToast={showToast}
          onEditWorker={() => {
            setWizardState((w) => ({ ...w, open: false }));
            navigateTo('workers');
          }}
          onClose={() => setWizardState((w) => ({ ...w, open: false }))}
        />
      )}

      {/* First-Run Extracted Fleet Review Modal */}
      {bootstrap && (
        <FirstRunExtractedFleetModal
          open={fleetReviewOpen}
          data={bootstrap}
          onClose={() => {
            setFleetReviewOpen(false);
            setFleetReviewDismissed(true);
          }}
          onApproved={fetchBootstrap}
          onError={handleError}
          onToast={showToast}
        />
      )}

      {/* Contextual Help Sheet */}
      <SheetOrDialog
        open={helpOpen}
        onOpenChange={setHelpOpen}
        title={`مساعدة الشاشة: ${activeTitle}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={copyProblemDetails}>
              <Copy className="w-3.5 h-3.5" />
              نسخ تفاصيل المشكلة
            </Button>
            <Button variant="primary" onClick={() => setHelpOpen(false)}>
              تم
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-[length:var(--text-footnote)]">
          <ul className="space-y-1.5 text-[color:var(--text-2)] leading-relaxed list-disc ps-4">
            {currentHelpTips.map((tip, idx) => (
              <li key={idx}>{tip}</li>
            ))}
          </ul>
          <div
            style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
            className="squircle-lg border p-3.5 space-y-1"
          >
            <p className="font-semibold text-[color:var(--text)]">اختصارات لوحة المفاتيح:</p>
            <p className="text-[color:var(--text-3)] leading-relaxed">
              <bdi className="font-mono">Ctrl/⌘ + K</bdi>: البحث والأوامر السريعة ·{' '}
              <bdi className="font-mono">← / →</bdi>: يوم سابق / تالٍ ·{' '}
              <bdi className="font-mono">Shift + ← / →</bdi>: أسبوع ·{' '}
              <bdi className="font-mono">T</bdi>: اليوم
            </p>
          </div>
        </div>
      </SheetOrDialog>

      {/* Top Capsule Toast */}
      <TopToast message={toastMsg} onDismiss={() => setToastMsg(null)} />
    </div>
  );
}
