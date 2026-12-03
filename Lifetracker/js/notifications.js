/**
 * LifeTrack — Notification System, History Logging & Duplicate Prevention
 * Implements Algorithm J: Duplicate Notification Prevention Algorithm.
 */

import { generateId, isWithinQuietHours, showToast } from './utils.js';
import { loadSettings } from './settings.js';
import { STORES, getRecord, putRecord } from './database.js';

/**
 * ALGORITHM J: Duplicate Notification Prevention Algorithm (Pure Helper)
 * Builds a deterministic deduplication key for a reminder or smart nudge
 * within a specific schedule timestamp or time bucket.
 *
 * @param {string} type - e.g. 'reminder', 'missed', 'nudge', 'focus'
 * @param {string} refId - reminder ID or task ID
 * @param {number|string} stamp - scheduled timestamp or time-bucket identifier
 * @returns {string}
 */
export function buildNotificationKey(type, refId, stamp) {
  return `${type}:${refId}:${stamp}`;
}

/**
 * Checks if a notification key is still inside its cooldown window.
 * @param {Record<string, number>} firedMap
 * @param {string} key
 * @param {number} [cooldownMs]
 * @param {number} [nowMs]
 * @returns {boolean} true if safe to fire (NOT a duplicate)
 */
export function canFireNotification(firedMap, key, cooldownMs = 6 * 60 * 60 * 1000, nowMs = Date.now()) {
  if (!firedMap || !key) return true;
  const lastFired = firedMap[key];
  if (typeof lastFired !== 'number') return true;
  return (nowMs - lastFired) >= cooldownMs;
}

/**
 * Returns the current browser Notification permission status or 'unsupported'.
 * @returns {'granted'|'denied'|'default'|'unsupported'}
 */
export function getNotificationPermission() {
  if (typeof window === 'undefined') return 'unsupported';
  if (window.LifeTrackNativeBridge?.isNativeAndroid?.()) {
    return window.LifeTrackNativeBridge.getPermissionState?.() || 'default';
  }
  if (!('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

/**
 * Prompts the user for notification permission when supported.
 * @returns {Promise<'granted'|'denied'|'default'|'unsupported'>}
 */
export async function requestNotificationPermission() {
  if (typeof window !== 'undefined' && window.LifeTrackNativeBridge?.isNativeAndroid?.()) {
    return window.LifeTrackNativeBridge.requestPermission();
  }
  const current = getNotificationPermission();
  if (current === 'unsupported') return 'unsupported';
  if (current === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return getNotificationPermission();
  }
}

/**
 * Records an entry into persistent Reminder History (`reminderHistory` store).
 * @param {{ reminderId?: string, title: string, category?: string, action: 'triggered'|'missed'|'snoozed'|'dismissed'|'nudge'|'test', details?: string }} entry
 */
export async function logReminderHistory(entry) {
  try {
    await putRecord(STORES.REMINDER_HISTORY, {
      id: generateId('rhist'),
      reminderId: entry.reminderId || '',
      title: entry.title,
      category: entry.category || 'general',
      action: entry.action,
      details: entry.details || '',
      timestamp: Date.now()
    });
  } catch {
    // Non-critical history write
  }
}

/**
 * Plays a gentle 2-note chime via Web Audio API (no external audio files required).
 */
export function playGentleChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    [523.25, 659.25].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.36);
    });
  } catch {
    // Ignore autoplay restrictions before user interaction
  }
}

/**
 * Sends a notification through IndexedDB-checked deduplication, Service Worker / Notification API
 * (or Capacitor Native Bridge when running inside Android wrapper), plus in-app toast + history log.
 */
export async function dispatchNotification({
  key,
  title,
  body,
  type = 'reminder',
  refId = 'general',
  category = 'general',
  cooldownMs = 6 * 60 * 60 * 1000,
  bypassQuietHours = false
}) {
  const settings = loadSettings();
  const nowMs = Date.now();

  if (!bypassQuietHours && isWithinQuietHours(settings.quietHoursStart, settings.quietHoursEnd, new Date(nowMs))) {
    return false;
  }

  // Algorithm J persistent deduplication check in IndexedDB
  const existing = await getRecord(STORES.NOTIFICATION_LOG, key).catch(() => null);
  if (existing && (nowMs - existing.firedAt) < cooldownMs) {
    return false;
  }

  // Record before displaying to prevent race conditions across ticks
  await putRecord(STORES.NOTIFICATION_LOG, {
    key,
    type,
    refId,
    firedAt: nowMs
  }).catch(() => {});

  await logReminderHistory({
    reminderId: refId,
    title: body,
    category,
    action: type === 'missed' ? 'missed' : type === 'nudge' ? 'nudge' : type === 'test' ? 'test' : 'triggered',
    details: title
  });

  showToast(`${title}: ${body}`, 'info', 5500);

  if (settings.soundEnabled) {
    playGentleChime();
  }

  if (!settings.notificationsEnabled) {
    return true;
  }

  // Native Android Capacitor bridge when packaged
  if (typeof window !== 'undefined' && window.LifeTrackNativeBridge?.showImmediateNotification) {
    try {
      await window.LifeTrackNativeBridge.showImmediateNotification({ title, body, key });
      return true;
    } catch {
      // Fallback to web notification below
    }
  }

  if (getNotificationPermission() !== 'granted') {
    return true;
  }

  const payload = {
    body,
    icon: './assets/icons/icon-192.png',
    badge: './assets/icons/icon-192.png',
    tag: key,
    renotify: false
  };

  try {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration && typeof registration.showNotification === 'function') {
        await registration.showNotification(title, payload);
        return true;
      }
    }
    new Notification(title, payload);
  } catch (err) {
    console.warn('Browser notification dispatch failed, used in-app toast instead:', err);
  }

  return true;
}
