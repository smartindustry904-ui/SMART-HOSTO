import { useEffect, useState, useCallback } from 'react';
import { collection, deleteDoc, doc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { db, sanitizeData } from '../firebase';
import { belongsToTenant } from '../utils/tenant';
import {
  COLLECTION_TO_OFFLINE_TABLE,
  offlineDb,
  OfflineOutboxAction,
  OfflineOutboxRecord,
  OfflineTableName,
} from './offlineDb';

const HYDRATED_COLLECTIONS = Object.keys(COLLECTION_TO_OFFLINE_TABLE);

export interface OfflineSyncSnapshot {
  isOnline: boolean;
  pendingCount: number;
  isSyncing: boolean;
  lastSyncedAt: string | null;
}

const listeners = new Set<(snap: OfflineSyncSnapshot) => void>();
let currentSnapshot: OfflineSyncSnapshot = {
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  pendingCount: 0,
  isSyncing: false,
  lastSyncedAt: null,
};
let isFlushRunning = false;
let initializedGlobalListeners = false;

function emitSnapshot(patch?: Partial<OfflineSyncSnapshot>) {
  if (patch) {
    currentSnapshot = { ...currentSnapshot, ...patch };
  }
  listeners.forEach((fn) => fn(currentSnapshot));
}

function generateMutationUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `mut-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function refreshPendingOutboxCount(): Promise<number> {
  try {
    const count = await offlineDb.offline_outbox.count();
    emitSnapshot({ pendingCount: count });
    return count;
  } catch {
    return 0;
  }
}

/**
 * Applies a mutation immediately to local Dexie IndexedDB and enqueues it in `offline_outbox`
 * for guaranteed chronological (FIFO) idempotent replay when online.
 */
export async function enqueueOfflineMutation(params: {
  hospital_id: string;
  user_id: string;
  entity: string;
  collectionName: string;
  docId: string;
  action: OfflineOutboxAction;
  payload?: Record<string, any>;
}): Promise<string> {
  const mutation_id = generateMutationUuid();
  const nowIso = new Date().toISOString();
  const tableName: OfflineTableName | undefined = COLLECTION_TO_OFFLINE_TABLE[params.collectionName];

  // 1. Apply optimistically to local Dexie table so offline UI updates at 0ms
  if (tableName) {
    const pk = `${params.hospital_id}::${params.docId}`;
    try {
      const tbl = offlineDb.table(tableName);
      if (params.action === 'DELETE') {
        await tbl.delete(pk);
      } else {
        const existing = await tbl.get(pk);
        const mergedData =
          params.action === 'UPDATE' && existing?.data
            ? { ...existing.data, ...(params.payload || {}), id: params.docId }
            : { ...(params.payload || {}), id: params.docId };
        await tbl.put({
          pk,
          id: params.docId,
          hospital_id: params.hospital_id,
          source_collection: params.collectionName,
          updated_at: nowIso,
          data: mergedData,
        });
      }
    } catch {
      // Never block user flow on IndexedDB quota error
    }
  }

  // 2. Enqueue structured mutation in FIFO `offline_outbox`
  const record: OfflineOutboxRecord = {
    mutation_id,
    hospital_id: params.hospital_id,
    user_id: params.user_id,
    entity: params.entity,
    collectionName: params.collectionName,
    docId: params.docId,
    action: params.action,
    payload: params.payload ? { ...params.payload, _mutation_id: mutation_id } : undefined,
    status: 'PENDING',
    retries: 0,
    created_at: nowIso,
  };

  try {
    await offlineDb.offline_outbox.add(record);
    await refreshPendingOutboxCount();
  } catch {
    // Ignore storage error
  }

  // 3. If currently online, trigger immediate background flush
  if (typeof navigator !== 'undefined' && navigator.onLine) {
    flushOfflineOutbox().catch(() => {});
  }

  return mutation_id;
}

/**
 * Replays queued `offline_outbox` mutations in strict chronological FIFO order using idempotency keys.
 */
export async function flushOfflineOutbox(): Promise<{ synced: number; remaining: number }> {
  if (isFlushRunning) {
    return { synced: 0, remaining: currentSnapshot.pendingCount };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { synced: 0, remaining: currentSnapshot.pendingCount };
  }

  isFlushRunning = true;
  let synced = 0;

  try {
    const items = await offlineDb.offline_outbox.orderBy('seq').toArray();
    if (items.length === 0) {
      emitSnapshot({ isSyncing: false, pendingCount: 0 });
      return { synced: 0, remaining: 0 };
    }

    emitSnapshot({ isSyncing: true, pendingCount: items.length });

    for (const item of items) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) break;
      try {
        const ref = doc(db, item.collectionName, item.docId);
        if (item.action === 'DELETE') {
          await deleteDoc(ref);
        } else if (item.action === 'UPDATE') {
          await updateDoc(ref, sanitizeData({ ...(item.payload || {}), _mutation_id: item.mutation_id }));
        } else {
          await setDoc(
            ref,
            sanitizeData({ ...(item.payload || {}), _mutation_id: item.mutation_id }),
            { merge: true }
          );
        }
        if (item.seq !== undefined) {
          await offlineDb.offline_outbox.delete(item.seq);
        }
        synced += 1;
      } catch (err: any) {
        if (item.seq !== undefined) {
          await offlineDb.offline_outbox.update(item.seq, {
            status: 'FAILED',
            retries: (item.retries || 0) + 1,
            lastError: String(err?.message || err),
          });
        }
        // Stop FIFO replay on network failure so order is strictly preserved
        break;
      }
    }

    const remaining = await offlineDb.offline_outbox.count();
    const nowIso = new Date().toISOString();
    emitSnapshot({
      isSyncing: false,
      pendingCount: remaining,
      lastSyncedAt: synced > 0 ? nowIso : currentSnapshot.lastSyncedAt,
    });
    return { synced, remaining };
  } finally {
    isFlushRunning = false;
  }
}

/**
 * Warm Hydration & Delta Sync:
 * Mirrors all core tenant-scoped Firestore collections into local Dexie IndexedDB
 * (which simultaneously warms Firestore's own persistent IndexedDB cache).
 */
export async function hydrateTenantOfflineMirror(activeTenantId: string): Promise<void> {
  if (!activeTenantId) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const nowIso = new Date().toISOString();
  emitSnapshot({ isSyncing: true });

  try {
    // Hydrate in small parallel batches so UI stays 100% responsive
    const batchSize = 5;
    for (let i = 0; i < HYDRATED_COLLECTIONS.length; i += batchSize) {
      const slice = HYDRATED_COLLECTIONS.slice(i, i + batchSize);
      await Promise.all(
        slice.map(async (colName) => {
          const tableName = COLLECTION_TO_OFFLINE_TABLE[colName];
          if (!tableName) return;
          try {
            const snap = await getDocs(collection(db, colName));
            const rows = snap.docs
              .map((d) => {
                const raw = { id: d.id, ...(d.data() as Record<string, any>) };
                if (colName === 'hospital_users') {
                  delete raw.password;
                  delete raw.passwordHash;
                }
                return raw;
              })
              .filter((r) => belongsToTenant(r, activeTenantId))
              .map((r) => ({
                pk: `${activeTenantId}::${r.id}`,
                id: r.id,
                hospital_id: activeTenantId,
                source_collection: colName,
                updated_at: r.updatedAt || r.createdAt || nowIso,
                data: r,
              }));

            if (rows.length > 0) {
              await offlineDb.table(tableName).bulkPut(rows);
            }
          } catch {
            // Individual collection permission/network errors never crash hydration
          }
        })
      );
    }

    await offlineDb.sync_meta.put({
      key: `last_hydrate_${activeTenantId}`,
      value: nowIso,
      updated_at: nowIso,
    });

    emitSnapshot({ isSyncing: false, lastSyncedAt: nowIso });
  } catch {
    emitSnapshot({ isSyncing: false });
  }
}

/**
 * Reads cached tenant records directly from local Dexie IndexedDB when offline.
 */
export async function readOfflineTable(
  tableName: OfflineTableName,
  activeTenantId: string,
  sourceCollection?: string
): Promise<Record<string, any>[]> {
  try {
    const rows = await offlineDb
      .table(tableName)
      .where('hospital_id')
      .equals(activeTenantId)
      .toArray();
    const filtered = sourceCollection
      ? rows.filter((r) => r.source_collection === sourceCollection)
      : rows;
    return filtered.map((r) => r.data);
  } catch {
    return [];
  }
}

export function initGlobalOfflineSyncListeners(): void {
  if (initializedGlobalListeners || typeof window === 'undefined') return;
  initializedGlobalListeners = true;

  const handleOnline = () => {
    emitSnapshot({ isOnline: true });
    flushOfflineOutbox().catch(() => {});
  };
  const handleOffline = () => {
    emitSnapshot({ isOnline: false, isSyncing: false });
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  refreshPendingOutboxCount().catch(() => {});
}

export function useOfflineSyncStatus() {
  const [snap, setSnap] = useState<OfflineSyncSnapshot>(currentSnapshot);

  useEffect(() => {
    initGlobalOfflineSyncListeners();
    listeners.add(setSnap);
    setSnap(currentSnapshot);
    refreshPendingOutboxCount().catch(() => {});
    return () => {
      listeners.delete(setSnap);
    };
  }, []);

  const triggerSyncNow = useCallback(() => {
    return flushOfflineOutbox();
  }, []);

  return { ...snap, triggerSyncNow };
}
