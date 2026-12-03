/**
 * LifeTrack — Settings Manager (LocalStorage)
 * Stores lightweight user preferences synchronously in LocalStorage.
 * Primary user data (tasks, habits, reminders, planner, sessions, goals) lives in IndexedDB.
 */

import { generateId } from './utils.js';

const SETTINGS_STORAGE_KEY = 'lifetrack_settings_v1';

export const DEFAULT_SETTINGS = {
  userName: 'Friend',
  theme: 'dark',
  notificationsEnabled: true,
  smartNudgesEnabled: true,
  soundEnabled: false,
  unfinishedCheckIntervalMin: 30,
  quietHoursStart: '22:00',
  quietHoursEnd: '07:00',
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  autoBackupEnabled: true,
  deviceId: '',
  lastLocalSaveAt: 0,
  lastSyncAt: 0,
  lastAutoBackupAt: 0
};

/**
 * Loads settings from LocalStorage, merged with safe defaults.
 * Ensures a stable local deviceId exists without external calls.
 * @returns {typeof DEFAULT_SETTINGS}
 */
export function loadSettings() {
  try {
    if (typeof localStorage === 'undefined') {
      return { ...DEFAULT_SETTINGS, deviceId: 'test_device' };
    }
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const validated = validateSettings(parsed);
    if (!validated.deviceId) {
      validated.deviceId = generateId('dev');
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(validated));
    }
    return validated;
  } catch {
    return { ...DEFAULT_SETTINGS, deviceId: 'fallback_device' };
  }
}

/**
 * Validates and normalizes a settings object.
 * @param {Record<string, any>} candidate
 * @returns {typeof DEFAULT_SETTINGS}
 */
export function validateSettings(candidate) {
  const safe = { ...DEFAULT_SETTINGS };
  if (!candidate || typeof candidate !== 'object') return safe;

  if (typeof candidate.userName === 'string' && candidate.userName.trim()) {
    safe.userName = candidate.userName.trim().slice(0, 40);
  }
  if (candidate.theme === 'dark' || candidate.theme === 'light') {
    safe.theme = candidate.theme;
  }
  if (typeof candidate.notificationsEnabled === 'boolean') {
    safe.notificationsEnabled = candidate.notificationsEnabled;
  }
  if (typeof candidate.smartNudgesEnabled === 'boolean') {
    safe.smartNudgesEnabled = candidate.smartNudgesEnabled;
  }
  if (typeof candidate.soundEnabled === 'boolean') {
    safe.soundEnabled = candidate.soundEnabled;
  }
  if (typeof candidate.autoBackupEnabled === 'boolean') {
    safe.autoBackupEnabled = candidate.autoBackupEnabled;
  }
  const interval = Number(candidate.unfinishedCheckIntervalMin);
  if ([15, 30, 60, 120].includes(interval)) {
    safe.unfinishedCheckIntervalMin = interval;
  }
  const focusMins = Number(candidate.focusMinutes);
  if (Number.isFinite(focusMins) && focusMins >= 5 && focusMins <= 120) {
    safe.focusMinutes = Math.round(focusMins);
  }
  const shortMins = Number(candidate.shortBreakMinutes);
  if (Number.isFinite(shortMins) && shortMins >= 1 && shortMins <= 30) {
    safe.shortBreakMinutes = Math.round(shortMins);
  }
  const longMins = Number(candidate.longBreakMinutes);
  if (Number.isFinite(longMins) && longMins >= 5 && longMins <= 60) {
    safe.longBreakMinutes = Math.round(longMins);
  }
  if (typeof candidate.quietHoursStart === 'string' && /^\d{2}:\d{2}$/.test(candidate.quietHoursStart)) {
    safe.quietHoursStart = candidate.quietHoursStart;
  }
  if (typeof candidate.quietHoursEnd === 'string' && /^\d{2}:\d{2}$/.test(candidate.quietHoursEnd)) {
    safe.quietHoursEnd = candidate.quietHoursEnd;
  }
  if (typeof candidate.deviceId === 'string' && candidate.deviceId.trim()) {
    safe.deviceId = candidate.deviceId.trim().slice(0, 64);
  }
  if (typeof candidate.lastLocalSaveAt === 'number' && candidate.lastLocalSaveAt >= 0) {
    safe.lastLocalSaveAt = candidate.lastLocalSaveAt;
  }
  if (typeof candidate.lastSyncAt === 'number' && candidate.lastSyncAt >= 0) {
    safe.lastSyncAt = candidate.lastSyncAt;
  }
  if (typeof candidate.lastAutoBackupAt === 'number' && candidate.lastAutoBackupAt >= 0) {
    safe.lastAutoBackupAt = candidate.lastAutoBackupAt;
  }
  return safe;
}

/**
 * Saves partial or full settings updates to LocalStorage.
 * @param {Partial<typeof DEFAULT_SETTINGS>} updates
 * @returns {typeof DEFAULT_SETTINGS}
 */
export function saveSettings(updates) {
  const merged = validateSettings({ ...loadSettings(), ...updates });
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(merged));
    }
  } catch (err) {
    console.warn('Could not persist settings to LocalStorage:', err);
  }
  return merged;
}

/**
 * Applies the selected theme ('dark' or 'light') to the document root and meta theme-color.
 * @param {'dark'|'light'} theme
 */
export function applyTheme(theme) {
  if (typeof document === 'undefined') return;
  const resolved = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', resolved);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', resolved === 'light' ? '#F3F4F6' : '#0B1120');
  }

  const sidebarToggle = document.getElementById('sidebar-theme-toggle');
  if (sidebarToggle) {
    const label = sidebarToggle.querySelector('.theme-label');
    if (label) {
      label.textContent = resolved === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
    }
  }
}

/**
 * Toggles between dark and light theme and persists the choice.
 * @returns {'dark'|'light'}
 */
export function toggleTheme() {
  const current = loadSettings().theme;
  const next = current === 'dark' ? 'light' : 'dark';
  saveSettings({ theme: next });
  applyTheme(next);
  return next;
}
