'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard,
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
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/stores/app-store';
import { apiFetch } from '@/lib/client-api';
import { DateSelector, NotificationSystem } from '@/components/ui/OperationalControls';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { SyncQueueModal } from './SyncQueueModal';
import type { UserSession } from '@/types/domain';

const NAV_ITEMS = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/attendance', label: 'Attendance', icon: ClipboardCheck },
  { href: '/distribution', label: 'Distribution', icon: UsersRound },
  { href: '/workers', label: 'Workers', icon: HardHat },
  { href: '/machinery', label: 'Machinery', icon: Truck },
  { href: '/reports', label: 'Reports', icon: FileSpreadsheet },
  { href: '/activity-log', label: 'Activity Log', icon: History },
  { href: '/settings', label: 'Settings', icon: Settings },
];

interface SessionResponse {
  authenticated: boolean;
  user: UserSession | null;
  requiresSetup: boolean;
  dbConfigured: boolean;
  dbConnected: boolean;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const queryClient = useQueryClient();

  const operationalDate = useAppStore((s) => s.operationalDate);
  const setOperationalDate = useAppStore((s) => s.setOperationalDate);
  const user = useAppStore((s) => s.user);
  const setUser = useAppStore((s) => s.setUser);
  const isOnline = useAppStore((s) => s.isOnline);
  const setIsOnline = useAppStore((s) => s.setIsOnline);
  const syncStatus = useAppStore((s) => s.syncStatus);
  const pendingQueue = useAppStore((s) => s.pendingQueue);
  const refreshQueue = useAppStore((s) => s.refreshQueue);
  const flushSyncQueue = useAppStore((s) => s.flushSyncQueue);

  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authMeta, setAuthMeta] = useState<SessionResponse>({
    authenticated: false,
    user: null,
    requiresSetup: false,
    dbConfigured: true,
    dbConnected: true,
  });
  const [dbError, setDbError] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);

  const loadSession = useCallback(async () => {
    setCheckingAuth(true);
    setDbError(null);
    try {
      const res = await apiFetch<SessionResponse>('/api/auth/session', {
        timeoutMs: 12000,
        cache: 'no-store',
      });
      if (res.data) {
        setAuthMeta(res.data);
        setUser(res.data.user);
      } else if (!res.ok) {
        setDbError(res.error || 'Unable to verify server session.');
        setAuthMeta({
          authenticated: false,
          user: null,
          requiresSetup: false,
          dbConfigured: true,
          dbConnected: false,
        });
      }
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'Server session request timed out. Please retry.'
          : 'Unable to reach the workspace server. Please retry.';
      setDbError(message);
      setAuthMeta({
        authenticated: false,
        user: null,
        requiresSetup: false,
        dbConfigured: true,
        dbConnected: false,
      });
    } finally {
      setCheckingAuth(false);
    }
  }, [setUser]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadSession();
      void refreshQueue().catch(() => undefined);
    }, 0);
    return () => clearTimeout(t);
  }, [loadSession, refreshQueue]);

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
    setAuthMeta((prev) => ({ ...prev, authenticated: false, user: null }));
  };

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#09090b]">
        <div className="flex items-center gap-2.5 text-sm text-zinc-400">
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
        onAuthenticated={(authenticatedUser) => {
          queryClient.clear();
          setUser(authenticatedUser);
          setAuthMeta({
            authenticated: true,
            user: authenticatedUser,
            requiresSetup: false,
            dbConfigured: true,
            dbConnected: true,
          });
        }}
        onRetryHealth={loadSession}
      />
    );
  }

  const renderSyncBadge = () => {
    if (!isOnline) {
      return (
        <button
          type="button"
          onClick={() => setSyncModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300 whitespace-nowrap hover:bg-amber-500/15"
        >
          <WifiOff className="h-3.5 w-3.5" />
          <span>Offline Draft</span>
        </button>
      );
    }

    if (syncStatus === 'saving') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300 whitespace-nowrap">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
          <span>Saving...</span>
        </span>
      );
    }

    if (syncStatus === 'sync_conflict' || syncStatus === 'save_failed') {
      return (
        <button
          type="button"
          onClick={() => setSyncModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 whitespace-nowrap hover:bg-rose-500/15"
        >
          <AlertTriangle className="h-3.5 w-3.5" />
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
          className="inline-flex items-center gap-1.5 rounded-md border border-violet-500/30 bg-violet-500/10 px-2.5 py-1 text-xs font-medium text-violet-300 whitespace-nowrap hover:bg-violet-500/15"
        >
          <CloudOff className="h-3.5 w-3.5" />
          <span>Sync Pending ({pendingQueue.length})</span>
        </button>
      );
    }

    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
        <Check className="h-3.5 w-3.5" />
        <span>Synced</span>
      </span>
    );
  };

  return (
    <div className="flex min-h-screen bg-[#09090b] text-zinc-100">
      {/* Desktop Left Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-white/[0.08] bg-[#07080a] lg:flex">
        <div className="border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-violet-600/20 text-xs font-bold text-violet-300 border border-violet-500/30">
              A
            </span>
            <span className="font-display text-sm font-semibold tracking-tight text-zinc-100">
              ASIK Operations
            </span>
          </div>
          <div className="mt-1 text-[11px] text-zinc-500">
            Morning T2 · Damascus Airport
          </div>
        </div>

        <nav className="flex-1 space-y-0.5 p-2.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === '/'
                ? pathname === '/'
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false}
                className={cn(
                  'flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px] font-medium transition-colors whitespace-nowrap',
                  active
                    ? 'bg-violet-500/15 text-violet-200 border border-violet-500/25'
                    : 'border border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
                )}
              >
                <Icon
                  className={cn(
                    'h-4 w-4 shrink-0',
                    active ? 'text-violet-400' : 'text-zinc-500'
                  )}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.08] p-4 text-xs">
          <div className="font-medium text-zinc-200 truncate">{user.name}</div>
          <div className="mt-0.5 text-[11px] text-zinc-500 truncate">{user.email}</div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-64 flex-col border-r border-white/[0.08] bg-[#07080a] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-4">
              <div>
                <div className="font-display text-sm font-semibold text-zinc-100">
                  ASIK Operations
                </div>
                <div className="text-[11px] text-zinc-500">Morning T2 Shift</div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-md p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-0.5 p-2.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active =
                  item.href === '/'
                    ? pathname === '/'
                    : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={false}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      'flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm font-medium transition-colors',
                      active
                        ? 'bg-violet-500/15 text-violet-200 border border-violet-500/25'
                        : 'border border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
                    )}
                  >
                    <Icon
                      className={cn(
                        'h-4 w-4 shrink-0',
                        active ? 'text-violet-400' : 'text-zinc-500'
                      )}
                    />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </aside>
        </div>
      ) : null}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-white/[0.08] bg-[#09090b]/85 px-4 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="rounded-md p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="hidden text-xs font-medium text-zinc-400 sm:block whitespace-nowrap">
              Terminal 2 · Morning Shift (Asia/Damascus)
            </div>
          </div>

          <div className="flex items-center gap-3">
            <DateSelector
              value={operationalDate}
              onChange={setOperationalDate}
            />
            <div className="hidden sm:block">{renderSyncBadge()}</div>
            <button
              type="button"
              onClick={handleLogout}
              title="Sign Out"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] hover:text-zinc-100 whitespace-nowrap shrink-0 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6 lg:p-7">
          {children}
        </main>
      </div>

      <NotificationSystem />
      <SyncQueueModal
        open={syncModalOpen}
        onClose={() => setSyncModalOpen(false)}
      />
    </div>
  );
}
