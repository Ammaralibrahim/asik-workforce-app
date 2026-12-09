import { apiRequest, ClientApiError } from './api.ts';

export interface OfflineQueuedWrite {
  id: string;
  path: string;
  method: 'POST' | 'PATCH';
  body: Record<string, unknown>;
  label: string;
  createdAt: string;
}

export interface OfflineConflict {
  item: OfflineQueuedWrite;
  message: string;
  cause: string;
  serverRecord?: Record<string, unknown>;
}

const DB_NAME = 'asik_workforce_offline';
const STORE_NAME = 'write_queue';
const FALLBACK_KEY = 'asik_offline_fallback_queue';

function hasIndexedDB(): boolean {
  return typeof window !== 'undefined' && 'indexedDB' in window;
}

function openQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listQueuedWrites(): Promise<OfflineQueuedWrite[]> {
  if (!hasIndexedDB()) {
    try {
      return JSON.parse(localStorage.getItem(FALLBACK_KEY) ?? '[]');
    } catch {
      return [];
    }
  }
  try {
    const db = await openQueueDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as OfflineQueuedWrite[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function enqueueWrite(write: Omit<OfflineQueuedWrite, 'id' | 'createdAt'>): Promise<OfflineQueuedWrite> {
  const item: OfflineQueuedWrite = {
    ...write,
    id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
    createdAt: new Date().toISOString(),
  };

  if (!hasIndexedDB()) {
    const all = await listQueuedWrites();
    all.push(item);
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(all));
    return item;
  }

  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const all = await listQueuedWrites();
    all.push(item);
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(all));
  }
  return item;
}

export async function removeQueuedWrite(id: string): Promise<void> {
  if (!hasIndexedDB()) {
    const all = (await listQueuedWrites()).filter((x) => x.id !== id);
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(all));
    return;
  }
  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function flushOfflineQueue(): Promise<{
  synced: number;
  conflicts: OfflineConflict[];
  remaining: number;
}> {
  const items = await listQueuedWrites();
  let synced = 0;
  const conflicts: OfflineConflict[] = [];

  for (const item of items) {
    try {
      await apiRequest(item.path, { method: item.method, body: item.body });
      await removeQueuedWrite(item.id);
      synced += 1;
    } catch (err) {
      if (err instanceof ClientApiError && err.payload.code === 'CONFLICT') {
        conflicts.push({
          item,
          message: err.payload.message,
          cause: err.payload.cause,
          serverRecord: err.payload.currentRecord as Record<string, unknown> | undefined,
        });
      } else {
        // Network still offline or transient server error
        break;
      }
    }
  }

  const remaining = (await listQueuedWrites()).length;
  return { synced, conflicts, remaining };
}
