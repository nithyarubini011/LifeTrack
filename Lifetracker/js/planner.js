/**
 * LifeTrack — Daily Planner (Time-Blocking, Goals, Review & Tomorrow Prep)
 */

import { addDays, escapeHtml, generateId, getLocalDateString, showToast, svgCheckIcon } from './utils.js';
import { STORES, getRecord, putRecord } from './database.js';

/**
 * Classifies a HH:MM start time into 'morning', 'afternoon', or 'evening'.
 * @param {string} startTime
 * @returns {'morning'|'afternoon'|'evening'}
 */
export function classifyTimeBlockPeriod(startTime = '09:00') {
  const hour = Number(String(startTime).split(':')[0]);
  if (Number.isNaN(hour) || hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

/**
 * Sorts time blocks chronologically by startTime, then endTime.
 * @param {object[]} blocks
 * @returns {object[]}
 */
export function sortTimeBlocks(blocks = []) {
  return [...blocks].sort((a, b) => {
    const startCmp = (a.startTime || '').localeCompare(b.startTime || '');
    if (startCmp !== 0) return startCmp;
    return (a.endTime || '').localeCompare(b.endTime || '');
  });
}

/**
 * Creates a clean empty planner record for a YYYY-MM-DD date.
 * @param {string} dateStr
 */
export function createEmptyPlannerDay(dateStr) {
  return {
    date: dateStr,
    timeBlocks: [],
    goals: [],
    review: {
      mood: 'good',
      wins: '',
      challenges: ''
    },
    tomorrowPrep: ''
  };
}

/* ==========================================================================
   Daily Planner DOM Controller
   ========================================================================== */

export function createPlannerController({ onDataChanged, onToggleModal, onScheduleBlockReminder }) {
  let selectedDate = getLocalDateString();
  let writeQueue = Promise.resolve();

  const dateInput = document.getElementById('planner-date-input');
  const todayBtn = document.getElementById('planner-today-btn');
  const tomorrowBtn = document.getElementById('planner-tomorrow-btn');

  const morningListEl = document.getElementById('planner-morning-list');
  const afternoonListEl = document.getElementById('planner-afternoon-list');
  const eveningListEl = document.getElementById('planner-evening-list');

  const goalsPillEl = document.getElementById('planner-goals-pill');
  const goalFormEl = document.getElementById('planner-goal-form');
  const goalInputEl = document.getElementById('planner-goal-input');
  const goalsListEl = document.getElementById('planner-goals-list');

  const reviewFormEl = document.getElementById('planner-review-form');
  const reviewStatusEl = document.getElementById('planner-review-status');
  const moodSelectEl = document.getElementById('planner-mood');
  const winsInputEl = document.getElementById('planner-wins');
  const challengesInputEl = document.getElementById('planner-challenges');

  const prepFormEl = document.getElementById('planner-prep-form');
  const tomorrowNotesEl = document.getElementById('planner-tomorrow-notes');
  const carryGoalBtn = document.getElementById('planner-carry-goal-btn');

  const tbFormEl = document.getElementById('timeblock-form');
  const tbTitleEl = document.getElementById('timeblock-title-input');
  const tbStartEl = document.getElementById('timeblock-start-input');
  const tbEndEl = document.getElementById('timeblock-end-input');
  const tbCatEl = document.getElementById('timeblock-category-input');

  async function loadDay(dateStr = selectedDate) {
    const rec = await getRecord(STORES.PLANNER, dateStr);
    return rec ? { ...createEmptyPlannerDay(dateStr), ...rec } : createEmptyPlannerDay(dateStr);
  }

  /**
   * Serializes read-modify-write updates to prevent concurrent form submissions
   * from overwriting each other's changes.
   */
  function updateDay(dateStr, mutator) {
    writeQueue = writeQueue.then(async () => {
      const day = await loadDay(dateStr);
      mutator(day);
      await putRecord(STORES.PLANNER, day);
    });
    return writeQueue.then(() => onDataChanged());
  }

  function openTimeBlockModal(period = 'morning') {
    tbFormEl.reset();
    if (period === 'morning') {
      tbStartEl.value = '08:00';
      tbEndEl.value = '09:30';
    } else if (period === 'afternoon') {
      tbStartEl.value = '13:30';
      tbEndEl.value = '15:00';
    } else {
      tbStartEl.value = '18:30';
      tbEndEl.value = '20:00';
    }
    onToggleModal('timeblock-modal', true);
    tbTitleEl.focus();
  }

  function renderPeriodBlocks(container, blocks) {
    if (blocks.length === 0) {
      container.innerHTML = '<div class="empty-state">No time blocks scheduled.</div>';
      return;
    }

    container.innerHTML = blocks.map((b) => `
      <div class="timeblock-item ${b.completed ? 'is-completed' : ''}" data-block-id="${escapeHtml(b.id)}">
        <div class="item-main">
          <button type="button" class="check-toggle ${b.completed ? 'checked' : ''}" data-action="toggle-block" aria-label="Toggle block complete">
            ${b.completed ? svgCheckIcon() : ''}
          </button>
          <div class="item-content">
            <div class="timeblock-time">${escapeHtml(b.startTime)} - ${escapeHtml(b.endTime)}</div>
            <div class="item-title">${escapeHtml(b.title)}</div>
            <span class="pill pill-muted">${escapeHtml(b.category || 'Study')}</span>
          </div>
        </div>
        <div class="item-actions">
          ${onScheduleBlockReminder ? `<button type="button" class="btn btn-ghost btn-sm" data-action="remind-block" data-start="${escapeHtml(b.startTime)}" data-title="${escapeHtml(b.title)}">Remind</button>` : ''}
          <button type="button" class="btn btn-ghost btn-sm" data-action="delete-block" aria-label="Remove block">Remove</button>
        </div>
      </div>
    `).join('');
  }

  async function render() {
    dateInput.value = selectedDate;
    const day = await loadDay(selectedDate);
    const sorted = sortTimeBlocks(day.timeBlocks);

    const morning = sorted.filter((b) => classifyTimeBlockPeriod(b.startTime) === 'morning');
    const afternoon = sorted.filter((b) => classifyTimeBlockPeriod(b.startTime) === 'afternoon');
    const evening = sorted.filter((b) => classifyTimeBlockPeriod(b.startTime) === 'evening');

    renderPeriodBlocks(morningListEl, morning);
    renderPeriodBlocks(afternoonListEl, afternoon);
    renderPeriodBlocks(eveningListEl, evening);

    // Daily Goals
    const completedGoals = day.goals.filter((g) => g.completed).length;
    goalsPillEl.textContent = `${completedGoals} / ${day.goals.length}`;
    goalsListEl.innerHTML = day.goals.length
      ? day.goals.map((g) => `
          <div class="timeblock-item ${g.completed ? 'is-completed' : ''}" data-goal-id="${escapeHtml(g.id)}">
            <div class="item-main">
              <button type="button" class="check-toggle ${g.completed ? 'checked' : ''}" data-action="toggle-goal" aria-label="Toggle goal complete">
                ${g.completed ? svgCheckIcon() : ''}
              </button>
              <span class="item-title">${escapeHtml(g.text)}</span>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" data-action="delete-goal" aria-label="Remove goal">Remove</button>
          </div>
        `).join('')
      : '<div class="empty-state">Add 1–3 key goals for this day.</div>';

    // Review & Tomorrow Prep
    moodSelectEl.value = day.review?.mood || 'good';
    winsInputEl.value = day.review?.wins || '';
    challengesInputEl.value = day.review?.challenges || '';
    tomorrowNotesEl.value = day.tomorrowPrep || '';
  }

  // Event bindings
  dateInput.addEventListener('change', () => {
    if (dateInput.value) {
      selectedDate = dateInput.value;
      render();
    }
  });

  todayBtn.addEventListener('click', () => {
    selectedDate = getLocalDateString();
    render();
  });

  tomorrowBtn.addEventListener('click', () => {
    selectedDate = addDays(getLocalDateString(), 1);
    render();
  });

  document.querySelectorAll('.add-block-btn').forEach((btn) => {
    btn.addEventListener('click', () => openTimeBlockModal(btn.dataset.period));
  });

  tbFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = tbTitleEl.value.trim();
    const startTime = tbStartEl.value;
    const endTime = tbEndEl.value;
    const category = tbCatEl.value;
    if (!title || !startTime || !endTime) return;

    if (endTime <= startTime) {
      showToast('End time should be after start time.', 'warning');
      return;
    }

    const targetDate = selectedDate;
    onToggleModal('timeblock-modal', false);
    await updateDay(targetDate, (day) => {
      day.timeBlocks.push({
        id: generateId('blk'),
        title,
        startTime,
        endTime,
        category,
        completed: false
      });
    });
    showToast('Time block added.', 'success');
  });

  const handleBlockListClick = async (e) => {
    const btn = e.target.closest('[data-action]');
    const item = e.target.closest('[data-block-id]');
    if (!btn || !item) return;

    const blockId = item.dataset.blockId;
    const action = btn.dataset.action;
    const targetDate = selectedDate;

    if (action === 'toggle-block') {
      await updateDay(targetDate, (day) => {
        day.timeBlocks = day.timeBlocks.map((b) =>
          b.id === blockId ? { ...b, completed: !b.completed } : b
        );
      });
    } else if (action === 'remind-block' && onScheduleBlockReminder) {
      onScheduleBlockReminder({
        date: targetDate,
        startTime: btn.dataset.start,
        title: btn.dataset.title
      });
    } else if (action === 'delete-block') {
      await updateDay(targetDate, (day) => {
        day.timeBlocks = day.timeBlocks.filter((b) => b.id !== blockId);
      });
      showToast('Time block removed.', 'info');
    }
  };

  morningListEl.addEventListener('click', handleBlockListClick);
  afternoonListEl.addEventListener('click', handleBlockListClick);
  eveningListEl.addEventListener('click', handleBlockListClick);

  goalFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = goalInputEl.value.trim();
    if (!text) return;

    const targetDate = selectedDate;
    goalInputEl.value = '';
    await updateDay(targetDate, (day) => {
      day.goals.push({
        id: generateId('goal'),
        text,
        completed: false
      });
    });
  });

  goalsListEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    const item = e.target.closest('[data-goal-id]');
    if (!btn || !item) return;

    const goalId = item.dataset.goalId;
    const action = btn.dataset.action;
    const targetDate = selectedDate;

    if (action === 'toggle-goal') {
      await updateDay(targetDate, (day) => {
        day.goals = day.goals.map((g) =>
          g.id === goalId ? { ...g, completed: !g.completed } : g
        );
      });
    } else if (action === 'delete-goal') {
      await updateDay(targetDate, (day) => {
        day.goals = day.goals.filter((g) => g.id !== goalId);
      });
    }
  });

  reviewFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const targetDate = selectedDate;
    const review = {
      mood: moodSelectEl.value,
      wins: winsInputEl.value.trim(),
      challenges: challengesInputEl.value.trim()
    };
    await updateDay(targetDate, (day) => {
      day.review = review;
    });
    reviewStatusEl.textContent = 'Saved locally';
    showToast('Daily review saved.', 'success');
  });

  prepFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const targetDate = selectedDate;
    const tomorrowPrep = tomorrowNotesEl.value.trim();
    await updateDay(targetDate, (day) => {
      day.tomorrowPrep = tomorrowPrep;
    });
    showToast("Tomorrow's preparation notes saved.", 'success');
  });

  carryGoalBtn.addEventListener('click', async () => {
    const lines = tomorrowNotesEl.value
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      showToast('Write a priority line first before sending it to tomorrow.', 'warning');
      return;
    }

    const nextDate = addDays(selectedDate, 1);
    const nextDay = await loadDay(nextDate);
    nextDay.goals.push({
      id: generateId('goal'),
      text: lines[0].slice(0, 140),
      completed: false
    });

    const currentDay = await loadDay(selectedDate);
    currentDay.tomorrowPrep = tomorrowNotesEl.value.trim();
    await putRecord(STORES.PLANNER, currentDay);
    await putRecord(STORES.PLANNER, nextDay);
    await onDataChanged();
    showToast(`Added "${lines[0].slice(0, 40)}" to ${nextDate}'s goals!`, 'success');
  });

  return {
    render,
    setDate(dateStr) {
      selectedDate = dateStr || getLocalDateString();
      render();
    }
  };
}
