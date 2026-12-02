import type { AppSettings, ColumnDef, MachineRecord, StatusDef } from '../types';

const DB_NAME = 'RCGMachineManagerDB';
const DB_VERSION = 1;
const STORE_NAME = 'state';

export interface CachedWorkspaceState {
  machines: MachineRecord[];
  columns: ColumnDef[];
  statuses: StatusDef[];
  settings: AppSettings;
  pendingSync: boolean;
  lastSyncedAt?: string;
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export async function loadCachedState(): Promise<Partial<CachedWorkspaceState> | null> {
  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get('workspace');
      req.onsuccess = () => resolve((req.result as Partial<CachedWorkspaceState>) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveCachedState(state: CachedWorkspaceState): Promise<void> {
  const db = await openDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(state, 'workspace');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
