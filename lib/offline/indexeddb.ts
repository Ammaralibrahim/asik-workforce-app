import { openDB, IDBPDatabase } from 'idb';

const DB_NAME = 'asik-t2-offline-db';
const DB_VERSION = 1;

export interface OfflineDraftRecord {
  id: string; // e.g., "whatsapp:2026-12-13" or "machinery-form:2026-12-13"
  module: 'attendance' | 'machinery' | 'distribution';
  operationalDate: string;
  payload: Record<string, unknown>;
  updatedAt: string;
}

export interface PendingSyncMutation {
  id: string;
  endpoint: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  body: Record<string, unknown>;
  entityLabel: string;
  operationalDate: string;
  baseVersion?: number;
  status: 'pending' | 'conflict' | 'failed';
  errorMessage?: string;
  createdAt: string;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

async function getDb(): Promise<IDBPDatabase | null> {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    if (typeof indexedDB === 'undefined') {
      return null;
    }
    if (!dbPromise) {
      dbPromise = openDB(DB_NAME, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('drafts')) {
            db.createObjectStore('drafts', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('syncQueue')) {
            db.createObjectStore('syncQueue', { keyPath: 'id' });
          }
        },
      }).catch(() => {
        dbPromise = null;
        throw new Error('IndexedDB unavailable');
      });
    }
    return await dbPromise;
  } catch {
    return null;
  }
}

export async function saveOfflineDraft(draft: OfflineDraftRecord): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.put('drafts', draft);
}

export async function getOfflineDraft(
  id: string
): Promise<OfflineDraftRecord | undefined> {
  const db = await getDb();
  if (!db) return undefined;
  return db.get('drafts', id);
}

export async function deleteOfflineDraft(id: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.delete('drafts', id);
}

export async function enqueueSyncMutation(
  mutation: PendingSyncMutation
): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.put('syncQueue', mutation);
}

export async function listSyncMutations(): Promise<PendingSyncMutation[]> {
  const db = await getDb();
  if (!db) return [];
  return db.getAll('syncQueue');
}

export async function updateSyncMutation(
  mutation: PendingSyncMutation
): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.put('syncQueue', mutation);
}

export async function removeSyncMutation(id: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.delete('syncQueue', id);
}
