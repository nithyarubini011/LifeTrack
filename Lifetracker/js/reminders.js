/**
 * LifeTrack — Advanced Smart Reminder System
 * Implements Algorithm E (Reminder Scheduling) & Algorithm H (Missed Reminder Detection)
 * with trigger categories, custom repeat rules, snooze presets, and reminder history.
 */

import {
  addDays,
  addMonths,
  combineDateTimeToMs,
  escapeHtml,
  formatDateTime,
  generateId,
  getLocalDateString,
  nextWeekdayDate,
  showToast
} from './utils.js';
import { STORES, deleteRecord, getAllRecords, putRecord } from './database.js';
import { loadSettings } from './settings.js';
import {
  buildNotificationKey,
  dispatchNotification,
  getNotificationPermission,
  logReminderHistory,
  requestNotificationPermission
} from './notifications.js';
import { isTaskOverdue } from './tasks.js';

const DUE_NOW_GRACE_MS = 2 * 60 * 1000;

export const TRIGGER_LABELS = {
  deadline: 'Task Deadline',
  start_time: 'Task Start Time',
  habit: 'Daily Habit',
  study_session: 'Study Session',
  time_block: 'Planner Time Block',
  general: 'Custom Reminder'
};

/**
 * Computes the next timestamp for a recurring reminder, including weekdays & custom N-day rules.
 * @param {number} currentRemindAt
 * @param {'none'|'daily'|'weekdays'|'weekly'|'monthly'|'custom'} recurrence
 * @param {number} [repeatEveryDays]
 * @returns {number|null}
 */
export function computeNextReminderAt(currentRemindAt, recurrence, repeatEveryDays = 2) {
  if (!recurrence || recurrence === 'none') return null;

  const dt = new Date(currentRemindAt);
  const dateStr = getLocalDateString(dt);
  const timeStr = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;

  if (recurrence === 'daily') {
    return combineDateTimeToMs(addDays(dateStr, 1), timeStr);
  }
  if (recurrence === 'weekdays') {
    return combineDateTimeToMs(nextWeekdayDate(dateStr), timeStr);
  }
  if (recurrence === 'weekly') {
    return combineDateTimeToMs(addDays(dateStr, 7), timeStr);
  }
  if (recurrence === 'monthly') {
    return combineDateTimeToMs(addMonths(dateStr, 1), timeStr);
  }
  if (recurrence === 'custom') {
    const days = Math.max(1, Number(repeatEveryDays) || 2);
    return combineDateTimeToMs(addDays(dateStr, days), timeStr);
  }
  return null;
}

/**
 * ALGORITHM E & H: Reminder Scheduling & Missed Reminder Detection
 * @param {object[]} reminders
 * @param {number} [nowMs]
 */
export function evaluateReminders(reminders, nowMs = Date.now()) {
  const dueNow = [];
  const missed = [];
  const upcoming = [];
  const dismissed = [];

  for (const rem of reminders) {
    if (rem.status === 'dismissed') {
      dismissed.push(rem);
      continue;
    }

    const effectiveTime = rem.status === 'snoozed' && rem.snoozedUntil
      ? rem.snoozedUntil
      : rem.remindAt;

    if (effectiveTime > nowMs) {
      upcoming.push({ ...rem, effectiveTime });
    } else if (nowMs - effectiveTime <= DUE_NOW_GRACE_MS) {
      dueNow.push({ ...rem, effectiveTime });
    } else {
      missed.push({ ...rem, effectiveTime });
    }
  }

  dueNow.sort((a, b) => a.effectiveTime - b.effectiveTime);
  missed.sort((a, b) => a.effectiveTime - b.effectiveTime);
  upcoming.sort((a, b) => a.effectiveTime - b.effectiveTime);
  dismissed.sort((a, b) => (b.dismissedAt || b.remindAt) - (a.dismissedAt || a.remindAt));

  return { dueNow, missed, upcoming, dismissed };
}

export function snoozeReminderRecord(reminder, minutes = 15, nowMs = Date.now()) {
  const nextTime = nowMs + minutes * 60 * 1000;
  return {
    ...reminder,
    status: 'snoozed',
    snoozedUntil: nextTime,
    remindAt: nextTime,
    updatedAt: nowMs
  };
}

export function buildUnfinishedTaskNudge(tasks, nowMs = Date.now()) {
  const todayStr = getLocalDateString(new Date(nowMs));
  const pendingTasks = tasks.filter((t) => !t.completed);
  if (pendingTasks.length === 0) return null;

  const studyToday = pendingTasks.find((t) => t.category === 'Study' && (!t.dueDate || t.dueDate === todayStr));
  const overdueTasks = pendingTasks.filter((t) => isTaskOverdue(t, nowMs));
  const dueSoon = pendingTasks.find((t) => {
    if (!t.dueDate || !t.dueTime) return false;
    const dueMs = combineDateTimeToMs(t.dueDate, t.dueTime);
    return dueMs !== null && dueMs > nowMs && (dueMs - nowMs) <= 60 * 60 * 1000;
  });

  const hourBucket = Math.floor(nowMs / (60 * 60 * 1000));

  if (dueSoon) {
    return {
      key: buildNotificationKey('nudge_upcoming', dueSoon.id, hourBucket),
      title: 'Upcoming Scheduled Task',
      body: `Your scheduled task is coming up: "${dueSoon.title}"`
    };
  }

  if (studyToday) {
    return {
      key: buildNotificationKey('nudge_study', studyToday.id, hourBucket),
      title: 'Study Check-In',
      body: `You planned to study today ("${studyToday.title}"). Ready to start?`
    };
  }

  if (overdueTasks.length > 0) {
    return {
      key: buildNotificationKey('nudge_overdue', overdueTasks[0].id, hourBucket),
      title: 'Overdue Tasks Waiting',
      body: `You have ${overdueTasks.length} overdue task(s). Start with one small step.`
    };
  }

  return {
    key: buildNotificationKey('nudge_pending', pendingTasks[0].id, hourBucket),
    title: 'Progress Check-In',
    body: `"${pendingTasks[0].title}" is still pending. Take 15 minutes to make progress.`
  };
}

/* ==========================================================================
   Smart Reminder DOM Controller & Live Engine
   ========================================================================== */

export function createReminderController({ onDataChanged, confirmAction, onToggleModal }) {
  const missedListEl = document.getElementById('reminders-missed-list');
  const upcomingListEl = document.getElementById('reminders-upcoming-list');
  const dismissedListEl = document.getElementById('reminders-dismissed-list');
  const historyListEl = document.getElementById('reminders-history-list');

  const missedCountEl = document.getElementById('missed-count-pill');
  const upcomingCountEl = document.getElementById('upcoming-count-pill');
  const dismissedCountEl = document.getElementById('dismissed-count-pill');
  const historyCountEl = document.getElementById('history-count-pill');

  const permTitleEl = document.getElementById('perm-card-title');
  const permDescEl = document.getElementById('perm-card-desc');
  const permBtn = document.getElementById('perm-request-btn');
  const testBtn = document.getElementById('reminders-test-btn');

  const addBtn = document.getElementById('reminders-add-btn');
  const checkUnfinishedBtn = document.getElementById('reminders-check-unfinished-btn');

  const bannerEl = document.getElementById('live-reminder-banner');
  const bannerTitleEl = document.getElementById('banner-reminder-title');
  const bannerBodyEl = document.getElementById('banner-reminder-body');
  const bannerSnoozeBtn = document.getElementById('banner-snooze-btn');
  const bannerDismissBtn = document.getElementById('banner-dismiss-btn');

  const modalTitleEl = document.getElementById('reminder-modal-title');
  const formEl = document.getElementById('reminder-form');
  const idInput = document.getElementById('reminder-id-input');
  const titleInput = document.getElementById('reminder-title-input');
  const triggerSelect = document.getElementById('reminder-trigger-input');
  const taskSelect = document.getElementById('reminder-task-select');
  const dateInput = document.getElementById('reminder-date-input');
  const timeInput = document.getElementById('reminder-time-input');
  const recurrenceInput = document.getElementById('reminder-recurrence-input');
  const repeatDaysWrap = document.getElementById('reminder-repeat-days-wrap');
  const repeatDaysInput = document.getElementById('reminder-repeat-days-input');

  let activeBannerReminderId = null;
  let engineIntervalId = null;
  let lastUnfinishedCheckMs = 0;

  function syncCustomRepeatVisibility() {
    if (repeatDaysWrap) {
      repeatDaysWrap.classList.toggle('hidden', recurrenceInput.value !== 'custom');
    }
  }

  function updatePermissionBanner() {
    const perm = getNotificationPermission();
    if (perm === 'granted') {
      permTitleEl.textContent = 'Browser Notifications Enabled';
      permDescEl.textContent = 'System notifications are active while the browser or installed app is running.';
      permBtn.textContent = 'Enabled';
      permBtn.disabled = true;
      permBtn.classList.remove('hidden');
    } else if (perm === 'denied') {
      permTitleEl.textContent = 'Notifications Blocked by Browser';
      permDescEl.textContent = 'Notifications are blocked in site settings. In-app reminder banners and missed-reminder alerts remain active.';
      permBtn.textContent = 'Blocked in Settings';
      permBtn.disabled = true;
      permBtn.classList.remove('hidden');
    } else if (perm === 'unsupported') {
      permTitleEl.textContent = 'System Notifications Not Supported';
      permDescEl.textContent = 'This browser environment does not expose the Notification API. In-app alerts remain active.';
      permBtn.classList.add('hidden');
    } else {
      permTitleEl.textContent = 'Allow Browser Notifications';
      permDescEl.textContent = 'Grant permission so LifeTrack can notify you about deadlines, habits, study sessions, and time blocks.';
      permBtn.textContent = 'Enable Notifications';
      permBtn.disabled = false;
      permBtn.classList.remove('hidden');
    }
  }

  async function openReminderModal(reminder = null, prefill = {}) {
    formEl.reset();
    const tasks = await getAllRecords(STORES.TASKS);
    const pendingTasks = tasks.filter((t) => !t.completed);

    taskSelect.innerHTML = '<option value="">Standalone reminder (no linked task)</option>' +
      pendingTasks.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.title)}</option>`).join('');

    if (reminder) {
      modalTitleEl.textContent = 'Edit Reminder';
      idInput.value = reminder.id;
      titleInput.value = reminder.title;
      triggerSelect.value = reminder.triggerType || 'general';
      taskSelect.value = reminder.taskId || '';
      const dt = new Date(reminder.remindAt);
      dateInput.value = getLocalDateString(dt);
      timeInput.value = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      recurrenceInput.value = reminder.recurrence || 'none';
      repeatDaysInput.value = String(reminder.repeatEveryDays || 2);
    } else {
      modalTitleEl.textContent = 'New Smart Reminder';
      idInput.value = '';
      titleInput.value = prefill.title || '';
      triggerSelect.value = prefill.triggerType || 'general';
      taskSelect.value = prefill.taskId || '';
      const defaultDate = prefill.remindAt ? new Date(prefill.remindAt) : new Date(Date.now() + 30 * 60 * 1000);
      dateInput.value = prefill.date || getLocalDateString(defaultDate);
      timeInput.value = prefill.time || `${String(defaultDate.getHours()).padStart(2, '0')}:${String(defaultDate.getMinutes()).padStart(2, '0')}`;
      recurrenceInput.value = prefill.recurrence || 'none';
      repeatDaysInput.value = String(prefill.repeatEveryDays || 2);
    }

    syncCustomRepeatVisibility();
    onToggleModal('reminder-modal', true);
    titleInput.focus();
  }

  async function snoozeReminder(id, minutes = 15) {
    const reminders = await getAllRecords(STORES.REMINDERS);
    const rem = reminders.find((r) => r.id === id);
    if (!rem) return;

    const updated = snoozeReminderRecord(rem, minutes);
    await putRecord(STORES.REMINDERS, updated);
    await logReminderHistory({
      reminderId: rem.id,
      title: rem.title,
      category: rem.triggerType || 'general',
      action: 'snoozed',
      details: `Snoozed for ${minutes}m`
    });

    if (activeBannerReminderId === id) {
      bannerEl.classList.add('hidden');
      activeBannerReminderId = null;
    }
    showToast(`Reminder snoozed for ${minutes} minutes.`, 'info');
    await onDataChanged();
  }

  async function dismissReminder(id) {
    const reminders = await getAllRecords(STORES.REMINDERS);
    const rem = reminders.find((r) => r.id === id);
    if (!rem) return;

    const nowMs = Date.now();
    await putRecord(STORES.REMINDERS, {
      ...rem,
      status: 'dismissed',
      dismissedAt: nowMs,
      updatedAt: nowMs
    });

    await logReminderHistory({
      reminderId: rem.id,
      title: rem.title,
      category: rem.triggerType || 'general',
      action: 'dismissed',
      details: 'Dismissed by user'
    });

    const nextAt = computeNextReminderAt(rem.remindAt, rem.recurrence, rem.repeatEveryDays);
    if (nextAt) {
      await putRecord(STORES.REMINDERS, {
        id: generateId('rem'),
        taskId: rem.taskId || '',
        triggerType: rem.triggerType || 'general',
        title: rem.title,
        remindAt: nextAt,
        recurrence: rem.recurrence,
        repeatEveryDays: rem.repeatEveryDays || 2,
        status: 'pending',
        createdAt: nowMs,
        updatedAt: nowMs,
        snoozedUntil: null
      });
      showToast(`Dismissed. Next reminder scheduled for ${formatDateTime(nextAt)}.`, 'success');
    } else {
      showToast('Reminder dismissed.', 'info');
    }

    if (activeBannerReminderId === id) {
      bannerEl.classList.add('hidden');
      activeBannerReminderId = null;
    }

    await onDataChanged();
  }

  async function deleteReminder(id) {
    const confirmed = await confirmAction({
      title: 'Delete Reminder',
      message: 'Remove this reminder permanently?',
      confirmText: 'Delete'
    });
    if (!confirmed) return;

    await deleteRecord(STORES.REMINDERS, id);
    if (activeBannerReminderId === id) {
      bannerEl.classList.add('hidden');
      activeBannerReminderId = null;
    }
    showToast('Reminder deleted.', 'info');
    await onDataChanged();
  }

  function showLiveBanner(rem, isMissed) {
    activeBannerReminderId = rem.id;
    bannerTitleEl.textContent = isMissed ? 'Missed Reminder' : 'Reminder Due Now';
    bannerBodyEl.textContent = `${rem.title} (${formatDateTime(rem.effectiveTime || rem.remindAt)})`;
    bannerEl.classList.remove('hidden');
  }

  async function runSchedulerTick(forceUnfinishedCheck = false) {
    const nowMs = Date.now();
    const reminders = await getAllRecords(STORES.REMINDERS);
    const { dueNow, missed } = evaluateReminders(reminders, nowMs);

    for (const rem of dueNow) {
      const key = buildNotificationKey('reminder', rem.id, rem.effectiveTime);
      const fired = await dispatchNotification({
        key,
        type: 'reminder',
        refId: rem.id,
        category: rem.triggerType || 'general',
        title: TRIGGER_LABELS[rem.triggerType] || 'LifeTrack Reminder',
        body: rem.title
      });
      if (fired) {
        showLiveBanner(rem, false);
      }
    }

    if (missed.length > 0) {
      const firstMissed = missed[0];
      showLiveBanner(firstMissed, true);
      const key = buildNotificationKey('missed', firstMissed.id, firstMissed.effectiveTime);
      await dispatchNotification({
        key,
        type: 'missed',
        refId: firstMissed.id,
        category: firstMissed.triggerType || 'general',
        title: `Missed Reminder (${missed.length})`,
        body: `${firstMissed.title} — was due ${formatDateTime(firstMissed.effectiveTime)}`
      });
    }

    const settings = loadSettings();
    const intervalMs = (settings.unfinishedCheckIntervalMin || 30) * 60 * 1000;
    if (forceUnfinishedCheck || (settings.smartNudgesEnabled && nowMs - lastUnfinishedCheckMs >= intervalMs)) {
      lastUnfinishedCheckMs = nowMs;
      const tasks = await getAllRecords(STORES.TASKS);
      const nudge = buildUnfinishedTaskNudge(tasks, nowMs);
      if (nudge) {
        const dispatched = await dispatchNotification({
          key: nudge.key,
          type: 'nudge',
          refId: 'unfinished',
          category: 'nudge',
          title: nudge.title,
          body: nudge.body,
          cooldownMs: intervalMs,
          bypassQuietHours: forceUnfinishedCheck
        });
        if (!dispatched && forceUnfinishedCheck) {
          showToast(`${nudge.title}: ${nudge.body}`, 'info', 5000);
        }
      } else if (forceUnfinishedCheck) {
        showToast('No pending tasks right now.', 'success');
      }
    }
  }

  function startEngine() {
    if (engineIntervalId) clearInterval(engineIntervalId);
    runSchedulerTick(false);
    engineIntervalId = setInterval(() => runSchedulerTick(false), 20 * 1000);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        runSchedulerTick(false);
      }
    });
    window.addEventListener('focus', () => runSchedulerTick(false));
  }

  function renderReminderCard(rem, bucket) {
    const badge =
      bucket === 'missed'
        ? '<span class="pill pill-danger">Missed</span>'
        : bucket === 'upcoming'
          ? '<span class="pill">Scheduled</span>'
          : '<span class="pill pill-muted">Dismissed</span>';

    const triggerLabel = TRIGGER_LABELS[rem.triggerType] || 'Custom Reminder';
    const repeatLabel =
      rem.recurrence === 'custom'
        ? `Every ${rem.repeatEveryDays || 2}d`
        : rem.recurrence && rem.recurrence !== 'none'
          ? `Repeats ${rem.recurrence}`
          : '';

    return `
      <article class="item-card" data-reminder-id="${escapeHtml(rem.id)}">
        <div class="item-content">
          <div class="item-title">${escapeHtml(rem.title)}</div>
          <div class="item-meta">
            ${badge}
            <span class="pill pill-muted">${escapeHtml(triggerLabel)}</span>
            <span class="pill pill-muted">${escapeHtml(formatDateTime(rem.effectiveTime || rem.remindAt))}</span>
            ${repeatLabel ? `<span class="pill pill-success">${escapeHtml(repeatLabel)}</span>` : ''}
          </div>
        </div>
        <div class="item-actions">
          ${bucket !== 'dismissed' ? `
            <button type="button" class="btn btn-secondary btn-sm" data-action="snooze-10">10m</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="snooze-15">15m</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="snooze-60">1h</button>
            <button type="button" class="btn btn-primary btn-sm" data-action="dismiss">Dismiss</button>
          ` : ''}
          <button type="button" class="btn btn-ghost btn-sm" data-action="edit">Edit</button>
          <button type="button" class="btn btn-danger btn-sm" data-action="delete">Delete</button>
        </div>
      </article>
    `;
  }

  async function render() {
    updatePermissionBanner();
    const [reminders, history] = await Promise.all([
      getAllRecords(STORES.REMINDERS),
      getAllRecords(STORES.REMINDER_HISTORY).catch(() => [])
    ]);
    const { dueNow, missed, upcoming, dismissed } = evaluateReminders(reminders);

    const activeAttention = [...dueNow, ...missed];
    missedCountEl.textContent = String(activeAttention.length);
    upcomingCountEl.textContent = String(upcoming.length);
    dismissedCountEl.textContent = String(dismissed.length);

    missedListEl.innerHTML = activeAttention.length
      ? activeAttention.map((r) => renderReminderCard(r, 'missed')).join('')
      : '<div class="empty-state">No missed or due reminders. You are on schedule.</div>';

    upcomingListEl.innerHTML = upcoming.length
      ? upcoming.map((r) => renderReminderCard(r, 'upcoming')).join('')
      : '<div class="empty-state">No upcoming reminders scheduled.</div>';

    dismissedListEl.innerHTML = dismissed.length
      ? dismissed.slice(0, 15).map((r) => renderReminderCard(r, 'dismissed')).join('')
      : '<div class="empty-state">Dismissed reminders will appear here.</div>';

    if (historyListEl && historyCountEl) {
      const sortedHist = [...history].sort((a, b) => b.timestamp - a.timestamp).slice(0, 25);
      historyCountEl.textContent = String(sortedHist.length);
      historyListEl.innerHTML = sortedHist.length
        ? sortedHist.map((h) => `
            <div class="timeblock-item">
              <div class="item-content">
                <div class="item-title">${escapeHtml(h.title)}</div>
                <div class="item-meta">
                  <span class="pill">${escapeHtml(h.action)}</span>
                  <span class="pill pill-muted">${escapeHtml(TRIGGER_LABELS[h.category] || h.category || 'general')}</span>
                  <span class="muted text-xs">${escapeHtml(formatDateTime(h.timestamp))}</span>
                </div>
              </div>
            </div>
          `).join('')
        : '<div class="empty-state">Reminder alerts, snoozes, and dismissals will be logged here.</div>';
    }
  }

  permBtn.addEventListener('click', async () => {
    const result = await requestNotificationPermission();
    updatePermissionBanner();
    if (result === 'granted') {
      showToast('Browser notifications enabled.', 'success');
    } else if (result === 'denied') {
      showToast('Notifications were blocked by the browser.', 'warning');
    }
  });

  if (testBtn) {
    testBtn.addEventListener('click', async () => {
      const perm = await requestNotificationPermission();
      updatePermissionBanner();
      await dispatchNotification({
        key: `test:${Date.now()}`,
        type: 'test',
        refId: 'test',
        category: 'general',
        title: 'LifeTrack Reminder Test',
        body: perm === 'granted'
          ? 'System notification test succeeded while app is open.'
          : 'In-app reminder banner test succeeded (enable browser permission for OS alerts).',
        cooldownMs: 0,
        bypassQuietHours: true
      });
      await onDataChanged();
    });
  }

  addBtn.addEventListener('click', () => openReminderModal());
  checkUnfinishedBtn.addEventListener('click', () => runSchedulerTick(true));
  recurrenceInput.addEventListener('change', syncCustomRepeatVisibility);

  bannerSnoozeBtn.addEventListener('click', () => {
    if (activeBannerReminderId) snoozeReminder(activeBannerReminderId, 15);
  });
  bannerDismissBtn.addEventListener('click', () => {
    if (activeBannerReminderId) dismissReminder(activeBannerReminderId);
  });

  const handleListAction = async (e) => {
    const btn = e.target.closest('[data-action]');
    const card = e.target.closest('[data-reminder-id]');
    if (!btn || !card) return;
    const id = card.dataset.reminderId;
    const action = btn.dataset.action;

    if (action === 'snooze-10') await snoozeReminder(id, 10);
    else if (action === 'snooze-15') await snoozeReminder(id, 15);
    else if (action === 'snooze-60') await snoozeReminder(id, 60);
    else if (action === 'dismiss') await dismissReminder(id);
    else if (action === 'delete') await deleteReminder(id);
    else if (action === 'edit') {
      const all = await getAllRecords(STORES.REMINDERS);
      const found = all.find((r) => r.id === id);
      if (found) await openReminderModal(found);
    }
  };

  missedListEl.addEventListener('click', handleListAction);
  upcomingListEl.addEventListener('click', handleListAction);
  dismissedListEl.addEventListener('click', handleListAction);

  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = titleInput.value.trim();
    const remindAt = combineDateTimeToMs(dateInput.value, timeInput.value);
    if (!title || !remindAt) return;

    const nowMs = Date.now();
    const existingId = idInput.value;
    let existing = null;
    if (existingId) {
      const all = await getAllRecords(STORES.REMINDERS);
      existing = all.find((r) => r.id === existingId) || null;
    }

    await putRecord(STORES.REMINDERS, {
      id: existingId || generateId('rem'),
      taskId: taskSelect.value || '',
      triggerType: triggerSelect.value || 'general',
      title,
      remindAt,
      recurrence: recurrenceInput.value || 'none',
      repeatEveryDays: Math.max(1, Number(repeatDaysInput.value) || 2),
      status: 'pending',
      createdAt: existing ? existing.createdAt : nowMs,
      updatedAt: nowMs,
      snoozedUntil: null
    });

    onToggleModal('reminder-modal', false);
    showToast(existingId ? 'Reminder updated.' : 'Reminder scheduled.', 'success');
    await onDataChanged();
    runSchedulerTick(false);
  });

  return {
    render,
    openReminderModal,
    snoozeReminder,
    dismissReminder,
    startEngine,
    runSchedulerTick
  };
}
