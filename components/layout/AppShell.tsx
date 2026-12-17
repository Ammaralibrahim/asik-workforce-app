'use client';

import React, { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard,
  CalendarDays,
  ClipboardCheck,
  UsersRound,
  HardHat,
  Truck,
  FileSpreadsheet,
  History,
  Settings,
  LogOut,
  Menu,
  X,
  WifiOff,
  Check,
  Loader2,
  AlertTriangle,
  CloudOff,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/stores/app-store';
import { usePermissions } from '@/hooks/use-permissions';
import {
  ApiError,
  apiFetch,
  subscribeAuthUnauthorized,
} from '@/lib/client-api';
import { DateSelector, NotificationSystem } from '@/components/ui/OperationalControls';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { GlobalSearchDialog } from '@/components/search/GlobalSearchDialog';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import type { UserSession } from '@/types/domain';

const SyncQueueModal = dynamic(
  () => import('./SyncQueueModal').then((m) => m.SyncQueueModal),
  { ssr: false }
);

type NavGroupKey = 'operations' | 'registry' | 'governance';

interface NavItemConfig {
  href: string;
  label: string;
  group: NavGroupKey;
  icon: React.ComponentType<{ className?: string }>;
  requiredAnyPermissions?: string[];
}

const NAV_GROUPS: Array<{ key: NavGroupKey; label: string }> = [
  { key: 'operations', label: 'Daily Operations' },
  { key: 'registry', label: 'Registry & Fleet' },
  { key: 'governance', label: 'Governance' },
];

const NAV_ITEMS: NavItemConfig[] = [
  {
    href: '/',
    label: 'Dashboard',
    group: 'operations',
    icon: LayoutDashboard,
    requiredAnyPermissions: ['dashboard.overview.view'],
  },
  {
    href: '/calendar',
    label: 'Operational Calendar',
    group: 'operations',
    icon: CalendarDays,
    requiredAnyPermissions: [
      'dashboard.overview.view',
      'workforce.attendance.view',
      'workforce.distribution.view',
      'machinery.daily.view',
      'machinery.timesheets.view',
      'machinery.timesheets.review',
    ],
  },
  {
    href: '/attendance',
    label: 'Attendance',
    group: 'operations',
    icon: ClipboardCheck,
    requiredAnyPermissions: [
      'workforce.attendance.view',
      'workforce.attendance.create',
      'workforce.attendance.update',
    ],
  },
  {
    href: '/distribution',
    label: 'Distribution',
    group: 'operations',
    icon: UsersRound,
    requiredAnyPermissions: [
      'workforce.distribution.view',
      'workforce.distribution.manage',
    ],
  },
  {
    href: '/workers',
    label: 'Workers',
    group: 'registry',
    icon: HardHat,
    requiredAnyPermissions: [
      'workforce.workers.view',
      'workforce.workers.create',
      'workforce.workers.update',
    ],
  },
  {
    href: '/machinery',
    label: 'Machinery',
    group: 'registry',
    icon: Truck,
    requiredAnyPermissions: [
      'machinery.fleet.view',
      'machinery.daily.view',
      'machinery.timesheets.view',
      'machinery.history.view',
    ],
  },
  {
    href: '/reports',
    label: 'Reports',
    group: 'governance',
    icon: FileSpreadsheet,
    requiredAnyPermissions: [
      'reports.center.view',
      'reports.center.preview',
      'reports.center.generate',
    ],
  },
  {
    href: '/activity-log',
    label: 'Activity Log',
    group: 'governance',
    icon: History,
    requiredAnyPermissions: ['audit.logs.view'],
  },
  {
    href: '/settings',
    label: 'Settings',
    group: 'governance',
    icon: Settings,
    requiredAnyPermissions: [],
  },
];

interface SessionResponse {
  authenticated: boolean;
  user: UserSession | null;
  permissions?: string[];
  requiresSetup: boolean;
  dbConfigured: boolean;
  dbConnected: boolean;
  statusMessage?: string;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const queryClient = useQueryClient();

  const operationalDate = useAppStore((s) => s.operationalDate);
  const setOperationalDate = useAppStore((s) => s.setOperationalDate);
  const user = useAppStore((s) => s.user);
  const setUser = useAppStore((s) => s.setUser);
  const setPermissions = useAppStore((s) => s.setPermissions);
  const notify = useAppStore((s) => s.notify);
  const isOnline = useAppStore((s) => s.isOnline);
  const setIsOnline = useAppStore((s) => s.setIsOnline);
  const syncStatus = useAppStore((s) => s.syncStatus);
  const pendingQueue = useAppStore((s) => s.pendingQueue);
  const refreshQueue = useAppStore((s) => s.refreshQueue);
  const flushSyncQueue = useAppStore((s) => s.flushSyncQueue);
  const { canAny } = usePermissions();

  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authMeta, setAuthMeta] = useState<SessionResponse>({
    authenticated: false,
    user: null,
    permissions: [],
    requiresSetup: false,
    dbConfigured: true,
    dbConnected: true,
  });
  const [dbError, setDbError] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);

  // Mandatory password reset modal state
  const [resetCurrentPw, setResetCurrentPw] = useState('');
  const [resetNewPw, setResetNewPw] = useState('');
  const [resetConfirmPw, setResetConfirmPw] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [resettingPw, setResettingPw] = useState(false);

  const loadSession = useCallback(
    async (silent = false) => {
      if (!silent) {
        setCheckingAuth(true);
      }
      setDbError(null);
      try {
        const res = await apiFetch<SessionResponse>('/api/auth/session', {
          timeoutMs: 12000,
          cache: 'no-store',
        });
        if (res.data) {
          setAuthMeta(res.data);
          setUser(res.data.user);
          setPermissions(res.data.permissions ?? []);
          if (!res.data.authenticated && res.data.statusMessage) {
            setDbError(res.data.statusMessage);
          }
        } else if (!res.ok && !silent) {
          setDbError(res.error || 'Unable to verify server session.');
          setAuthMeta({
            authenticated: false,
            user: null,
            permissions: [],
            requiresSetup: false,
            dbConfigured: true,
            dbConnected: false,
          });
        }
      } catch (err) {
        if (!silent) {
          const isTimeout =
            (err instanceof ApiError && err.isTimeout) ||
            (err instanceof Error && err.name === 'AbortError');
          const message = isTimeout
            ? 'Server session request timed out. Please retry.'
            : 'Unable to reach the workspace server. Please retry.';
          setDbError(message);
          setAuthMeta({
            authenticated: false,
            user: null,
            permissions: [],
            requiresSetup: false,
            dbConfigured: true,
            dbConnected: false,
          });
        }
      } finally {
        if (!silent) {
          setCheckingAuth(false);
        }
      }
    },
    [setUser, setPermissions]
  );

  useEffect(() => {
    const t = setTimeout(() => {
      void loadSession(false);
      void refreshQueue().catch(() => undefined);
    }, 0);
    return () => clearTimeout(t);
  }, [loadSession, refreshQueue]);

  // Coordinate genuine 401 session expiration cleanly across all modules via single-flight /api/auth/session verification.
  useEffect(() => {
    if (!authMeta.authenticated) return;
    let verificationInFlight: Promise<void> | null = null;

    return subscribeAuthUnauthorized(() => {
      if (verificationInFlight) return;
      verificationInFlight = (async () => {
        try {
          const sessionRes = await apiFetch<SessionResponse>('/api/auth/session', {
            timeoutMs: 8000,
            cache: 'no-store',
          });
          if (sessionRes.data) {
            if (!sessionRes.data.authenticated) {
              queryClient.clear();
              setAuthMeta(sessionRes.data);
              setUser(null);
              setPermissions([]);
            } else {
              setAuthMeta(sessionRes.data);
              setUser(sessionRes.data.user);
              setPermissions(sessionRes.data.permissions ?? []);
            }
          }
        } catch {
          // Do not force sign out on transient network or 503 unavailability
        } finally {
          verificationInFlight = null;
        }
      })();
    });
  }, [authMeta.authenticated, queryClient, setUser, setPermissions]);

  // Silently sync effective permissions & session validity on window focus / visibility change
  useEffect(() => {
    if (!authMeta.authenticated) return;
    let lastChecked = Date.now();
    const revalidate = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastChecked < 10_000) return;
      lastChecked = now;
      void loadSession(true);
    };
    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', revalidate);
    return () => {
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', revalidate);
    };
  }, [authMeta.authenticated, loadSession]);

  useEffect(() => {
    const updateStatus = () => {
      const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
      setIsOnline(online);
      if (online && authMeta.authenticated) {
        void flushSyncQueue()
          .then(() => {
            void queryClient.invalidateQueries();
          })
          .catch(() => undefined);
      }
    };
    updateStatus();
    window.addEventListener('online', updateStatus);
    window.addEventListener('offline', updateStatus);
    return () => {
      window.removeEventListener('online', updateStatus);
      window.removeEventListener('offline', updateStatus);
    };
  }, [authMeta.authenticated, setIsOnline, flushSyncQueue, queryClient]);

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    queryClient.clear();
    setUser(null);
    setPermissions([]);
    setAuthMeta((prev) => ({
      ...prev,
      authenticated: false,
      user: null,
      permissions: [],
    }));
  };

  const handleMandatoryPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError(null);
    if (resetNewPw !== resetConfirmPw) {
      setResetError('New password and confirmation do not match.');
      return;
    }
    setResettingPw(true);
    try {
      const res = await apiFetch<{ updated: boolean; user: UserSession }>(
        '/api/auth/account',
        {
          method: 'POST',
          body: JSON.stringify({
            action: 'change_password',
            currentPassword: resetCurrentPw,
            newPassword: resetNewPw,
          }),
        }
      );
      if (!res.ok || !res.data) {
        setResetError(res.error || 'Could not update password.');
        return;
      }
      setUser(res.data.user);
      setResetCurrentPw('');
      setResetNewPw('');
      setResetConfirmPw('');
      notify({
        type: 'success',
        title: 'Password updated',
        message: 'Your credentials have been secured and active session refreshed.',
      });
    } finally {
      setResettingPw(false);
    }
  };

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#09090b] px-4">
        <div className="flex items-center gap-2.5 text-xs font-medium text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
          <span>Loading ASIK Morning T2 Workspace...</span>
        </div>
      </div>
    );
  }

  if (!authMeta.authenticated || !user) {
    return (
      <AuthScreen
        requiresSetup={authMeta.requiresSetup}
        dbConfigured={authMeta.dbConfigured}
        dbConnected={authMeta.dbConnected}
        dbError={dbError}
        onAuthenticated={(authenticatedUser, authenticatedPermissions) => {
          queryClient.clear();
          setUser(authenticatedUser);
          setPermissions(authenticatedPermissions);
          setAuthMeta({
            authenticated: true,
            user: authenticatedUser,
            permissions: authenticatedPermissions,
            requiresSetup: false,
            dbConfigured: true,
            dbConnected: true,
          });
        }}
        onRetryHealth={() => void loadSession(false)}
      />
    );
  }

  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (!item.requiredAnyPermissions || item.requiredAnyPermissions.length === 0) {
      return true;
    }
    return canAny(item.requiredAnyPermissions);
  });

  const renderSyncBadge = () => {
    if (!isOnline) {
      return (
        <button
          type="button"
          onClick={() => setSyncModalOpen(true)}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 text-[11px] font-medium text-amber-300 whitespace-nowrap hover:bg-amber-500/15"
        >
          <WifiOff className="h-3 w-3" />
          <span>Offline Draft</span>
        </button>
      );
    }

    if (syncStatus === 'saving') {
      return (
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-300 whitespace-nowrap">
          <Loader2 className="h-3 w-3 animate-spin text-violet-400" />
          <span>Saving...</span>
        </span>
      );
    }

    if (syncStatus === 'sync_conflict' || syncStatus === 'save_failed') {
      return (
        <button
          type="button"
          onClick={() => setSyncModalOpen(true)}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 text-[11px] font-medium text-rose-300 whitespace-nowrap hover:bg-rose-500/15"
        >
          <AlertTriangle className="h-3 w-3" />
          <span>
            {syncStatus === 'sync_conflict' ? 'Sync Conflict' : 'Save Failed'}
            {pendingQueue.length > 0 ? ` (${pendingQueue.length})` : ''}
          </span>
        </button>
      );
    }

    if (syncStatus === 'sync_pending' || pendingQueue.length > 0) {
      return (
        <button
          type="button"
          onClick={() => setSyncModalOpen(true)}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-violet-500/30 bg-violet-500/10 px-2 text-[11px] font-medium text-violet-300 whitespace-nowrap hover:bg-violet-500/15"
        >
          <CloudOff className="h-3 w-3" />
          <span>Sync ({pendingQueue.length})</span>
        </button>
      );
    }

    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400/90 whitespace-nowrap">
        <Check className="h-3 w-3" />
        <span>Synced</span>
      </span>
    );
  };

  const renderNavSections = (mobile = false) => (
    <div className="space-y-4">
      {NAV_GROUPS.map((grp) => {
        const items = visibleNavItems.filter((item) => item.group === grp.key);
        if (items.length === 0) return null;
        return (
          <div key={grp.key}>
            <div className="mb-1 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              {grp.label}
            </div>
            <div className="space-y-0.5">
              {items.map((item) => {
                const Icon = item.icon;
                const active =
                  item.href === '/'
                    ? pathname === '/'
                    : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={mobile ? () => setMobileMenuOpen(false) : undefined}
                    className={cn(
                      'flex items-center gap-2.5 rounded-md px-2.5 font-medium transition-colors whitespace-nowrap',
                      mobile ? 'min-h-[42px] py-2 text-[13px]' : 'h-8 text-[13px]',
                      active
                        ? 'border border-violet-500/30 bg-violet-500/14 text-violet-200'
                        : 'border border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
                    )}
                  >
                    <Icon
                      className={cn(
                        'h-3.5 w-3.5 shrink-0',
                        active ? 'text-violet-400' : 'text-zinc-500'
                      )}
                    />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#09090b] text-zinc-100">
      {/* Desktop Left Sidebar (~218px compact precision target) */}
      <aside className="hidden w-[218px] shrink-0 flex-col border-r border-white/[0.08] bg-[#07080a] lg:flex">
        <div className="flex h-12 items-center gap-2.5 border-b border-white/[0.08] px-3.5">
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-violet-500/35 bg-violet-600/20 font-display text-xs font-bold text-violet-300">
            A
          </span>
          <div className="min-w-0">
            <div className="font-display truncate text-[13px] font-semibold tracking-tight text-zinc-100">
              ASIK OPS
            </div>
            <div className="truncate text-[10px] text-zinc-500">
              Morning T2 · Terminal 2
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3.5">
          {renderNavSections(false)}
        </nav>

        <div className="border-t border-white/[0.08] px-3.5 py-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="truncate font-medium text-zinc-200">{user.name}</div>
            {user.roleSlug === 'super_admin' ? (
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-violet-400" />
            ) : null}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-zinc-500">{user.email}</div>
          <div className="mt-1 truncate text-[11px] font-medium text-violet-300/90">
            {user.roleName || (user.role === 'admin' ? 'Administrator' : 'Operator')}
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-[264px] max-w-[85vw] flex-col border-r border-white/[0.08] bg-[#07080a] shadow-2xl">
            <div className="flex h-12 items-center justify-between border-b border-white/[0.08] px-3.5">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-violet-500/35 bg-violet-600/20 font-display text-xs font-bold text-violet-300">
                  A
                </span>
                <div>
                  <div className="font-display text-[13px] font-semibold text-zinc-100">
                    ASIK OPS
                  </div>
                  <div className="text-[10px] text-zinc-500">Morning T2 Shift</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation"
                className="flex h-9 w-9 items-center justify-center rounded-md text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto px-2.5 py-3.5">
              {renderNavSections(true)}
            </nav>

            <div className="space-y-2 border-t border-white/[0.08] px-3.5 py-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-medium text-zinc-200">{user.name}</div>
                  <div className="truncate text-[11px] text-violet-300/90">
                    {user.roleName || (user.role === 'admin' ? 'Administrator' : 'Operator')}
                  </div>
                </div>
                {renderSyncBadge()}
              </div>
            </div>
          </aside>
        </div>
      ) : null}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-12 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#09090b]/90 px-2.5 backdrop-blur-md sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#161920] text-zinc-300 hover:bg-white/[0.06] hover:text-zinc-100 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="hidden truncate text-[11px] font-medium text-zinc-400 md:block">
              Terminal 2 · Morning Shift (Asia/Damascus)
            </div>
          </div>

          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
            <GlobalSearchDialog />
            <NotificationBell />
            <DateSelector
              value={operationalDate}
              onChange={setOperationalDate}
            />
            <div className="hidden sm:flex items-center px-0.5">{renderSyncBadge()}</div>
            <button
              type="button"
              onClick={handleLogout}
              title="Sign Out"
              aria-label="Sign Out"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] text-xs font-medium text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 sm:w-auto sm:px-2.5 whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-3 sm:p-5 lg:p-6">
          {children}
        </main>
      </div>

      {user.mustResetPassword ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-t-2xl border border-amber-500/30 bg-[#111318] p-5 shadow-2xl sm:rounded-lg sm:p-6">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-400">
                <KeyRound className="h-4 w-4" />
              </div>
              <div>
                <h2 className="font-display text-sm font-semibold text-zinc-100 sm:text-base">
                  Password Reset Required
                </h2>
                <p className="text-xs text-zinc-400">
                  Your administrator issued temporary credentials. Set a personal password to continue.
                </p>
              </div>
            </div>
            <form onSubmit={handleMandatoryPasswordReset} className="mt-4 space-y-3">
              {resetError ? (
                <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
                  {resetError}
                </div>
              ) : null}
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Current / Temporary Password
                </label>
                <input
                  type="password"
                  required
                  value={resetCurrentPw}
                  onChange={(e) => setResetCurrentPw(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 focus:border-violet-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  New Password (min 10 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={10}
                  value={resetNewPw}
                  onChange={(e) => setResetNewPw(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 focus:border-violet-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={10}
                  value={resetConfirmPw}
                  onChange={(e) => setResetConfirmPw(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 focus:border-violet-500 focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={handleLogout}
                  className="h-9 rounded-md border border-white/[0.08] bg-[#161920] px-3 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
                >
                  Sign Out
                </button>
                <button
                  type="submit"
                  disabled={resettingPw}
                  className="h-9 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                >
                  {resettingPw ? 'Updating...' : 'Set New Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <NotificationSystem />
      <SyncQueueModal
        open={syncModalOpen}
        onClose={() => setSyncModalOpen(false)}
      />
    </div>
  );
}
