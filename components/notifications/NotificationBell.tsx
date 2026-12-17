'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Check,
  CheckCheck,
  Loader2,
  AlertTriangle,
  AlertCircle,
  Info,
  RotateCw,
  X,
  ArrowUpRight,
} from 'lucide-react';
import { apiFetch, classifyErrorPresentation, throwApiError } from '@/lib/client-api';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { formatDateTimeDamascus } from '@/lib/timezone';
import { useAppStore } from '@/stores/app-store';
import { cn } from '@/lib/utils';
import type { ActivityNotificationDTO } from '@/types/domain';

interface NotificationsResponse {
  notifications: ActivityNotificationDTO[];
  unreadCount: number;
  categoryCounts: Record<string, number>;
  lastSyncedAt: string | null;
}

const CATEGORY_TABS = [
  { key: 'all', label: 'All' },
  { key: 'machinery', label: 'Machinery' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'distribution', label: 'Distribution' },
  { key: 'timesheets', label: 'Timesheets' },
  { key: 'system', label: 'System' },
] as const;

export function NotificationBell() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const operationalDate = useAppStore((s) => s.operationalDate);
  const setOperationalDate = useAppStore((s) => s.setOperationalDate);
  const notify = useAppStore((s) => s.notify);

  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<string>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [forceSyncFlag, setForceSyncFlag] = useState(false);
  const [mutatingId, setMutatingId] = useState<string | null>(null);

  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const notifQuery = useQuery({
    queryKey: ['notifications', operationalDate, category, unreadOnly],
    staleTime: CACHE_POLICY.notifications.staleTime,
    gcTime: CACHE_POLICY.notifications.gcTime,
    refetchInterval: () =>
      typeof document !== 'undefined' && document.visibilityState === 'visible'
        ? 60_000
        : false,
    queryFn: async () => {
      const qs = new URLSearchParams({
        date: operationalDate,
        category,
        unreadOnly: String(unreadOnly),
        limit: '30',
        ...(forceSyncFlag ? { forceSync: '1' } : {}),
      });
      if (forceSyncFlag) {
        setForceSyncFlag(false);
      }
      const res = await apiFetch<NotificationsResponse>(
        `/api/notifications?${qs.toString()}`
      );
      if (!res.ok || !res.data) {
        throwApiError(res, 'Failed to load activity notifications.');
      }
      return res.data;
    },
  });

  const markAllMutation = useMutation({
    mutationFn: async () => {
      const res = await apiFetch<{ modifiedCount: number }>(
        '/api/notifications/mark-all-read',
        {
          method: 'POST',
          body: JSON.stringify({ category }),
        }
      );
      if (!res.ok) throwApiError(res, 'Could not mark notifications as read.');
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      notify({
        type: 'error',
        title: 'Notification update failed',
        message: err instanceof Error ? err.message : undefined,
      });
    },
  });

  const patchNotification = async (
    id: string,
    payload: { isRead?: boolean; isDismissed?: boolean }
  ) => {
    if (mutatingId) return;
    setMutatingId(id);
    try {
      const res = await apiFetch<{ notification: ActivityNotificationDTO }>(
        `/api/notifications/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      );
      if (!res.ok) {
        notify({
          type: 'error',
          title: 'Could not update notification',
          message: res.error,
        });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    } finally {
      setMutatingId(null);
    }
  };

  const handleOpenNotification = async (n: ActivityNotificationDTO) => {
    if (!n.isRead && !mutatingId) {
      void patchNotification(n._id, { isRead: true });
    }
    if (n.operationalDate) {
      setOperationalDate(n.operationalDate);
    }
    setOpen(false);
    router.push(n.actionHref);
  };

  const handleManualRefresh = () => {
    setForceSyncFlag(true);
    void notifQuery.refetch();
  };

  const unreadCount = notifQuery.data?.unreadCount ?? 0;
  const items = notifQuery.data?.notifications ?? [];
  const errInfo = notifQuery.isError
    ? classifyErrorPresentation(
        notifQuery.error,
        'Notifications unavailable',
        'Could not load operational notifications.'
      )
    : null;

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        aria-label={`Activity notifications (${unreadCount} unread)`}
        className={cn(
          'relative inline-flex h-8 items-center justify-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors',
          open
            ? 'border-violet-500/45 bg-violet-500/15 text-violet-200'
            : 'border-white/[0.08] bg-[#161920] text-zinc-300 hover:border-white/[0.16] hover:bg-white/[0.05] hover:text-zinc-100'
        )}
      >
        <Bell className="h-3.5 w-3.5" />
        {unreadCount > 0 ? (
          <span className="font-mono-tabular inline-flex min-w-[17px] items-center justify-center rounded bg-violet-600 px-1 py-0.5 text-[10px] font-semibold leading-none text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="fixed inset-x-2.5 top-[52px] z-50 flex max-w-[420px] flex-col overflow-hidden rounded-lg border border-white/[0.1] bg-[#111318] shadow-2xl sm:inset-x-auto sm:absolute sm:right-0 sm:top-full sm:mt-1.5 sm:w-[410px]">
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-3.5 py-2.5 sm:px-4">
            <div>
              <h3 className="font-display text-xs font-semibold text-zinc-100 sm:text-sm">
                Activity Notifications
              </h3>
              <p className="text-[11px] text-zinc-500">
                <span className="font-mono-tabular text-zinc-300">{unreadCount}</span> unread · Alerts for {operationalDate}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={notifQuery.isFetching}
                onClick={handleManualRefresh}
                title="Sync and refresh notifications"
                className="rounded-md border border-white/[0.08] bg-[#161920] p-1.5 text-zinc-400 hover:text-zinc-100 disabled:opacity-50"
              >
                <RotateCw
                  className={cn(
                    'h-3.5 w-3.5',
                    notifQuery.isFetching && 'animate-spin text-violet-400'
                  )}
                />
              </button>
              <button
                type="button"
                disabled={markAllMutation.isPending || unreadCount === 0}
                onClick={() => markAllMutation.mutate()}
                className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2 py-1 text-[11px] font-medium text-zinc-300 hover:border-white/[0.16] hover:text-zinc-100 disabled:opacity-45 whitespace-nowrap"
              >
                {markAllMutation.isPending ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <CheckCheck className="h-3 w-3 text-emerald-400" />
                )}
                <span>Mark all read</span>
              </button>
            </div>
          </div>

          {/* Filter Strip */}
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0c0e12] px-3 py-2">
            <div className="flex items-center gap-1 overflow-x-auto">
              {CATEGORY_TABS.map((tab) => {
                const active = category === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setCategory(tab.key)}
                    className={cn(
                      'rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors',
                      active
                        ? 'bg-violet-500/20 text-violet-200 border border-violet-500/35'
                        : 'border border-transparent text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200'
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setUnreadOnly((p) => !p)}
              className={cn(
                'shrink-0 rounded border px-2 py-1 text-[11px] font-medium whitespace-nowrap',
                unreadOnly
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                  : 'border-white/[0.08] bg-[#161920] text-zinc-400 hover:text-zinc-200'
              )}
            >
              Unread
            </button>
          </div>

          {/* Notifications List */}
          <div className="max-h-[420px] overflow-y-auto p-2.5">
            {notifQuery.isLoading ? (
              <div className="space-y-2 py-2">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-16 animate-pulse rounded-md border border-white/[0.05] bg-[#161920]"
                  />
                ))}
              </div>
            ) : errInfo ? (
              <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-xs">
                <div className="font-semibold text-rose-200">{errInfo.title}</div>
                <p className="mt-0.5 text-rose-300/90">{errInfo.message}</p>
                <button
                  type="button"
                  onClick={handleManualRefresh}
                  className="mt-2 inline-flex items-center gap-1 rounded border border-rose-400/30 bg-rose-500/15 px-2.5 py-1 font-medium text-rose-200 hover:bg-rose-500/25"
                >
                  <RotateCw className="h-3 w-3" />
                  Retry
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-xs font-medium text-zinc-300">
                  All caught up
                </p>
                <p className="mt-1 text-[11px] text-zinc-500">
                  No active operational alerts or pending reviews in this view.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                {items.map((n) => {
                  const PriorityIcon =
                    n.priority === 'high'
                      ? AlertCircle
                      : n.priority === 'medium'
                        ? AlertTriangle
                        : Info;
                  const busy = mutatingId === n._id;
                  return (
                    <div
                      key={n._id}
                      className={cn(
                        'rounded-md border p-3 transition-colors',
                        n.isRead
                          ? 'border-white/[0.06] bg-[#14171e]/60'
                          : 'border-violet-500/30 bg-[#161920]'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => void handleOpenNotification(n)}
                          className="group min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5 text-[11px]">
                            <PriorityIcon
                              className={cn(
                                'h-3.5 w-3.5 shrink-0',
                                n.priority === 'high'
                                  ? 'text-rose-400'
                                  : n.priority === 'medium'
                                    ? 'text-amber-400'
                                    : 'text-zinc-400'
                              )}
                            />
                            <span
                              className={cn(
                                'font-semibold uppercase tracking-wide',
                                n.priority === 'high'
                                  ? 'text-rose-300'
                                  : n.priority === 'medium'
                                    ? 'text-amber-300'
                                    : 'text-zinc-400'
                              )}
                            >
                              {n.priority}
                            </span>
                            <span className="text-zinc-600">·</span>
                            <span className="capitalize text-zinc-400">
                              {n.category}
                            </span>
                            {!n.isRead ? (
                              <>
                                <span className="text-zinc-600">·</span>
                                <span className="font-semibold text-violet-300">
                                  Unread
                                </span>
                              </>
                            ) : null}
                          </div>
                          <div
                            dir="auto"
                            className="mt-1 flex items-center gap-1 text-xs font-semibold text-zinc-100 group-hover:text-violet-200"
                          >
                            <span className="truncate">{n.title}</span>
                            <ArrowUpRight className="h-3 w-3 shrink-0 text-zinc-500 group-hover:text-violet-300" />
                          </div>
                          <p
                            dir="auto"
                            className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-zinc-400"
                          >
                            {n.description}
                          </p>
                          {n.relatedRecordMissing ? (
                            <div className="mt-1 text-[11px] font-medium text-amber-300">
                              Referenced record was removed — click to review date on Calendar
                            </div>
                          ) : null}
                          <div className="font-mono-tabular mt-1.5 text-[10px] text-zinc-500">
                            {n.operationalDate ? `${n.operationalDate} · ` : ''}
                            {formatDateTimeDamascus(n.createdAt)}
                          </div>
                        </button>

                        <div className="flex shrink-0 flex-col gap-1">
                          {!n.isRead ? (
                            <button
                              type="button"
                              disabled={Boolean(mutatingId)}
                              onClick={() =>
                                void patchNotification(n._id, { isRead: true })
                              }
                              title="Mark as read"
                              className="rounded p-1 text-zinc-400 hover:bg-white/[0.07] hover:text-emerald-300 disabled:opacity-45"
                            >
                              {busy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Check className="h-3.5 w-3.5" />
                              )}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={Boolean(mutatingId)}
                            onClick={() =>
                              void patchNotification(n._id, { isDismissed: true })
                            }
                            title="Dismiss notification"
                            className="rounded p-1 text-zinc-500 hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-45"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
