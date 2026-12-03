/**
 * LifeTrack — Offline-First Sync Queue & Optional Supabase Cloud Sync
 *
 * Core Invariants:
 * 1. IndexedDB is ALWAYS the primary working database.
 * 2. Offline changes enqueue safely in IndexedDB (`syncQueue`) and coalesce per entity.
 * 3. Failed network syncs never delete or corrupt local user data.
 * 4. Logout clears auth tokens only — local tasks, habits, and planner remain intact.
 * 5. Conflict resolution uses Last-Write-Wins (`updatedAt`) + Habit date-set union merge.
 */

import {
  STORES,
  createAutoLocalBackup,
  deleteRecord,
  getAllRecords,
  putRecord,
  subscribeLocalWrites
} from './database.js';
import { getCloudConfig } from './config.js';
import { loadSettings, saveSettings } from './settings.js';
import { showToast } from './utils.js';

const AUTH_SESSION_KEY = 'lifetrack_cloud_auth_v1';
const REMOTE_TABLE = 'lifetrack_records';

/**
 * Pure helper: derives a deterministic queue key per (entityType, entityId)
 * so rapid offline edits coalesce into one latest pending sync item without duplicates.
 * @param {string} entityType
 * @param {string} entityId
 * @returns {string}
 */
export function buildSyncQueueId(entityType, entityId) {
  return `${entityType}:${entityId}`;
}

/**
 * Pure helper: builds or updates a coalesced sync queue entry.
 * @param {object|null} existingEntry
 * @param {{ entityType: string, entityId: string, operation: 'put'|'delete', payload: object, nowMs?: number }} change
 * @returns {object}
 */
export function buildCoalescedQueueItem(existingEntry, { entityType, entityId, operation, payload, nowMs = Date.now() }) {
  const queueId = buildSyncQueueId(entityType, entityId);
  return {
    queueId,
    entityType,
    entityId,
    operation,
    payload: operation === 'delete'
      ? { id: entityId, deletedAt: nowMs, updatedAt: nowMs }
      : { ...payload, updatedAt: payload.updatedAt || nowMs },
    createdAt: existingEntry ? existingEntry.createdAt : nowMs,
    updatedAt: nowMs,
    retries: 0,
    lastError: null
  };
}

/**
 * Pure conflict resolution algorithm between a local IndexedDB record and a remote cloud row.
 * Strategy:
 * - Soft-delete tombstones (`deletedAt`) win if newer than the non-deleted version's `updatedAt`.
 * - For Habits, `completedDates` are merged via set union so offline check-ins from two devices are never lost.
 * - Otherwise, the record with the newer `updatedAt` timestamp wins (Last-Write-Wins).
 *
 * @param {object|null} localRecord
 * @param {object} remoteRow - { entity_id, payload, updated_at, deleted_at }
 * @param {string} entityType
 * @returns {{ action: 'keep_local'|'apply_remote'|'delete_local', mergedRecord?: object }}
 */
export function resolveRecordConflict(localRecord, remoteRow, entityType) {
  const remoteUpdated = Number(remoteRow.updated_at || remoteRow.payload?.updatedAt || 0);
  const remoteDeleted = remoteRow.deleted_at ? Number(remoteRow.deleted_at) : null;
  const remotePayload = remoteRow.payload || {};

  if (!localRecord) {
    if (remoteDeleted) {
      return { action: 'keep_local' }; // Already absent locally
    }
    return { action: 'apply_remote', mergedRecord: { ...remotePayload, updatedAt: remoteUpdated } };
  }

  const localUpdated = Number(localRecord.updatedAt || localRecord.createdAt || 0);

  if (remoteDeleted && remoteDeleted >= localUpdated) {
    return { action: 'delete_local' };
  }

  // Smart union merge for Habits so offline streaks on laptop & phone combine safely
  if (entityType === STORES.HABITS && !remoteDeleted) {
    const localDates = Array.isArray(localRecord.completedDates) ? localRecord.completedDates : [];
    const remoteDates = Array.isArray(remotePayload.completedDates) ? remotePayload.completedDates : [];
    const unionDates = Array.from(new Set([...localDates, ...remoteDates])).sort();

    const winner = remoteUpdated > localUpdated ? remotePayload : localRecord;
    const mergedRecord = {
      ...winner,
      completedDates: unionDates,
      updatedAt: Math.max(localUpdated, remoteUpdated)
    };
    return { action: 'apply_remote', mergedRecord };
  }

  if (remoteUpdated > localUpdated) {
    return {
      action: 'apply_remote',
      mergedRecord: { ...remotePayload, updatedAt: remoteUpdated }
    };
  }

  return { action: 'keep_local' };
}

/* ==========================================================================
   Session Storage Helpers (Auth Tokens Only — Never User Productivity Data)
   ========================================================================== */

export function getAuthSession() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.accessToken || !parsed.user?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveAuthSession(session) {
  if (typeof localStorage === 'undefined') return;
  if (!session) {
    localStorage.removeItem(AUTH_SESSION_KEY);
  } else {
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
  }
}

/* ==========================================================================
   Sync Engine
   ========================================================================== */

export function createSyncEngine({ onSyncStateChanged }) {
  let isSyncing = false;
  let lastErrorMessage = '';

  function getEntityKey(storeName, record) {
    return storeName === STORES.PLANNER ? record.date : record.id;
  }

  // Enqueue every local write automatically
  subscribeLocalWrites(async ({ storeName, record, operation }) => {
    const entityId = getEntityKey(storeName, record);
    if (!entityId) return;
    const queueId = buildSyncQueueId(storeName, entityId);
    const existingList = await getAllRecords(STORES.SYNC_QUEUE).catch(() => []);
    const existing = existingList.find((q) => q.queueId === queueId) || null;
    const item = buildCoalescedQueueItem(existing, {
      entityType: storeName,
      entityId,
      operation,
      payload: record
    });
    await putRecord(STORES.SYNC_QUEUE, item, { skipSyncNotify: true }).catch(() => {});
    onSyncStateChanged?.();
  });

  async function getStatus() {
    const cfg = getCloudConfig();
    const session = getAuthSession();
    const queue = await getAllRecords(STORES.SYNC_QUEUE).catch(() => []);
    const settings = loadSettings();

    let stateLabel = 'Local-Only Mode';
    if (isSyncing) stateLabel = 'Syncing...';
    else if (cfg.configured && session && !navigator.onLine) stateLabel = 'Offline (Queued)';
    else if (cfg.configured && session && queue.length > 0) stateLabel = `Pending Sync (${queue.length})`;
    else if (cfg.configured && session) stateLabel = 'Synced';
    else if (cfg.configured && !session) stateLabel = 'Sign In Required for Cloud Sync';
    else if (queue.length > 0) stateLabel = `Saved Locally (${queue.length} local change(s))`;

    return {
      configured: cfg.configured,
      authenticated: Boolean(session),
      userEmail: session?.user?.email || '',
      pendingCount: queue.length,
      isSyncing,
      lastSyncAt: settings.lastSyncAt || 0,
      lastLocalSaveAt: settings.lastLocalSaveAt || 0,
      lastError: lastErrorMessage,
      stateLabel
    };
  }

  async function supabaseRequest(path, options = {}) {
    const cfg = getCloudConfig();
    if (!cfg.configured) {
      throw new Error('Cloud sync is not configured. Enter your Supabase URL and Anon Key first.');
    }

    const session = getAuthSession();
    const headers = {
      apikey: cfg.supabaseAnonKey,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };
    if (session?.accessToken) {
      headers.Authorization = `Bearer ${session.accessToken}`;
    }

    const res = await fetch(`${cfg.supabaseUrl}${path}`, {
      ...options,
      headers
    });

    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }

    if (!res.ok) {
      const msg = json?.error_description || json?.msg || json?.message || `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return json;
  }

  async function register(email, password) {
    const data = await supabaseRequest('/auth/v1/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
    if (data?.access_token && data?.user) {
      saveAuthSession({
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        user: { id: data.user.id, email: data.user.email }
      });
    }
    onSyncStateChanged?.();
    return data;
  }

  async function login(email, password) {
    const data = await supabaseRequest('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
    if (!data?.access_token || !data?.user) {
      throw new Error('Login did not return a valid session.');
    }
    saveAuthSession({
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      user: { id: data.user.id, email: data.user.email }
    });
    onSyncStateChanged?.();
    return data;
  }

  /**
   * Signs out of cloud sync ONLY. Local IndexedDB data is intentionally preserved.
   */
  function logout() {
    saveAuthSession(null);
    lastErrorMessage = '';
    onSyncStateChanged?.();
  }

  /**
   * Queues all current local records so a newly signed-in account can push existing offline work.
   */
  async function enqueueAllLocalRecords() {
    const stores = [
      STORES.TASKS,
      STORES.REMINDERS,
      STORES.HABITS,
      STORES.PLANNER,
      STORES.SESSIONS,
      STORES.GOALS
    ];
    for (const storeName of stores) {
      const records = await getAllRecords(storeName);
      for (const rec of records) {
        const entityId = getEntityKey(storeName, rec);
        if (!entityId) continue;
        const item = buildCoalescedQueueItem(null, {
          entityType: storeName,
          entityId,
          operation: 'put',
          payload: rec
        });
        await putRecord(STORES.SYNC_QUEUE, item, { skipSyncNotify: true });
      }
    }
  }

  /**
   * Executes bidirectional sync:
   * 1. Pushes pending queue items via UPSERT (no duplicates via composite primary key).
   * 2. Pulls remote records and resolves conflicts safely without losing local data.
   */
  async function syncNow() {
    if (isSyncing) return { ok: false, reason: 'Sync already in progress.' };

    const cfg = getCloudConfig();
    const session = getAuthSession();

    if (!cfg.configured) {
      return { ok: false, reason: 'Cloud sync not configured.' };
    }
    if (!session) {
      return { ok: false, reason: 'Please sign in to sync.' };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { ok: false, reason: 'Offline — changes remain safely queued locally.' };
    }

    isSyncing = true;
    lastErrorMessage = '';
    onSyncStateChanged?.();

    try {
      // 1. Push pending queue items
      const queue = await getAllRecords(STORES.SYNC_QUEUE);
      queue.sort((a, b) => a.createdAt - b.createdAt);

      for (const item of queue) {
        const row = {
          user_id: session.user.id,
          entity_type: item.entityType,
          entity_id: item.entityId,
          payload: item.payload,
          updated_at: item.updatedAt,
          deleted_at: item.operation === 'delete' ? item.updatedAt : null
        };

        try {
          await supabaseRequest(`/rest/v1/${REMOTE_TABLE}?on_conflict=user_id,entity_type,entity_id`, {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify(row)
          });
          await deleteRecord(STORES.SYNC_QUEUE, item.queueId, { skipSyncNotify: true });
        } catch (err) {
          await putRecord(
            STORES.SYNC_QUEUE,
            { ...item, retries: (item.retries || 0) + 1, lastError: err.message },
            { skipSyncNotify: true }
          );
          throw err;
        }
      }

      // 2. Pull remote rows for this user and merge safely
      const remoteRows = await supabaseRequest(
        `/rest/v1/${REMOTE_TABLE}?user_id=eq.${encodeURIComponent(session.user.id)}&select=entity_type,entity_id,payload,updated_at,deleted_at`,
        { method: 'GET' }
      );

      if (Array.isArray(remoteRows)) {
        const localCache = {};
        for (const storeName of [STORES.TASKS, STORES.REMINDERS, STORES.HABITS, STORES.PLANNER, STORES.SESSIONS, STORES.GOALS]) {
          const all = await getAllRecords(storeName);
          localCache[storeName] = new Map(all.map((r) => [getEntityKey(storeName, r), r]));
        }

        for (const row of remoteRows) {
          const storeMap = localCache[row.entity_type];
          if (!storeMap) continue;
          const localRec = storeMap.get(row.entity_id) || null;
          const resolution = resolveRecordConflict(localRec, row, row.entity_type);

          if (resolution.action === 'apply_remote' && resolution.mergedRecord) {
            await putRecord(row.entity_type, resolution.mergedRecord, { skipSyncNotify: true });
          } else if (resolution.action === 'delete_local') {
            await deleteRecord(row.entity_type, row.entity_id, { skipSyncNotify: true });
          }
        }
      }

      saveSettings({ lastSyncAt: Date.now() });
      await createAutoLocalBackup('post-sync').catch(() => {});
      return { ok: true };
    } catch (err) {
      lastErrorMessage = err.message;
      return { ok: false, reason: err.message };
    } finally {
      isSyncing = false;
      onSyncStateChanged?.();
    }
  }

  /**
   * Triggers a safe manual local backup + optional cloud push when signed in & online.
   */
  async function backupNow() {
    const snap = await createAutoLocalBackup('manual');
    const cfg = getCloudConfig();
    const session = getAuthSession();
    if (cfg.configured && session && navigator.onLine) {
      await enqueueAllLocalRecords();
      const res = await syncNow();
      if (!res.ok) {
        showToast(`Local snapshot saved, cloud sync deferred: ${res.reason}`, 'warning', 4500);
      } else {
        showToast('Local snapshot & cloud backup completed.', 'success');
      }
      return snap;
    }
    showToast('Local safety snapshot saved inside IndexedDB.', 'success');
    return snap;
  }

  return {
    getStatus,
    register,
    login,
    logout,
    syncNow,
    backupNow,
    enqueueAllLocalRecords
  };
}
