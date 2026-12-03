/**
 * LifeTrack — Focus Timer (Pomodoro) & Study/Work Session History
 * Tracks deep focus sessions offline in IndexedDB and updates linked tasks' actualMinutes.
 */

import {
  addDays,
  escapeHtml,
  formatDateTime,
  formatDurationMinutes,
  generateId,
  getLocalDateString,
  showToast
} from './utils.js';
import { STORES, deleteRecord, getAllRecords, getRecord, putRecord } from './database.js';
import { loadSettings, saveSettings } from './settings.js';
import { buildNotificationKey, dispatchNotification } from './notifications.js';

/**
 * Formats seconds as MM:SS.
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatTimerSeconds(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Summarizes focus minutes for today and the last 7 days.
 * @param {object[]} sessions
 * @param {string} [todayStr]
 * @returns {{ todayMinutes: number, weekMinutes: number, totalSessions: number }}
 */
export function computeFocusSummary(sessions = [], todayStr = getLocalDateString()) {
  const weekStart = addDays(todayStr, -6);
  let todayMinutes = 0;
  let weekMinutes = 0;

  for (const s of sessions) {
    if (s.mode && s.mode !== 'focus') continue;
    const mins = Number(s.durationMinutes) || 0;
    if (s.date === todayStr) todayMinutes += mins;
    if (s.date >= weekStart && s.date <= todayStr) weekMinutes += mins;
  }

  return {
    todayMinutes,
    weekMinutes,
    totalSessions: sessions.filter((s) => !s.mode || s.mode === 'focus').length
  };
}

export function createFocusController({ onDataChanged, confirmAction }) {
  const displayEl = document.getElementById('focus-timer-display');
  const modeLabelEl = document.getElementById('focus-mode-label');
  const taskSelectEl = document.getElementById('focus-task-select');
  const categorySelectEl = document.getElementById('focus-category-select');
  const customMinsInput = document.getElementById('focus-custom-mins');
  const notesInputEl = document.getElementById('focus-session-notes');

  const startPauseBtn = document.getElementById('focus-start-btn');
  const completeEarlyBtn = document.getElementById('focus-log-now-btn');
  const resetBtn = document.getElementById('focus-reset-btn');
  const presetGroupEl = document.getElementById('focus-presets');

  const todayMinsEl = document.getElementById('focus-stat-today');
  const weekMinsEl = document.getElementById('focus-stat-week');
  const totalCountEl = document.getElementById('focus-stat-count');
  const historyListEl = document.getElementById('focus-history-list');

  let mode = 'focus'; // 'focus' | 'short_break' | 'long_break'
  let plannedMinutes = loadSettings().focusMinutes || 25;
  let remainingSeconds = plannedMinutes * 60;
  let running = false;
  let startedAtMs = null;
  let targetEndMs = null;
  let timerId = null;

  function updateDisplay() {
    displayEl.textContent = formatTimerSeconds(remainingSeconds);
    modeLabelEl.textContent =
      mode === 'focus'
        ? 'Focus Session'
        : mode === 'short_break'
          ? 'Short Break'
          : 'Long Break';
    startPauseBtn.textContent = running ? 'Pause' : remainingSeconds < plannedMinutes * 60 ? 'Resume' : 'Start Focus';
  }

  function setPreset(nextMode, minutes) {
    if (running) {
      clearInterval(timerId);
      running = false;
    }
    mode = nextMode;
    plannedMinutes = Math.max(1, Number(minutes) || 25);
    remainingSeconds = plannedMinutes * 60;
    startedAtMs = null;
    targetEndMs = null;
    if (customMinsInput) customMinsInput.value = String(plannedMinutes);

    presetGroupEl.querySelectorAll('[data-focus-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.focusMode === nextMode);
    });
    updateDisplay();
  }

  async function saveCompletedSession(elapsedMinutes) {
    const mins = Math.max(1, Math.round(elapsedMinutes));
    const nowMs = Date.now();
    const taskId = taskSelectEl.value || '';
    let taskTitle = '';

    if (taskId) {
      const task = await getRecord(STORES.TASKS, taskId).catch(() => null);
      if (task) {
        taskTitle = task.title;
        if (mode === 'focus') {
          await putRecord(STORES.TASKS, {
            ...task,
            actualMinutes: (Number(task.actualMinutes) || 0) + mins,
            updatedAt: nowMs
          });
        }
      }
    }

    await putRecord(STORES.SESSIONS, {
      id: generateId('sess'),
      mode,
      taskId,
      taskTitle,
      category: categorySelectEl.value || 'Study',
      durationMinutes: mins,
      notes: notesInputEl.value.trim(),
      date: getLocalDateString(new Date(nowMs)),
      startedAt: startedAtMs || nowMs - mins * 60 * 1000,
      completedAt: nowMs
    });

    if (notesInputEl) notesInputEl.value = '';
    await onDataChanged();
  }

  async function onTimerFinished() {
    clearInterval(timerId);
    running = false;
    remainingSeconds = 0;
    updateDisplay();

    await saveCompletedSession(plannedMinutes);
    await dispatchNotification({
      key: buildNotificationKey('focus', mode, Date.now()),
      type: 'reminder',
      refId: 'focus_timer',
      category: 'study_session',
      title: mode === 'focus' ? 'Focus Session Complete' : 'Break Complete',
      body: mode === 'focus'
        ? `Logged ${plannedMinutes} minutes of focused work.`
        : 'Break finished. Ready for your next focus block.',
      cooldownMs: 0,
      bypassQuietHours: true
    });

    setPreset(mode, plannedMinutes);
  }

  function toggleStartPause() {
    if (running) {
      clearInterval(timerId);
      running = false;
      remainingSeconds = Math.max(0, Math.ceil((targetEndMs - Date.now()) / 1000));
      updateDisplay();
      return;
    }

    if (!startedAtMs) startedAtMs = Date.now();
    targetEndMs = Date.now() + remainingSeconds * 1000;
    running = true;
    updateDisplay();

    timerId = setInterval(() => {
      const diffSec = Math.ceil((targetEndMs - Date.now()) / 1000);
      if (diffSec <= 0) {
        onTimerFinished();
      } else {
        remainingSeconds = diffSec;
        updateDisplay();
      }
    }, 500);
  }

  async function render() {
    const [tasks, sessions] = await Promise.all([
      getAllRecords(STORES.TASKS),
      getAllRecords(STORES.SESSIONS)
    ]);

    const currentTaskId = taskSelectEl.value;
    const pendingTasks = tasks.filter((t) => !t.completed);
    taskSelectEl.innerHTML = '<option value="">General Study / Work Session</option>' +
      pendingTasks.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.title)}</option>`).join('');
    if (currentTaskId && pendingTasks.some((t) => t.id === currentTaskId)) {
      taskSelectEl.value = currentTaskId;
    }

    const summary = computeFocusSummary(sessions);
    todayMinsEl.textContent = formatDurationMinutes(summary.todayMinutes);
    weekMinsEl.textContent = formatDurationMinutes(summary.weekMinutes);
    totalCountEl.textContent = String(summary.totalSessions);

    const sorted = [...sessions].sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0)).slice(0, 20);
    historyListEl.innerHTML = sorted.length
      ? sorted.map((s) => `
          <article class="item-card" data-session-id="${escapeHtml(s.id)}">
            <div class="item-content">
              <div class="item-title">${escapeHtml(s.taskTitle || `${s.category || 'Study'} Session`)}</div>
              ${s.notes ? `<p class="item-desc">${escapeHtml(s.notes)}</p>` : ''}
              <div class="item-meta">
                <span class="pill">${escapeHtml(s.mode === 'focus' ? 'Focus' : 'Break')}</span>
                <span class="pill pill-muted">${formatDurationMinutes(s.durationMinutes)}</span>
                <span class="pill pill-muted">${escapeHtml(s.category || 'Study')}</span>
                <span class="muted text-xs">${escapeHtml(formatDateTime(s.completedAt))}</span>
              </div>
            </div>
            <div class="item-actions">
              <button type="button" class="btn btn-danger btn-sm" data-action="delete-session">Delete</button>
            </div>
          </article>
        `).join('')
      : '<div class="empty-state">Complete a focus timer or click Log Session to build your study and work history.</div>';

    updateDisplay();
  }

  presetGroupEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-focus-mode]');
    if (!btn) return;
    const s = loadSettings();
    const m = btn.dataset.focusMode;
    const mins = m === 'focus' ? s.focusMinutes : m === 'short_break' ? s.shortBreakMinutes : s.longBreakMinutes;
    setPreset(m, mins);
  });

  if (customMinsInput) {
    customMinsInput.addEventListener('change', () => {
      const val = Math.max(1, Math.min(180, Number(customMinsInput.value) || 25));
      if (mode === 'focus') saveSettings({ focusMinutes: val });
      setPreset(mode, val);
    });
  }

  startPauseBtn.addEventListener('click', toggleStartPause);

  resetBtn.addEventListener('click', () => {
    setPreset(mode, plannedMinutes);
  });

  completeEarlyBtn.addEventListener('click', async () => {
    const elapsedSec = plannedMinutes * 60 - remainingSeconds;
    const elapsedMins = elapsedSec >= 60 ? Math.round(elapsedSec / 60) : plannedMinutes;
    if (running) {
      clearInterval(timerId);
      running = false;
    }
    await saveCompletedSession(elapsedMins);
    showToast(`Logged ${elapsedMins} minute session.`, 'success');
    setPreset(mode, plannedMinutes);
  });

  historyListEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action="delete-session"]');
    const card = e.target.closest('[data-session-id]');
    if (!btn || !card) return;

    const ok = await confirmAction({
      title: 'Delete Session Log',
      message: 'Remove this session from your history?',
      confirmText: 'Delete'
    });
    if (!ok) return;

    await deleteRecord(STORES.SESSIONS, card.dataset.sessionId);
    await onDataChanged();
  });

  return {
    render,
    focusTask(taskId) {
      if (taskSelectEl) {
        taskSelectEl.value = taskId;
      }
      setPreset('focus', loadSettings().focusMinutes || 25);
    }
  };
}
