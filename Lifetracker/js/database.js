/**
 * LifeTrack — IndexedDB Persistence Layer (Schema v2)
 * Primary offline-first local database for tasks, reminders, habits, planner,
 * focus sessions, goals, reminder history, sync queue, and local backup snapshots.
 */

import { loadSettings, saveSettings, validateSettings } from './settings.js';
import { generateId } from './utils.js';

export const DB_NAME = 'LifeTrackDB';
export const DB_VERSION = 2;

export const STORES = {
  TASKS: 'tasks',
  REMINDERS: 'reminders',
  HABITS: 'habits',
  PLANNER: 'planner',
  NOTIFICATION_LOG: 'notificationLog',
  SESSIONS: 'sessions',
  GOALS: 'goals',
  SYNC_QUEUE: 'syncQueue',
  BACKUPS: 'backups',
  REMINDER_HISTORY: 'reminderHistory'
};

const SYNCABLE_STORES = new Set([
  STORES.TASKS,
  STORES.REMINDERS,
  STORES.HABITS,
  STORES.PLANNER,
  STORES.SESSIONS,
  STORES.GOALS
]);

let dbPromise = null;
let onLocalWriteListeners = [];

/**
 * Registers a callback invoked whenever local synced data changes.
 * Used by SyncEngine and local save status badges.
 * @param {(info: { storeName: string, record: any, operation: 'put'|'delete' }) => void} fn
 */
export function subscribeLocalWrites(fn) {
  onLocalWriteListeners.push(fn);
}

function notifyLocalWrite(info) {
  saveSettings({ lastLocalSaveAt: Date.now() });
  for (const fn of onLocalWriteListeners) {
    try {
      fn(info);
    } catch (err) {
      console.warn('Local write listener error:', err);
    }
  }
}

/**
 * Translates raw IndexedDB / storage errors into user-friendly explanations.
 * @param {any} err
 * @returns {Error}
 */
export function formatStorageError(err) {
  if (!err) return new Error('Unknown local database error.');
  if (err.name === 'QuotaExceededError') {
    return new Error('Device storage quota is full. Export a JSON backup and free browser storage space.');
  }
  if (err.name === 'AbortError') {
    return new Error('Local database write was aborted. Your previous saved data remains intact.');
  }
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * Opens and safely migrates LifeTrack IndexedDB without overwriting existing v1 user data.
 * Resets cached promise on failure so subsequent retries can succeed.
 * @returns {Promise<IDBDatabase>}
 */
export function openDatabase() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      dbPromise = null;
      reject(new Error('IndexedDB is not supported in this environment.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORES.TASKS)) {
        const taskStore = db.createObjectStore(STORES.TASKS, { keyPath: 'id' });
        taskStore.createIndex('completed', 'completed', { unique: false });
        taskStore.createIndex('dueDate', 'dueDate', { unique: false });
        taskStore.createIndex('category', 'category', { unique: false });
        taskStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.REMINDERS)) {
        const remStore = db.createObjectStore(STORES.REMINDERS, { keyPath: 'id' });
        remStore.createIndex('taskId', 'taskId', { unique: false });
        remStore.createIndex('remindAt', 'remindAt', { unique: false });
        remStore.createIndex('status', 'status', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.HABITS)) {
        const habitStore = db.createObjectStore(STORES.HABITS, { keyPath: 'id' });
        habitStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.PLANNER)) {
        db.createObjectStore(STORES.PLANNER, { keyPath: 'date' });
      }

      if (!db.objectStoreNames.contains(STORES.NOTIFICATION_LOG)) {
        const logStore = db.createObjectStore(STORES.NOTIFICATION_LOG, { keyPath: 'key' });
        logStore.createIndex('firedAt', 'firedAt', { unique: false });
      }

      // v2 stores (non-destructive additions)
      if (!db.objectStoreNames.contains(STORES.SESSIONS)) {
        const sessStore = db.createObjectStore(STORES.SESSIONS, { keyPath: 'id' });
        sessStore.createIndex('taskId', 'taskId', { unique: false });
        sessStore.createIndex('date', 'date', { unique: false });
        sessStore.createIndex('startedAt', 'startedAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.GOALS)) {
        const goalStore = db.createObjectStore(STORES.GOALS, { keyPath: 'id' });
        goalStore.createIndex('targetDate', 'targetDate', { unique: false });
        goalStore.createIndex('status', 'status', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.SYNC_QUEUE)) {
        const queueStore = db.createObjectStore(STORES.SYNC_QUEUE, { keyPath: 'queueId' });
        queueStore.createIndex('entityType', 'entityType', { unique: false });
        queueStore.createIndex('entityId', 'entityId', { unique: false });
        queueStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.BACKUPS)) {
        const backupStore = db.createObjectStore(STORES.BACKUPS, { keyPath: 'id' });
        backupStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.REMINDER_HISTORY)) {
        const histStore = db.createObjectStore(STORES.REMINDER_HISTORY, { keyPath: 'id' });
        histStore.createIndex('reminderId', 'reminderId', { unique: false });
        histStore.createIndex('timestamp', 'timestamp', { unique: false });
      }
    };

    request.onblocked = () => {
      console.warn('IndexedDB upgrade blocked by another open LifeTrack tab.');
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(formatStorageError(request.error));
    };
  });

  return dbPromise;
}

/**
 * Requests persistent storage from the browser where supported.
 * Never assumes persistence is guaranteed by the OS/browser.
 * @returns {Promise<{ supported: boolean, persisted: boolean, usageBytes?: number, quotaBytes?: number }>}
 */
export async function checkAndRequestPersistentStorage() {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { supported: false, persisted: false };
  }

  let persisted = false;
  try {
    if (typeof navigator.storage.persisted === 'function') {
      persisted = await navigator.storage.persisted();
    }
    if (!persisted && typeof navigator.storage.persist === 'function') {
      persisted = await navigator.storage.persist();
    }
  } catch {
    persisted = false;
  }

  let usageBytes;
  let quotaBytes;
  try {
    if (typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage;
      quotaBytes = est.quota;
    }
  } catch {
    // Estimate unavailable
  }

  return { supported: true, persisted, usageBytes, quotaBytes };
}

async function withStore(storeName, mode, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = operation(store);

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(formatStorageError(req.error));
      tx.onerror = () => reject(formatStorageError(tx.error));
      tx.onabort = () => reject(formatStorageError(tx.error));
    } catch (err) {
      reject(formatStorageError(err));
    }
  });
}

export function getAllRecords(storeName) {
  return withStore(storeName, 'readonly', (store) => store.getAll());
}

export function getRecord(storeName, key) {
  return withStore(storeName, 'readonly', (store) => store.get(key));
}

export async function putRecord(storeName, record, { skipSyncNotify = false } = {}) {
  const settings = loadSettings();
  const enriched = SYNCABLE_STORES.has(storeName)
    ? {
        ...record,
        updatedAt: record.updatedAt || Date.now(),
        deviceId: record.deviceId || settings.deviceId
      }
    : record;

  const result = await withStore(storeName, 'readwrite', (store) => store.put(enriched));

  if (!skipSyncNotify && SYNCABLE_STORES.has(storeName)) {
    notifyLocalWrite({ storeName, record: enriched, operation: 'put' });
  }
  return result;
}

export async function deleteRecord(storeName, key, { skipSyncNotify = false } = {}) {
  const existing = SYNCABLE_STORES.has(storeName)
    ? await getRecord(storeName, key).catch(() => null)
    : null;

  const result = await withStore(storeName, 'readwrite', (store) => store.delete(key));

  if (!skipSyncNotify && SYNCABLE_STORES.has(storeName)) {
    notifyLocalWrite({
      storeName,
      record: existing || { id: key, date: key },
      operation: 'delete'
    });
  }
  return result;
}

export function clearStore(storeName) {
  return withStore(storeName, 'readwrite', (store) => store.clear());
}

/**
 * Atomically deletes a task and all its linked reminders in a single IndexedDB transaction.
 * @param {string} taskId
 */
export async function deleteTaskAndRemindersTx(taskId) {
  const db = await openDatabase();
  const existingTask = await getRecord(STORES.TASKS, taskId).catch(() => null);
  const allReminders = await getAllRecords(STORES.REMINDERS).catch(() => []);
  const linked = allReminders.filter((r) => r.taskId === taskId);

  await new Promise((resolve, reject) => {
    const tx = db.transaction([STORES.TASKS, STORES.REMINDERS], 'readwrite');
    tx.objectStore(STORES.TASKS).delete(taskId);
    for (const rem of linked) {
      tx.objectStore(STORES.REMINDERS).delete(rem.id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(formatStorageError(tx.error));
    tx.onabort = () => reject(formatStorageError(tx.error));
  });

  if (existingTask) {
    notifyLocalWrite({ storeName: STORES.TASKS, record: existingTask, operation: 'delete' });
  }
  for (const rem of linked) {
    notifyLocalWrite({ storeName: STORES.REMINDERS, record: rem, operation: 'delete' });
  }
}

/**
 * Exports all IndexedDB user stores and LocalStorage settings into a structured JSON payload (v2).
 * @returns {Promise<Record<string, any>>}
 */
export async function exportAllData() {
  const [tasks, reminders, habits, planner, sessions, goals, reminderHistory, notificationLog] =
    await Promise.all([
      getAllRecords(STORES.TASKS),
      getAllRecords(STORES.REMINDERS),
      getAllRecords(STORES.HABITS),
      getAllRecords(STORES.PLANNER),
      getAllRecords(STORES.SESSIONS),
      getAllRecords(STORES.GOALS),
      getAllRecords(STORES.REMINDER_HISTORY),
      getAllRecords(STORES.NOTIFICATION_LOG)
    ]);

  return {
    app: 'LifeTrack',
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    settings: loadSettings(),
    data: {
      tasks,
      reminders,
      habits,
      planner,
      sessions,
      goals,
      reminderHistory,
      notificationLog
    }
  };
}

/**
 * Validates an imported JSON backup (v1 or v2) before modifying any local data.
 * @param {any} payload
 * @returns {{ valid: boolean, errors: string[], counts?: Record<string, number> }}
 */
export function validateImportPayload(payload) {
  const errors = [];

  if (!payload || typeof payload !== 'object') {
    return { valid: false, errors: ['Backup file is not a valid JSON object.'] };
  }

  if (payload.app !== 'LifeTrack') {
    errors.push('Missing or invalid "app" identifier (expected "LifeTrack").');
  }

  if (typeof payload.schemaVersion !== 'number' || payload.schemaVersion < 1) {
    errors.push('Missing or invalid "schemaVersion".');
  }

  const data = payload.data;
  if (!data || typeof data !== 'object') {
    errors.push('Missing "data" section in backup file.');
    return { valid: false, errors };
  }

  const requiredArrays = ['tasks', 'reminders', 'habits', 'planner'];
  for (const key of requiredArrays) {
    if (!Array.isArray(data[key])) {
      errors.push(`"data.${key}" must be an array.`);
    }
  }

  const optionalArrays = ['sessions', 'goals', 'reminderHistory'];
  for (const key of optionalArrays) {
    if (data[key] !== undefined && !Array.isArray(data[key])) {
      errors.push(`"data.${key}" must be an array when provided.`);
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  for (const task of data.tasks) {
    if (!task || typeof task.id !== 'string' || typeof task.title !== 'string') {
      errors.push('Every task must have a string "id" and "title".');
      break;
    }
  }

  for (const reminder of data.reminders) {
    if (!reminder || typeof reminder.id !== 'string' || typeof reminder.remindAt !== 'number') {
      errors.push('Every reminder must have a string "id" and numeric "remindAt" timestamp.');
      break;
    }
  }

  for (const habit of data.habits) {
    if (!habit || typeof habit.id !== 'string' || typeof habit.name !== 'string' || !Array.isArray(habit.completedDates)) {
      errors.push('Every habit must have a string "id", "name", and "completedDates" array.');
      break;
    }
  }

  for (const day of data.planner) {
    if (!day || typeof day.date !== 'string') {
      errors.push('Every planner entry must have a string "date".');
      break;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    counts: {
      tasks: data.tasks.length,
      reminders: data.reminders.length,
      habits: data.habits.length,
      planner: data.planner.length,
      sessions: Array.isArray(data.sessions) ? data.sessions.length : 0,
      goals: Array.isArray(data.goals) ? data.goals.length : 0
    }
  };
}

/**
 * Replaces local stores with validated backup data after creating a safety local snapshot first.
 * @param {any} payload
 * @returns {Promise<void>}
 */
export async function importAllData(payload) {
  const validation = validateImportPayload(payload);
  if (!validation.valid) {
    throw new Error(validation.errors.join(' '));
  }

  // Create automatic safety snapshot before replacing local data
  await createAutoLocalBackup('pre-import').catch(() => {});

  const db = await openDatabase();
  const storeNames = [
    STORES.TASKS,
    STORES.REMINDERS,
    STORES.HABITS,
    STORES.PLANNER,
    STORES.SESSIONS,
    STORES.GOALS,
    STORES.REMINDER_HISTORY,
    STORES.NOTIFICATION_LOG
  ];

  await new Promise((resolve, reject) => {
    const tx = db.transaction(storeNames, 'readwrite');

    for (const name of storeNames) {
      tx.objectStore(name).clear();
    }

    for (const task of payload.data.tasks) tx.objectStore(STORES.TASKS).put(task);
    for (const rem of payload.data.reminders) tx.objectStore(STORES.REMINDERS).put(rem);
    for (const habit of payload.data.habits) tx.objectStore(STORES.HABITS).put(habit);
    for (const day of payload.data.planner) tx.objectStore(STORES.PLANNER).put(day);

    if (Array.isArray(payload.data.sessions)) {
      for (const s of payload.data.sessions) tx.objectStore(STORES.SESSIONS).put(s);
    }
    if (Array.isArray(payload.data.goals)) {
      for (const g of payload.data.goals) tx.objectStore(STORES.GOALS).put(g);
    }
    if (Array.isArray(payload.data.reminderHistory)) {
      for (const h of payload.data.reminderHistory) tx.objectStore(STORES.REMINDER_HISTORY).put(h);
    }
    if (Array.isArray(payload.data.notificationLog)) {
      for (const entry of payload.data.notificationLog) {
        if (entry && typeof entry.key === 'string') {
          tx.objectStore(STORES.NOTIFICATION_LOG).put(entry);
        }
      }
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(formatStorageError(tx.error));
    tx.onabort = () => reject(formatStorageError(tx.error));
  });

  if (payload.settings) {
    saveSettings(validateSettings(payload.settings));
  }
}

/**
 * Saves an automatic local snapshot inside IndexedDB (`backups` store),
 * keeping at most the 5 most recent snapshots.
 * @param {string} [reason]
 * @returns {Promise<object|null>}
 */
export async function createAutoLocalBackup(reason = 'auto') {
  const snapshotPayload = await exportAllData();
  const totalItems =
    snapshotPayload.data.tasks.length +
    snapshotPayload.data.habits.length +
    snapshotPayload.data.reminders.length +
    snapshotPayload.data.planner.length +
    snapshotPayload.data.goals.length;

  if (totalItems === 0 && reason === 'auto') {
    return null;
  }

  const backupRecord = {
    id: generateId('bkp'),
    reason,
    createdAt: Date.now(),
    counts: {
      tasks: snapshotPayload.data.tasks.length,
      habits: snapshotPayload.data.habits.length,
      reminders: snapshotPayload.data.reminders.length,
      planner: snapshotPayload.data.planner.length,
      goals: snapshotPayload.data.goals.length,
      sessions: snapshotPayload.data.sessions.length
    },
    payload: snapshotPayload
  };

  await withStore(STORES.BACKUPS, 'readwrite', (store) => store.put(backupRecord));
  saveSettings({ lastAutoBackupAt: backupRecord.createdAt });

  // Retain latest 5 snapshots to avoid unnecessary storage growth
  const all = await getAllRecords(STORES.BACKUPS);
  all.sort((a, b) => b.createdAt - a.createdAt);
  for (const stale of all.slice(5)) {
    await withStore(STORES.BACKUPS, 'readwrite', (store) => store.delete(stale.id));
  }

  return backupRecord;
}

export async function getLocalBackups() {
  const all = await getAllRecords(STORES.BACKUPS);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function restoreLocalBackup(backupId) {
  const record = await getRecord(STORES.BACKUPS, backupId);
  if (!record || !record.payload) {
    throw new Error('Selected local backup snapshot was not found.');
  }
  await importAllData(record.payload);
}

/**
 * Clears primary IndexedDB user data stores cleanly (retains automatic local safety backups
 * unless explicitly cleared by the user).
 * @returns {Promise<void>}
 */
export async function clearAllData() {
  await createAutoLocalBackup('pre-reset').catch(() => {});
  const storesToClear = [
    STORES.TASKS,
    STORES.REMINDERS,
    STORES.HABITS,
    STORES.PLANNER,
    STORES.SESSIONS,
    STORES.GOALS,
    STORES.REMINDER_HISTORY,
    STORES.NOTIFICATION_LOG,
    STORES.SYNC_QUEUE
  ];
  await Promise.all(storesToClear.map((store) => clearStore(store)));
}
