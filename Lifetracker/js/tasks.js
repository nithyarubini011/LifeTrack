/**
 * LifeTrack — Smart Task Manager & Task Algorithms
 * Implements Algorithms A, B, C, D, F plus Subtasks, Dependencies, Time Tracking,
 * Custom Repeat Rules, and Priority-Based Task Suggestions.
 */

import {
  PRIORITY_WEIGHTS,
  addDays,
  addMonths,
  combineDateTimeToMs,
  escapeHtml,
  formatDurationMinutes,
  formatReadableDate,
  generateId,
  getLocalDateString,
  nextWeekdayDate,
  showToast,
  svgCheckIcon
} from './utils.js';
import {
  STORES,
  deleteRecord,
  deleteTaskAndRemindersTx,
  getAllRecords,
  putRecord
} from './database.js';

/**
 * Checks whether a pending task is past its due date/time.
 * If dueTime is omitted, a task is due at the end of dueDate (23:59).
 * @param {object} task
 * @param {number} [nowMs]
 * @returns {boolean}
 */
export function isTaskOverdue(task, nowMs = Date.now()) {
  if (!task || task.completed || !task.dueDate) return false;
  const dueMs = combineDateTimeToMs(task.dueDate, task.dueTime || '23:59');
  return dueMs !== null && dueMs < nowMs;
}

/**
 * ALGORITHM F: Recurring Task Generation Algorithm (Extended with Weekdays & Custom N-Days)
 * Generates the next occurrence when a recurring task is completed.
 * @param {object} task
 * @param {number} [nowMs]
 * @returns {object|null}
 */
export function generateNextRecurringTask(task, nowMs = Date.now()) {
  if (!task || !task.recurrence || task.recurrence === 'none') {
    return null;
  }

  const baseDate = task.dueDate || getLocalDateString(new Date(nowMs));
  let nextDueDate = baseDate;

  if (task.recurrence === 'daily') {
    nextDueDate = addDays(baseDate, 1);
  } else if (task.recurrence === 'weekdays') {
    nextDueDate = nextWeekdayDate(baseDate);
  } else if (task.recurrence === 'weekly') {
    nextDueDate = addDays(baseDate, 7);
  } else if (task.recurrence === 'monthly') {
    nextDueDate = addMonths(baseDate, 1);
  } else if (task.recurrence === 'custom') {
    const intervalDays = Math.max(1, Number(task.repeatEveryDays) || 2);
    nextDueDate = addDays(baseDate, intervalDays);
  } else {
    return null;
  }

  const resetSubtasks = Array.isArray(task.subtasks)
    ? task.subtasks.map((s) => ({ ...s, done: false }))
    : [];

  return {
    id: generateId('task'),
    title: task.title,
    description: task.description || '',
    category: task.category || 'Personal',
    priority: task.priority || 'medium',
    dueDate: nextDueDate,
    dueTime: task.dueTime || '',
    recurrence: task.recurrence,
    repeatEveryDays: task.repeatEveryDays || 2,
    estimatedMinutes: Number(task.estimatedMinutes) || 0,
    actualMinutes: 0,
    dependsOn: '',
    subtasks: resetSubtasks,
    completed: false,
    completedAt: null,
    createdAt: nowMs,
    updatedAt: nowMs,
    parentRecurringId: task.parentRecurringId || task.id
  };
}

/**
 * ALGORITHM A: Task Completion Algorithm
 * Toggles a task between pending and completed, updates timestamps,
 * and spawns the next occurrence if completing a recurring task (unless already spawned).
 * @param {object} task
 * @param {number} [nowMs]
 * @returns {{ updatedTask: object, nextTask: object|null }}
 */
export function toggleTaskCompletionLogic(task, nowMs = Date.now()) {
  const becomingCompleted = !task.completed;

  if (becomingCompleted) {
    const shouldSpawn = task.recurrence && task.recurrence !== 'none' && !task.recurrenceSpawned;
    const nextTask = shouldSpawn ? generateNextRecurringTask(task, nowMs) : null;

    const updatedTask = {
      ...task,
      completed: true,
      completedAt: nowMs,
      updatedAt: nowMs,
      recurrenceSpawned: task.recurrenceSpawned || Boolean(nextTask)
    };
    return { updatedTask, nextTask };
  }

  const updatedTask = {
    ...task,
    completed: false,
    completedAt: null,
    updatedAt: nowMs
  };
  return { updatedTask, nextTask: null };
}

/**
 * Checks whether a task is blocked by an incomplete dependency task.
 * @param {object} task
 * @param {Map<string, object>} taskMap
 * @returns {{ blocked: boolean, blockerTitle: string }}
 */
export function getDependencyState(task, taskMap) {
  if (!task?.dependsOn) return { blocked: false, blockerTitle: '' };
  const blocker = taskMap.get(task.dependsOn);
  if (!blocker || blocker.completed) return { blocked: false, blockerTitle: '' };
  return { blocked: true, blockerTitle: blocker.title };
}

/**
 * ALGORITHM B: Task Filtering Algorithm (Extended with Today, Tomorrow, Upcoming)
 * @param {object[]} tasks
 * @param {{ filter?: string, category?: string, priority?: string, search?: string }} [criteria]
 * @param {number} [nowMs]
 * @returns {object[]}
 */
export function filterTasks(tasks, criteria = {}, nowMs = Date.now()) {
  const {
    filter = 'all',
    category = 'All',
    priority = 'All',
    search = ''
  } = criteria;

  const todayStr = getLocalDateString(new Date(nowMs));
  const tomorrowStr = addDays(todayStr, 1);
  const query = search.trim().toLowerCase();

  return tasks.filter((task) => {
    if (filter === 'pending' && task.completed) return false;
    if (filter === 'completed' && !task.completed) return false;
    if (filter === 'overdue' && !isTaskOverdue(task, nowMs)) return false;
    if (filter === 'today' && (task.completed || task.dueDate !== todayStr)) return false;
    if (filter === 'tomorrow' && (task.completed || task.dueDate !== tomorrowStr)) return false;
    if (filter === 'upcoming' && (task.completed || !task.dueDate || task.dueDate <= todayStr)) return false;

    if (category && category !== 'All' && task.category !== category) {
      return false;
    }

    if (priority && priority !== 'All' && task.priority !== priority) {
      return false;
    }

    if (query) {
      const subText = Array.isArray(task.subtasks) ? task.subtasks.map((s) => s.title).join(' ') : '';
      const haystack = `${task.title || ''} ${task.description || ''} ${task.category || ''} ${subText}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    return true;
  });
}

/**
 * ALGORITHM C: Task Sorting Algorithm
 * @param {object[]} tasks
 * @param {'priority'|'date'|'created'} [sortBy]
 * @returns {object[]}
 */
export function sortTasks(tasks, sortBy = 'priority') {
  const copy = [...tasks];

  copy.sort((a, b) => {
    if (a.completed !== b.completed) {
      return a.completed ? 1 : -1;
    }

    if (sortBy === 'priority') {
      const diff = (PRIORITY_WEIGHTS[b.priority] || 0) - (PRIORITY_WEIGHTS[a.priority] || 0);
      if (diff !== 0) return diff;
      const aDue = combineDateTimeToMs(a.dueDate, a.dueTime) ?? Number.MAX_SAFE_INTEGER;
      const bDue = combineDateTimeToMs(b.dueDate, b.dueTime) ?? Number.MAX_SAFE_INTEGER;
      if (aDue !== bDue) return aDue - bDue;
      return (b.createdAt || 0) - (a.createdAt || 0);
    }

    if (sortBy === 'date') {
      const aDue = combineDateTimeToMs(a.dueDate, a.dueTime) ?? Number.MAX_SAFE_INTEGER;
      const bDue = combineDateTimeToMs(b.dueDate, b.dueTime) ?? Number.MAX_SAFE_INTEGER;
      if (aDue !== bDue) return aDue - bDue;
      return (PRIORITY_WEIGHTS[b.priority] || 0) - (PRIORITY_WEIGHTS[a.priority] || 0);
    }

    return (b.createdAt || 0) - (a.createdAt || 0);
  });

  return copy;
}

/**
 * Priority-based task suggestion algorithm for the Smart Today dashboard.
 * Scores unblocked pending tasks by urgency, priority, and quick-win duration.
 * @param {object[]} tasks
 * @param {number} [nowMs]
 * @param {number} [limit]
 * @returns {Array<{ task: object, reason: string, score: number }>}
 */
export function getPrioritySuggestions(tasks, nowMs = Date.now(), limit = 3) {
  const todayStr = getLocalDateString(new Date(nowMs));
  const tomorrowStr = addDays(todayStr, 1);
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  const scored = [];
  for (const task of tasks) {
    if (task.completed) continue;
    if (getDependencyState(task, taskMap).blocked) continue;

    let score = (PRIORITY_WEIGHTS[task.priority] || 2) * 20;
    let reason = `${task.priority || 'medium'} priority`;

    if (isTaskOverdue(task, nowMs)) {
      score += 50;
      reason = 'Overdue — recover this first';
    } else if (task.dueDate === todayStr) {
      score += 35;
      reason = 'Due today';
    } else if (task.dueDate === tomorrowStr) {
      score += 18;
      reason = 'Due tomorrow';
    }

    if (task.estimatedMinutes > 0 && task.estimatedMinutes <= 25) {
      score += 10;
      reason += ' (quick win)';
    }

    scored.push({ task, reason, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

/**
 * ALGORITHM D: Daily Progress Calculation
 * @param {object[]} tasks
 * @param {string} [todayStr]
 * @returns {{ totalToday: number, completedToday: number, percentage: number }}
 */
export function calculateDailyProgress(tasks, todayStr = getLocalDateString()) {
  const relevant = tasks.filter((task) => {
    if (task.dueDate === todayStr) return true;
    if (task.completed && task.completedAt) {
      return getLocalDateString(new Date(task.completedAt)) === todayStr;
    }
    return false;
  });

  const totalToday = relevant.length;
  if (totalToday === 0) {
    return { totalToday: 0, completedToday: 0, percentage: 0 };
  }

  const completedToday = relevant.filter((t) => t.completed).length;
  const percentage = Math.round((completedToday / totalToday) * 100);
  return { totalToday, completedToday, percentage };
}

/**
 * Builds a 7-day productivity summary combining task completions + habit completions.
 * @param {object[]} tasks
 * @param {object[]} habits
 * @param {string} [endDateStr]
 * @returns {Array<{ date: string, label: string, count: number, isToday: boolean }>}
 */
export function getWeeklyProductivitySummary(tasks, habits, endDateStr = getLocalDateString()) {
  const days = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = addDays(endDateStr, -offset);
    const [y, m, d] = date.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const label = dt.toLocaleDateString(undefined, { weekday: 'short' });

    const taskCount = tasks.filter(
      (t) => t.completed && t.completedAt && getLocalDateString(new Date(t.completedAt)) === date
    ).length;

    const habitCount = habits.filter(
      (h) => Array.isArray(h.completedDates) && h.completedDates.includes(date)
    ).length;

    days.push({
      date,
      label,
      count: taskCount + habitCount,
      isToday: date === endDateStr
    });
  }
  return days;
}

/* ==========================================================================
   Task Manager DOM Controller
   ========================================================================== */

const taskState = {
  filter: 'all',
  category: 'All',
  priority: 'All',
  search: '',
  sortBy: 'priority'
};

export function createTaskController({
  onDataChanged,
  confirmAction,
  onToggleModal,
  onStartFocusForTask
}) {
  const listEl = document.getElementById('tasks-list');
  const searchInput = document.getElementById('task-search-input');
  const categorySelect = document.getElementById('task-category-filter');
  const prioritySelect = document.getElementById('task-priority-filter');
  const sortSelect = document.getElementById('task-sort-select');
  const filterPills = document.getElementById('task-filter-pills');
  const addBtn = document.getElementById('tasks-add-btn');

  const modalTitle = document.getElementById('task-modal-title');
  const formEl = document.getElementById('task-form');
  const idInput = document.getElementById('task-id-input');
  const titleInput = document.getElementById('task-title-input');
  const descInput = document.getElementById('task-desc-input');
  const catInput = document.getElementById('task-category-input');
  const prioInput = document.getElementById('task-priority-input');
  const dueDateInput = document.getElementById('task-due-date-input');
  const dueTimeInput = document.getElementById('task-due-time-input');
  const estInput = document.getElementById('task-est-mins-input');
  const actInput = document.getElementById('task-act-mins-input');
  const dependsSelect = document.getElementById('task-depends-input');
  const recurrenceInput = document.getElementById('task-recurrence-input');
  const repeatDaysWrap = document.getElementById('task-repeat-days-wrap');
  const repeatDaysInput = document.getElementById('task-repeat-days-input');

  const subtasksRowsEl = document.getElementById('task-subtasks-rows');
  const addSubtaskRowBtn = document.getElementById('task-add-subtask-row-btn');
  const remRowsEl = document.getElementById('task-reminders-rows');
  const addRemRowBtn = document.getElementById('task-add-reminder-row-btn');

  function syncCustomRepeatVisibility() {
    repeatDaysWrap.classList.toggle('hidden', recurrenceInput.value !== 'custom');
  }

  function addSubtaskRow(sub = { id: '', title: '', done: false }) {
    const row = document.createElement('div');
    row.className = 'task-subtask-row';
    if (sub.id) row.dataset.subId = sub.id;
    row.dataset.done = String(Boolean(sub.done));

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = Boolean(sub.done);
    cb.setAttribute('aria-label', 'Subtask completed');
    cb.addEventListener('change', () => {
      row.dataset.done = String(cb.checked);
    });

    const input = document.createElement('input');
    input.type = 'text';
    input.value = sub.title || '';
    input.placeholder = 'Subtask step...';
    input.maxLength = 100;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn btn-ghost btn-sm';
    removeBtn.textContent = 'Remove';
    removeBtn.addEventListener('click', () => row.remove());

    row.append(cb, input, removeBtn);
    subtasksRowsEl.appendChild(row);
  }

  function addReminderRow(dateVal = '', timeVal = '', existingId = '', triggerType = 'deadline') {
    const row = document.createElement('div');
    row.className = 'task-rem-row';
    if (existingId) row.dataset.reminderId = existingId;

    const dInput = document.createElement('input');
    dInput.type = 'date';
    dInput.value = dateVal || dueDateInput.value || getLocalDateString();
    dInput.setAttribute('aria-label', 'Reminder date');

    const tInput = document.createElement('input');
    tInput.type = 'time';
    tInput.value = timeVal || '09:00';
    tInput.setAttribute('aria-label', 'Reminder time');

    const typeSelect = document.createElement('select');
    typeSelect.setAttribute('aria-label', 'Reminder trigger type');
    typeSelect.innerHTML = `
      <option value="deadline">Task Deadline</option>
      <option value="start_time">Task Start Time</option>
      <option value="study_session">Study Session</option>
    `;
    typeSelect.value = triggerType || 'deadline';

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn btn-ghost btn-sm';
    removeBtn.textContent = 'Remove';
    removeBtn.addEventListener('click', () => row.remove());

    row.append(dInput, tInput, typeSelect, removeBtn);
    remRowsEl.appendChild(row);
  }

  async function openTaskModal(task = null) {
    formEl.reset();
    remRowsEl.innerHTML = '';
    subtasksRowsEl.innerHTML = '';

    const allTasks = await getAllRecords(STORES.TASKS);
    const otherTasks = allTasks.filter((t) => !task || t.id !== task.id);
    dependsSelect.innerHTML = '<option value="">None (independent task)</option>' +
      otherTasks.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.title)}</option>`).join('');

    if (task) {
      modalTitle.textContent = 'Edit Task';
      idInput.value = task.id;
      titleInput.value = task.title;
      descInput.value = task.description || '';
      catInput.value = task.category || 'Study';
      prioInput.value = task.priority || 'medium';
      dueDateInput.value = task.dueDate || '';
      dueTimeInput.value = task.dueTime || '';
      estInput.value = task.estimatedMinutes ? String(task.estimatedMinutes) : '';
      actInput.value = task.actualMinutes ? String(task.actualMinutes) : '';
      dependsSelect.value = task.dependsOn || '';
      recurrenceInput.value = task.recurrence || 'none';
      repeatDaysInput.value = String(task.repeatEveryDays || 2);

      if (Array.isArray(task.subtasks)) {
        for (const sub of task.subtasks) addSubtaskRow(sub);
      }

      const allReminders = await getAllRecords(STORES.REMINDERS);
      const linked = allReminders.filter((r) => r.taskId === task.id && r.status !== 'dismissed');
      for (const rem of linked) {
        const dt = new Date(rem.remindAt);
        const dateStr = getLocalDateString(dt);
        const timeStr = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
        addReminderRow(dateStr, timeStr, rem.id, rem.triggerType || 'deadline');
      }
    } else {
      modalTitle.textContent = 'New Task';
      idInput.value = '';
      dueDateInput.value = getLocalDateString();
      prioInput.value = 'medium';
      repeatDaysInput.value = '2';
    }

    syncCustomRepeatVisibility();
    onToggleModal('task-modal', true);
    titleInput.focus();
  }

  async function toggleTask(taskId) {
    try {
      const tasks = await getAllRecords(STORES.TASKS);
      const target = tasks.find((t) => t.id === taskId);
      if (!target) return;

      const taskMap = new Map(tasks.map((t) => [t.id, t]));
      const dep = getDependencyState(target, taskMap);
      if (!target.completed && dep.blocked) {
        const proceed = await confirmAction({
          title: 'Incomplete Prerequisite Task',
          message: `"${target.title}" depends on "${dep.blockerTitle}", which is still pending. Complete it anyway?`,
          confirmText: 'Complete Anyway'
        });
        if (!proceed) return;
      }

      const { updatedTask, nextTask } = toggleTaskCompletionLogic(target);
      await putRecord(STORES.TASKS, updatedTask);

      if (nextTask) {
        await putRecord(STORES.TASKS, nextTask);
        showToast(`Completed "${target.title}". Next occurrence created for ${nextTask.dueDate}.`, 'success');
      } else {
        showToast(updatedTask.completed ? `Completed "${target.title}".` : `Reopened "${target.title}".`, 'success');
      }

      await onDataChanged();
    } catch (err) {
      showToast(err.message, 'danger', 5000);
    }
  }

  async function toggleSubtask(taskId, subId) {
    try {
      const tasks = await getAllRecords(STORES.TASKS);
      const target = tasks.find((t) => t.id === taskId);
      if (!target || !Array.isArray(target.subtasks)) return;

      const updatedSubtasks = target.subtasks.map((s) =>
        s.id === subId ? { ...s, done: !s.done } : s
      );
      await putRecord(STORES.TASKS, {
        ...target,
        subtasks: updatedSubtasks,
        updatedAt: Date.now()
      });
      await onDataChanged();
    } catch (err) {
      showToast(err.message, 'danger', 5000);
    }
  }

  async function deleteTask(taskId) {
    const tasks = await getAllRecords(STORES.TASKS);
    const target = tasks.find((t) => t.id === taskId);
    if (!target) return;

    const confirmed = await confirmAction({
      title: 'Delete Task',
      message: `Delete "${target.title}" and any linked reminders? This cannot be undone.`,
      confirmText: 'Delete Task'
    });
    if (!confirmed) return;

    try {
      await deleteTaskAndRemindersTx(taskId);
      showToast('Task deleted.', 'info');
      await onDataChanged();
    } catch (err) {
      showToast(err.message, 'danger', 5000);
    }
  }

  async function render() {
    const tasks = await getAllRecords(STORES.TASKS);
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const nowMs = Date.now();
    const filtered = filterTasks(tasks, taskState, nowMs);
    const sorted = sortTasks(filtered, taskState.sortBy);

    if (sorted.length === 0) {
      listEl.innerHTML = `<div class="empty-state">No tasks match your current filters. Click <strong>+ New Task</strong> to create one.</div>`;
      return;
    }

    listEl.innerHTML = sorted.map((task) => renderTaskCardHtml(task, taskMap, nowMs)).join('');
  }

  function renderTaskCardHtml(task, taskMap, nowMs) {
    const overdue = isTaskOverdue(task, nowMs);
    const dep = getDependencyState(task, taskMap);
    const prioClass =
      task.priority === 'high' ? 'pill-danger' : task.priority === 'medium' ? 'pill-warning' : 'pill-muted';
    const dueLabel = task.dueDate
      ? `${formatReadableDate(task.dueDate)}${task.dueTime ? ` at ${task.dueTime}` : ''}`
      : 'No due date';

    const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
    const doneSubs = subtasks.filter((s) => s.done).length;

    const repeatLabel =
      task.recurrence === 'custom'
        ? `Every ${task.repeatEveryDays || 2}d`
        : task.recurrence && task.recurrence !== 'none'
          ? `Repeats ${task.recurrence}`
          : '';

    return `
      <article class="item-card ${task.completed ? 'is-completed' : ''} ${overdue ? 'is-overdue' : ''}" data-task-id="${escapeHtml(task.id)}">
        <div class="item-main">
          <button type="button" class="check-toggle ${task.completed ? 'checked' : ''}" data-action="toggle" aria-label="${task.completed ? 'Mark task pending' : 'Mark task complete'}">
            ${task.completed ? svgCheckIcon() : ''}
          </button>
          <div class="item-content">
            <div class="item-title">${escapeHtml(task.title)}</div>
            ${task.description ? `<p class="item-desc">${escapeHtml(task.description)}</p>` : ''}
            <div class="item-meta">
              <span class="pill">${escapeHtml(task.category || 'Other')}</span>
              <span class="pill ${prioClass}">${escapeHtml(task.priority || 'medium')} priority</span>
              <span class="pill ${overdue ? 'pill-danger' : 'pill-muted'}">${overdue ? 'Overdue: ' : ''}${escapeHtml(dueLabel)}</span>
              ${repeatLabel ? `<span class="pill pill-success">${escapeHtml(repeatLabel)}</span>` : ''}
              ${task.estimatedMinutes ? `<span class="pill pill-muted">Est: ${formatDurationMinutes(task.estimatedMinutes)}</span>` : ''}
              ${task.actualMinutes ? `<span class="pill">Logged: ${formatDurationMinutes(task.actualMinutes)}</span>` : ''}
              ${subtasks.length ? `<span class="pill pill-muted">Checklist: ${doneSubs}/${subtasks.length}</span>` : ''}
              ${dep.blocked ? `<span class="pill pill-warning">Blocked by: ${escapeHtml(dep.blockerTitle)}</span>` : ''}
            </div>
            ${subtasks.length ? `
              <div class="subtask-inline-list">
                ${subtasks.map((s) => `
                  <button type="button" class="subtask-chip ${s.done ? 'done' : ''}" data-action="toggle-sub" data-sub-id="${escapeHtml(s.id)}">
                    <span class="sub-box">${s.done ? svgCheckIcon() : ''}</span>
                    <span>${escapeHtml(s.title)}</span>
                  </button>
                `).join('')}
              </div>
            ` : ''}
          </div>
        </div>
        <div class="item-actions">
          ${!task.completed && onStartFocusForTask ? `<button type="button" class="btn btn-secondary btn-sm" data-action="focus">Focus</button>` : ''}
          <button type="button" class="btn btn-ghost btn-sm" data-action="edit">Edit</button>
          <button type="button" class="btn btn-danger btn-sm" data-action="delete">Delete</button>
        </div>
      </article>
    `;
  }

  // Event bindings
  addBtn.addEventListener('click', () => openTaskModal());
  addSubtaskRowBtn.addEventListener('click', () => addSubtaskRow());
  addRemRowBtn.addEventListener('click', () => addReminderRow());
  recurrenceInput.addEventListener('change', syncCustomRepeatVisibility);

  searchInput.addEventListener('input', (e) => {
    taskState.search = e.target.value;
    render();
  });

  categorySelect.addEventListener('change', (e) => {
    taskState.category = e.target.value;
    render();
  });

  if (prioritySelect) {
    prioritySelect.addEventListener('change', (e) => {
      taskState.priority = e.target.value;
      render();
    });
  }

  sortSelect.addEventListener('change', (e) => {
    taskState.sortBy = e.target.value;
    render();
  });

  filterPills.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    taskState.filter = btn.dataset.filter;
    for (const pill of filterPills.querySelectorAll('.filter-pill')) {
      const active = pill === btn;
      pill.classList.toggle('active', active);
      pill.setAttribute('aria-selected', String(active));
    }
    render();
  });

  listEl.addEventListener('click', async (e) => {
    const actionBtn = e.target.closest('[data-action]');
    const card = e.target.closest('[data-task-id]');
    if (!actionBtn || !card) return;

    const taskId = card.dataset.taskId;
    const action = actionBtn.dataset.action;

    if (action === 'toggle') {
      await toggleTask(taskId);
    } else if (action === 'toggle-sub') {
      await toggleSubtask(taskId, actionBtn.dataset.subId);
    } else if (action === 'focus' && onStartFocusForTask) {
      onStartFocusForTask(taskId);
    } else if (action === 'edit') {
      const tasks = await getAllRecords(STORES.TASKS);
      const task = tasks.find((t) => t.id === taskId);
      if (task) await openTaskModal(task);
    } else if (action === 'delete') {
      await deleteTask(taskId);
    }
  });

  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = titleInput.value.trim();
    if (!title) return;

    try {
      const nowMs = Date.now();
      const existingId = idInput.value;
      let existingTask = null;

      if (existingId) {
        const all = await getAllRecords(STORES.TASKS);
        existingTask = all.find((t) => t.id === existingId) || null;
      }

      const subtasks = [];
      for (const row of subtasksRowsEl.querySelectorAll('.task-subtask-row')) {
        const text = row.querySelector('input[type="text"]')?.value.trim();
        if (!text) continue;
        subtasks.push({
          id: row.dataset.subId || generateId('sub'),
          title: text,
          done: row.dataset.done === 'true'
        });
      }

      const taskRecord = {
        id: existingId || generateId('task'),
        title,
        description: descInput.value.trim(),
        category: catInput.value,
        priority: prioInput.value,
        dueDate: dueDateInput.value || '',
        dueTime: dueTimeInput.value || '',
        estimatedMinutes: Math.max(0, Number(estInput.value) || 0),
        actualMinutes: Math.max(0, Number(actInput.value) || 0),
        dependsOn: dependsSelect.value || '',
        recurrence: recurrenceInput.value || 'none',
        repeatEveryDays: Math.max(1, Number(repeatDaysInput.value) || 2),
        subtasks,
        completed: existingTask ? existingTask.completed : false,
        completedAt: existingTask ? existingTask.completedAt : null,
        createdAt: existingTask ? existingTask.createdAt : nowMs,
        updatedAt: nowMs,
        recurrenceSpawned: existingTask ? Boolean(existingTask.recurrenceSpawned) : false
      };

      await putRecord(STORES.TASKS, taskRecord);

      const existingReminders = await getAllRecords(STORES.REMINDERS);
      const keepIds = new Set();

      for (const row of remRowsEl.querySelectorAll('.task-rem-row')) {
        const [dInput, tInput] = row.querySelectorAll('input');
        const typeSelect = row.querySelector('select');
        if (!dInput.value || !tInput.value) continue;

        const remindAt = combineDateTimeToMs(dInput.value, tInput.value);
        if (!remindAt) continue;

        const remId = row.dataset.reminderId || generateId('rem');
        keepIds.add(remId);

        const prev = existingReminders.find((r) => r.id === remId);
        await putRecord(STORES.REMINDERS, {
          id: remId,
          taskId: taskRecord.id,
          triggerType: typeSelect?.value || 'deadline',
          title: `Reminder: ${taskRecord.title}`,
          remindAt,
          recurrence: 'none',
          repeatEveryDays: 1,
          status: prev && prev.remindAt === remindAt ? prev.status : 'pending',
          createdAt: prev ? prev.createdAt : nowMs,
          snoozedUntil: null
        });
      }

      for (const rem of existingReminders) {
        if (rem.taskId === taskRecord.id && rem.status !== 'dismissed' && !keepIds.has(rem.id)) {
          await deleteRecord(STORES.REMINDERS, rem.id);
        }
      }

      onToggleModal('task-modal', false);
      showToast(existingId ? 'Task updated.' : 'Task created.', 'success');
      await onDataChanged();
    } catch (err) {
      showToast(err.message, 'danger', 5000);
    }
  });

  return {
    render,
    openTaskModal,
    toggleTask,
    setFilter(filterName) {
      taskState.filter = filterName;
      for (const pill of filterPills.querySelectorAll('.filter-pill')) {
        const active = pill.dataset.filter === filterName;
        pill.classList.toggle('active', active);
        pill.setAttribute('aria-selected', String(active));
      }
      render();
    }
  };
}
