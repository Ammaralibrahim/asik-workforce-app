'use client';

import { create } from 'zustand';
import { getDamascusToday } from '@/lib/timezone';
import type { SyncStatus, UserSession } from '@/types/domain';
import {
  listSyncMutations,
  PendingSyncMutation,
  removeSyncMutation,
  updateSyncMutation,
} from '@/lib/offline/indexeddb';

export interface AppNotification {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  title: string;
  message?: string;
}

interface AppStoreState {
  operationalDate: string;
  setOperationalDate: (date: string) => void;

  user: UserSession | null;
  setUser: (user: UserSession | null) => void;
  permissions: string[];
  setPermissions: (permissions: string[]) => void;

  isOnline: boolean;
  setIsOnline: (online: boolean) => void;

  syncStatus: SyncStatus;
  setSyncStatus: (status: SyncStatus) => void;

  pendingQueue: PendingSyncMutation[];
  refreshQueue: () => Promise<void>;
  flushSyncQueue: () => Promise<{ synced: number; conflicts: number; failed: number }>;
  resolveMutationDiscard: (id: string) => Promise<void>;
  resolveMutationForceOverwrite: (id: string) => Promise<boolean>;

  notifications: AppNotification[];
  notify: (n: Omit<AppNotification, 'id'>) => void;
  dismissNotification: (id: string) => void;
}

export const useAppStore = create<AppStoreState>((set, get) => ({
  operationalDate: getDamascusToday(),
  setOperationalDate: (date) => set({ operationalDate: date }),

  user: null,
  setUser: (user) =>
    set((state) => ({
      user,
      permissions: user ? state.permissions : [],
    })),
  permissions: [],
  setPermissions: (permissions) => set({ permissions }),

  isOnline: true,
  setIsOnline: (online) => set({ isOnline: online }),

  syncStatus: 'saved',
  setSyncStatus: (syncStatus) => set({ syncStatus }),

  pendingQueue: [],
  refreshQueue: async () => {
    const list = await listSyncMutations();
    const hasConflict = list.some((m) => m.status === 'conflict');
    const hasFailed = list.some((m) => m.status === 'failed');
    const hasPending = list.some((m) => m.status === 'pending');

    let nextStatus: SyncStatus = get().syncStatus;
    if (hasConflict) nextStatus = 'sync_conflict';
    else if (hasPending) nextStatus = 'sync_pending';
    else if (hasFailed) nextStatus = 'save_failed';
    else if (list.length === 0 && get().syncStatus !== 'offline_draft') {
      nextStatus = 'saved';
    }

    set({ pendingQueue: list, syncStatus: nextStatus });
  },

  flushSyncQueue: async () => {
    const queue = await listSyncMutations();
    if (queue.length === 0) {
      await get().refreshQueue();
      return { synced: 0, conflicts: 0, failed: 0 };
    }

    set({ syncStatus: 'saving' });
    let synced = 0;
    let conflicts = 0;
    let failed = 0;

    for (const item of queue) {
      if (item.status === 'conflict') {
        conflicts++;
        continue;
      }
      try {
        const res = await fetch(item.endpoint, {
          method: item.method,
          credentials: 'include',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'ASIK-Client',
          },
          body: JSON.stringify(item.body),
        });
        const json = await res.json().catch(() => ({}));
        if (res.ok && json.ok !== false) {
          await removeSyncMutation(item.id);
          synced++;
        } else if (res.status === 401) {
          await updateSyncMutation({
            ...item,
            status: 'pending',
            errorMessage: json.error || 'Authentication required to finish syncing.',
          });
          failed++;
        } else if (res.status === 409 && json.code === 'SYNC_CONFLICT') {
          await updateSyncMutation({
            ...item,
            status: 'conflict',
            errorMessage: json.error || 'Server record changed since draft was saved.',
          });
          conflicts++;
        } else {
          await updateSyncMutation({
            ...item,
            status: 'failed',
            errorMessage: json.error || `Server rejected request (${res.status})`,
          });
          failed++;
        }
      } catch {
        await updateSyncMutation({
          ...item,
          status: 'pending',
          errorMessage: 'Network unreachable.',
        });
        failed++;
      }
    }

    await get().refreshQueue();
    if (synced > 0) {
      get().notify({
        type: 'success',
        title: 'Offline changes synchronized',
        message: `${synced} queued update(s) persisted to MongoDB.`,
      });
    }
    if (conflicts > 0) {
      get().notify({
        type: 'warning',
        title: 'Sync conflict detected',
        message: `${conflicts} offline draft(s) require explicit conflict resolution.`,
      });
    }
    return { synced, conflicts, failed };
  },

  resolveMutationDiscard: async (id) => {
    await removeSyncMutation(id);
    await get().refreshQueue();
  },

  resolveMutationForceOverwrite: async (id) => {
    const item = get().pendingQueue.find((m) => m.id === id);
    if (!item) return false;
    const bodyWithoutVersion = { ...item.body };
    delete bodyWithoutVersion.expectedVersion;

    try {
      const res = await fetch(item.endpoint, {
        method: item.method,
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ASIK-Client',
        },
        body: JSON.stringify(bodyWithoutVersion),
      });
      if (res.ok) {
        await removeSyncMutation(id);
        await get().refreshQueue();
        get().notify({
          type: 'success',
          title: 'Conflict resolved',
          message: `${item.entityLabel} saved to server.`,
        });
        return true;
      }
    } catch {
      // handled below
    }
    get().notify({
      type: 'error',
      title: 'Overwrite failed',
      message: 'Could not force save while offline or server error.',
    });
    return false;
  },

  notifications: [],
  notify: (n) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({
      notifications: [...state.notifications.slice(-4), { ...n, id }],
    }));
    setTimeout(() => {
      set((state) => ({
        notifications: state.notifications.filter((item) => item.id !== id),
      }));
    }, 5500);
  },
  dismissNotification: (id) =>
    set((state) => ({
      notifications: state.notifications.filter((n) => n.id !== id),
    })),
}));
