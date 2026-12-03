/**
 * LifeTrack — Habit Tracker & Streak Calculation
 * Implements Algorithm G: Habit Streak Calculation Algorithm.
 */

import { addDays, escapeHtml, generateId, getLocalDateString, showToast, svgCheckIcon } from './utils.js';
import { STORES, deleteRecord, getAllRecords, putRecord } from './database.js';

/**
 * ALGORITHM G: Habit Streak Calculation Algorithm
 * Given an array of YYYY-MM-DD completion dates and today's date:
 * - Current streak: consecutive days ending today (or yesterday if today is not yet marked).
 * - Longest streak: maximum consecutive run across all recorded dates.
 * - Weekly & monthly completion rates over the last 7 and 30 days.
 *
 * @param {string[]} completedDates
 * @param {string} [todayStr]
 * @returns {{
 *   currentStreak: number,
 *   longestStreak: number,
 *   totalCompletions: number,
 *   weeklyCount: number,
 *   weeklyRate: number,
 *   monthlyCount: number,
 *   monthlyRate: number
 * }}
 */
export function calculateHabitStreaks(completedDates = [], todayStr = getLocalDateString()) {
  const uniqueSet = new Set(
    completedDates.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
  );

  if (uniqueSet.size === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      totalCompletions: 0,
      weeklyCount: 0,
      weeklyRate: 0,
      monthlyCount: 0,
      monthlyRate: 0
    };
  }

  // 1. Current Streak: walk backward from today (or yesterday if today isn't checked yet)
  let currentStreak = 0;
  let cursor = uniqueSet.has(todayStr) ? todayStr : addDays(todayStr, -1);

  if (uniqueSet.has(cursor)) {
    while (uniqueSet.has(cursor)) {
      currentStreak += 1;
      cursor = addDays(cursor, -1);
    }
  }

  // 2. Longest Streak: sort dates ascending and count consecutive 1-day steps
  const sorted = Array.from(uniqueSet).sort();
  let longestStreak = 1;
  let run = 1;

  for (let i = 1; i < sorted.length; i += 1) {
    if (addDays(sorted[i - 1], 1) === sorted[i]) {
      run += 1;
      if (run > longestStreak) longestStreak = run;
    } else {
      run = 1;
    }
  }

  // 3. Weekly (7d) and Monthly (30d) history counts
  let weeklyCount = 0;
  for (let i = 0; i < 7; i += 1) {
    if (uniqueSet.has(addDays(todayStr, -i))) weeklyCount += 1;
  }

  let monthlyCount = 0;
  for (let i = 0; i < 30; i += 1) {
    if (uniqueSet.has(addDays(todayStr, -i))) monthlyCount += 1;
  }

  return {
    currentStreak,
    longestStreak,
    totalCompletions: uniqueSet.size,
    weeklyCount,
    weeklyRate: Math.round((weeklyCount / 7) * 100),
    monthlyCount,
    monthlyRate: Math.round((monthlyCount / 30) * 100)
  };
}

/**
 * Toggles a date inside a habit's completedDates array cleanly.
 * @param {object} habit
 * @param {string} dateStr
 * @returns {object}
 */
export function toggleHabitDateLogic(habit, dateStr) {
  const set = new Set(habit.completedDates || []);
  if (set.has(dateStr)) {
    set.delete(dateStr);
  } else {
    set.add(dateStr);
  }
  return {
    ...habit,
    completedDates: Array.from(set).sort()
  };
}

/**
 * Builds an ordered list of the last N days for UI rendering.
 * @param {string[]} completedDates
 * @param {number} days
 * @param {string} [todayStr]
 * @returns {Array<{ date: string, dayLabel: string, shortNum: string, done: boolean, isToday: boolean }>}
 */
export function getHabitHistoryGrid(completedDates = [], days = 7, todayStr = getLocalDateString()) {
  const set = new Set(completedDates);
  const items = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = addDays(todayStr, -offset);
    const [y, m, d] = date.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    items.push({
      date,
      dayLabel: dt.toLocaleDateString(undefined, { weekday: 'short' }),
      shortNum: String(d),
      done: set.has(date),
      isToday: date === todayStr
    });
  }
  return items;
}

/* ==========================================================================
   Habit Tracker DOM Controller
   ========================================================================== */

export function createHabitController({ onDataChanged, confirmAction, onToggleModal, onScheduleHabitReminder }) {
  const listEl = document.getElementById('habits-list');
  const addBtn = document.getElementById('habits-add-btn');

  const statTotalEl = document.getElementById('habit-stat-total');
  const statTodayEl = document.getElementById('habit-stat-today');
  const statCurrentEl = document.getElementById('habit-stat-current-streak');
  const statLongestEl = document.getElementById('habit-stat-longest-streak');

  const formEl = document.getElementById('habit-form');
  const modalTitleEl = document.getElementById('habit-modal-title');
  const idInput = document.getElementById('habit-id-input');
  const nameInput = document.getElementById('habit-name-input');
  const catInput = document.getElementById('habit-category-input');
  const targetInput = document.getElementById('habit-target-input');
  const cueInput = document.getElementById('habit-cue-input');

  function openHabitModal(habit = null) {
    formEl.reset();
    if (habit) {
      modalTitleEl.textContent = 'Edit Habit';
      idInput.value = habit.id;
      nameInput.value = habit.name;
      catInput.value = habit.category || 'Study';
      targetInput.value = String(habit.targetPerWeek || 7);
      cueInput.value = habit.cue || '';
    } else {
      modalTitleEl.textContent = 'New Habit';
      idInput.value = '';
      targetInput.value = '7';
    }
    onToggleModal('habit-modal', true);
    nameInput.focus();
  }

  async function toggleHabitDate(habitId, dateStr) {
    const habits = await getAllRecords(STORES.HABITS);
    const habit = habits.find((h) => h.id === habitId);
    if (!habit) return;

    const updated = toggleHabitDateLogic(habit, dateStr);
    await putRecord(STORES.HABITS, updated);
    await onDataChanged();
  }

  async function deleteHabit(habitId) {
    const habits = await getAllRecords(STORES.HABITS);
    const habit = habits.find((h) => h.id === habitId);
    if (!habit) return;

    const ok = await confirmAction({
      title: 'Delete Habit',
      message: `Delete habit "${habit.name}" and its streak history?`,
      confirmText: 'Delete Habit'
    });
    if (!ok) return;

    await deleteRecord(STORES.HABITS, habitId);
    showToast('Habit deleted.', 'info');
    await onDataChanged();
  }

  async function render() {
    const habits = await getAllRecords(STORES.HABITS);
    const todayStr = getLocalDateString();

    let doneToday = 0;
    let bestCurrent = 0;
    let bestLongest = 0;

    for (const h of habits) {
      const stats = calculateHabitStreaks(h.completedDates, todayStr);
      if ((h.completedDates || []).includes(todayStr)) doneToday += 1;
      if (stats.currentStreak > bestCurrent) bestCurrent = stats.currentStreak;
      if (stats.longestStreak > bestLongest) bestLongest = stats.longestStreak;
    }

    statTotalEl.textContent = String(habits.length);
    statTodayEl.textContent = habits.length ? `${Math.round((doneToday / habits.length) * 100)}%` : '0%';
    statCurrentEl.textContent = `${bestCurrent}d`;
    statLongestEl.textContent = `${bestLongest}d`;

    if (habits.length === 0) {
      listEl.innerHTML = '<div class="empty-state">No habits tracked yet. Click <strong>+ New Habit</strong> to start building consistency.</div>';
      return;
    }

    listEl.innerHTML = habits.map((habit) => {
      const stats = calculateHabitStreaks(habit.completedDates, todayStr);
      const isDoneToday = (habit.completedDates || []).includes(todayStr);
      const weekGrid = getHabitHistoryGrid(habit.completedDates, 7, todayStr);
      const monthGrid = getHabitHistoryGrid(habit.completedDates, 30, todayStr);
      const weeklyTarget = Number(habit.targetPerWeek || 7);
      const targetProgress = Math.min(100, Math.round((stats.weeklyCount / weeklyTarget) * 100));

      return `
        <article class="card habit-card" data-habit-id="${escapeHtml(habit.id)}">
          <div class="habit-top">
            <div>
              <h3>${escapeHtml(habit.name)}</h3>
              <div class="item-meta">
                <span class="pill">${escapeHtml(habit.category || 'Study')}</span>
                <span class="pill pill-muted">Target: ${weeklyTarget}d / week</span>
                ${habit.cue ? `<span class="muted text-xs">Cue: ${escapeHtml(habit.cue)}</span>` : ''}
              </div>
            </div>
            <div class="item-actions">
              <button type="button" class="btn ${isDoneToday ? 'btn-secondary' : 'btn-primary'} btn-sm" data-action="toggle-today">
                ${isDoneToday ? `${svgCheckIcon()} Done Today` : 'Check In Today'}
              </button>
              ${onScheduleHabitReminder ? '<button type="button" class="btn btn-ghost btn-sm" data-action="remind">Remind</button>' : ''}
              <button type="button" class="btn btn-ghost btn-sm" data-action="edit">Edit</button>
              <button type="button" class="btn btn-danger btn-sm" data-action="delete">Delete</button>
            </div>
          </div>

          <div class="habit-metrics">
            <span>Current Streak: <strong>${stats.currentStreak} day(s)</strong></span>
            <span>Longest Streak: <strong>${stats.longestStreak} day(s)</strong></span>
            <span>Last 7 Days: <strong>${stats.weeklyCount}/${weeklyTarget} (${targetProgress}%)</strong></span>
            <span>Last 30 Days: <strong>${stats.monthlyCount}/30 (${stats.monthlyRate}%)</strong></span>
          </div>

          <div class="bar-track" aria-label="Weekly target progress ${targetProgress}%">
            <div class="bar-fill" style="width: ${targetProgress}%"></div>
          </div>

          <div>
            <p class="muted text-xs" style="margin-bottom:6px;">Weekly Check-In (click any day to toggle)</p>
            <div class="habit-week-row">
              ${weekGrid.map((day) => `
                <button type="button" class="habit-day-btn ${day.done ? 'done' : ''} ${day.isToday ? 'today' : ''}" data-action="toggle-date" data-date="${day.date}">
                  <span>${day.dayLabel}</span>
                  <span>${day.shortNum}</span>
                </button>
              `).join('')}
            </div>
          </div>

          <div>
            <p class="muted text-xs" style="margin-bottom:6px;">30-Day Consistency History</p>
            <div class="habit-heatmap" aria-label="30-day habit history">
              ${monthGrid.map((day) => `
                <span class="heat-cell ${day.done ? 'done' : ''}" title="${day.date}: ${day.done ? 'Completed' : 'Missed'}"></span>
              `).join('')}
            </div>
          </div>
        </article>
      `;
    }).join('');
  }

  addBtn.addEventListener('click', () => openHabitModal());

  listEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    const card = e.target.closest('[data-habit-id]');
    if (!btn || !card) return;

    const habitId = card.dataset.habitId;
    const action = btn.dataset.action;

    if (action === 'toggle-today') {
      await toggleHabitDate(habitId, getLocalDateString());
    } else if (action === 'toggle-date') {
      await toggleHabitDate(habitId, btn.dataset.date);
    } else if (action === 'remind' && onScheduleHabitReminder) {
      const all = await getAllRecords(STORES.HABITS);
      const found = all.find((h) => h.id === habitId);
      if (found) onScheduleHabitReminder(found);
    } else if (action === 'edit') {
      const all = await getAllRecords(STORES.HABITS);
      const found = all.find((h) => h.id === habitId);
      if (found) openHabitModal(found);
    } else if (action === 'delete') {
      await deleteHabit(habitId);
    }
  });

  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    if (!name) return;

    const existingId = idInput.value;
    let existing = null;
    if (existingId) {
      const all = await getAllRecords(STORES.HABITS);
      existing = all.find((h) => h.id === existingId) || null;
    }

    await putRecord(STORES.HABITS, {
      id: existingId || generateId('habit'),
      name,
      category: catInput.value,
      targetPerWeek: Number(targetInput.value) || 7,
      cue: cueInput.value.trim(),
      completedDates: existing ? existing.completedDates : [],
      createdAt: existing ? existing.createdAt : Date.now()
    });

    onToggleModal('habit-modal', false);
    showToast(existingId ? 'Habit updated.' : 'Habit created.', 'success');
    await onDataChanged();
  });

  return {
    render,
    openHabitModal
  };
}
