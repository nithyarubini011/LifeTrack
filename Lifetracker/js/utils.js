/**
 * LifeTrack — Shared Utility Helpers
 * Pure, beginner-friendly helper functions used across modules.
 */

export const TASK_CATEGORIES = ['Study', 'Work', 'Personal', 'Projects', 'Health', 'Other'];

export const PRIORITY_WEIGHTS = {
  high: 3,
  medium: 2,
  low: 1
};

export const MOTIVATIONAL_MESSAGES = [
  'Small consistent steps beat occasional bursts of intensity.',
  'Focus on the next 15 minutes — momentum follows action.',
  'Your future self will thank you for what you finish today.',
  'Progress, not perfection, builds lasting habits.',
  'Protect your study and deep-work blocks like important appointments.',
  'Done is better than postponed. Start with one clear task.',
  'Clarity comes from planning; confidence comes from execution.'
];

/**
 * Generates a unique ID using crypto.randomUUID when available,
 * with a clean timestamp + random fallback.
 * @param {string} prefix
 * @returns {string}
 */
export function generateId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

/**
 * Formats a Date object as YYYY-MM-DD in the user's LOCAL timezone.
 * (Avoids UTC off-by-one date bugs caused by toISOString().)
 * @param {Date} [date]
 * @returns {string}
 */
export function getLocalDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Adds a number of days to a YYYY-MM-DD date string and returns YYYY-MM-DD.
 * @param {string} dateStr
 * @param {number} days
 * @returns {string}
 */
export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return getLocalDateString(dt);
}

/**
 * Adds a number of months to a YYYY-MM-DD date string, clamping day-of-month safely
 * (e.g., Jan 31 + 1 month -> Feb 28/29 instead of spilling into March).
 * @param {string} dateStr
 * @param {number} months
 * @returns {string}
 */
export function addMonths(dateStr, months) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const targetMonth = m - 1 + months;
  const targetYear = y + Math.floor(targetMonth / 12);
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  const maxDayInTarget = new Date(targetYear, normalizedMonth + 1, 0).getDate();
  const clampedDay = Math.min(d, maxDayInTarget);
  return getLocalDateString(new Date(targetYear, normalizedMonth, clampedDay));
}

/**
 * Combines a YYYY-MM-DD date and optional HH:MM time into a local timestamp (ms).
 * Returns null if dateStr is missing.
 * @param {string} dateStr
 * @param {string} [timeStr]
 * @returns {number|null}
 */
export function combineDateTimeToMs(dateStr, timeStr = '23:59') {
  if (!dateStr) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const safeTime = timeStr && /^\d{2}:\d{2}$/.test(timeStr) ? timeStr : '23:59';
  const [hh, mm] = safeTime.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
}

/**
 * Formats a YYYY-MM-DD date into a readable human string (e.g. "Mon, Nov 30, 2026").
 * @param {string} dateStr
 * @returns {string}
 */
export function formatReadableDate(dateStr) {
  if (!dateStr) return 'No date';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

/**
 * Formats an epoch ms timestamp into readable local date + time.
 * @param {number} ms
 * @returns {string}
 */
export function formatDateTime(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

/**
 * Escapes HTML special characters to prevent XSS when inserting user text into HTML.
 * @param {string} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Picks a consistent daily motivational message based on the day of year.
 * @param {Date} [date]
 * @returns {string}
 */
export function getDailyMotivation(date = new Date()) {
  const start = new Date(date.getFullYear(), 0, 0);
  const diff = date - start;
  const oneDay = 1000 * 60 * 60 * 24;
  const dayOfYear = Math.floor(diff / oneDay);
  return MOTIVATIONAL_MESSAGES[dayOfYear % MOTIVATIONAL_MESSAGES.length];
}

/**
 * Shows an accessible toast notification in the bottom corner.
 * @param {string} message
 * @param {'info'|'success'|'warning'|'danger'} [variant]
 * @param {number} [durationMs]
 */
export function showToast(message, variant = 'info', durationMs = 3500) {
  if (typeof document === 'undefined') return;
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${variant}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, durationMs);
}

/**
 * Checks whether the current local time falls within user-configured quiet hours.
 * Supports ranges that cross midnight (e.g. 22:00 -> 07:00).
 * @param {string} startHHMM
 * @param {string} endHHMM
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isWithinQuietHours(startHHMM, endHHMM, now = new Date()) {
  if (!startHHMM || !endHHMM) return false;
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  if ([sh, sm, eh, em].some(Number.isNaN)) return false;

  const currentMins = now.getHours() * 60 + now.getMinutes();
  const startMins = sh * 60 + sm;
  const endMins = eh * 60 + em;

  if (startMins === endMins) return false;
  if (startMins < endMins) {
    return currentMins >= startMins && currentMins < endMins;
  }
  // Crosses midnight (e.g., 22:00 to 07:00)
  return currentMins >= startMins || currentMins < endMins;
}

/**
 * Advances a YYYY-MM-DD date to the next weekday (Mon-Fri).
 * @param {string} dateStr
 * @returns {string}
 */
export function nextWeekdayDate(dateStr) {
  let cursor = addDays(dateStr, 1);
  for (let i = 0; i < 7; i += 1) {
    const [y, m, d] = cursor.split('-').map(Number);
    const day = new Date(y, m - 1, d).getDay();
    if (day !== 0 && day !== 6) return cursor;
    cursor = addDays(cursor, 1);
  }
  return cursor;
}

/**
 * Formats a minute count cleanly (e.g. 90 -> "1h 30m", 25 -> "25m").
 * @param {number} minutes
 * @returns {string}
 */
export function formatDurationMinutes(minutes) {
  const mins = Math.max(0, Math.round(Number(minutes) || 0));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * Returns a crisp inline SVG check icon (avoids text emojis/glyphs in professional UI).
 * @returns {string}
 */
export function svgCheckIcon() {
  return '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3.5 8.5 6.5 11.5 12.5 4.5" /></svg>';
}

/**
 * Formats bytes into human-readable MB / KB.
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
