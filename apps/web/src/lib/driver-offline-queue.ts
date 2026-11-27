// ============================================================================
// Driver PWA IndexedDB Offline Telemetry Queue (Desert Dead-Zone Storage)
// ============================================================================

export interface OfflineQueueEvent {
  clientEventId: string;
  rideId?: string;
  seqNumber: number;
  eventType: 'GPS_BREADCRUMB' | 'STATUS_TRANSITION';
  lat: number;
  lng: number;
  corridorLabel: string;
  offlineQueued: boolean;
  recordedAtIso: string;
  payload?: {
    newStatus?: 'DRIVER_ARRIVED' | 'IN_PROGRESS' | 'COMPLETED';
  };
}

const DB_NAME = 'redsea_driver_outbox';
const STORE_NAME = 'telemetry_events';
const DB_VERSION = 1;

function openOutboxDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'clientEventId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueOfflineEvent(
  event: OfflineQueueEvent
): Promise<void> {
  try {
    const db = await openOutboxDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(event);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Graceful no-op in SSR or restricted privacy modes
  }
}

export async function readOfflineOutbox(): Promise<OfflineQueueEvent[]> {
  try {
    const db = await openOutboxDb();
    const rows = await new Promise<OfflineQueueEvent[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as OfflineQueueEvent[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows.sort((a, b) => a.seqNumber - b.seqNumber);
  } catch {
    return [];
  }
}

export async function clearOfflineOutbox(ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    const db = await openOutboxDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of ids) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // No-op
  }
}
