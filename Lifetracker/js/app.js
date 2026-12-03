/**
 * LifeTrack — Main Application Entry Point
 * Coordinates routing, dashboard rendering, modals, PWA registration, and data management.
 */

import {
  STORES,
  clearAllData,
  exportAllData,
  getAllRecords,
  importAllData,
  openDatabase,
  putRecord,
  validateImportPayload
} from './database.js';
import {
  addDays,
  escapeHtml,
  formatDateTime,
  formatReadableDate,
  generateId,
  getDailyMotivation,
  getLocalDateString,
  showToast
} from './utils.js';
import { applyTheme, loadSettings, saveSettings, toggleTheme } from './settings.js';
import {
  calculateDailyProgress,
  createTaskController,
  getWeeklyProductivitySummary,
  isTaskOverdue,
  sortTasks
} from './tasks.js';
import { createReminderController, evaluateReminders } from './reminders.js';
import { createHabitController } from './habits.js';
import { createPlannerController } from './planner.js';
import { dispatchNotification, requestNotificationPermission } from './notifications.js';

const VIEW_TITLES = {
  dashboard: 'Dashboard',
  tasks: 'Smart Task Manager',
  reminders: 'Smart Reminders',
  habits: 'Habit Tracker',
  planner: 'Daily Planner',
  settings: 'Settings & Data'
};

let currentView = 'dashboard';
let deferredInstallPrompt = null;
let swRegistration = null;

/* ==========================================================================
   Modal & Confirmation Dialog Helpers
   ========================================================================== */

function toggleModal(modalId, open) {
  const el = document.getElementById(modalId);
  if (!el) return;
  el.classList.toggle('hidden', !open);
}

function confirmAction({ title = 'Confirm', message = 'Are you sure?', confirmText = 'Confirm' }) {
  return new Promise((resolve) => {
    const backdrop = document.getElementById('confirm-modal');
    const titleEl = document.getElementById('confirm-modal-title');
    const msgEl = document.getElementById('confirm-modal-message');
    const okBtn = document.getElementById('confirm-ok-btn');
    const cancelBtn = document.getElementById('confirm-cancel-btn');

    titleEl.textContent = title;
    msgEl.textContent = message;
    okBtn.textContent = confirmText;

    const cleanup = (result) => {
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      backdrop.classList.add('hidden');
      resolve(result);
    };

    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);

    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    backdrop.classList.remove('hidden');
    okBtn.focus();
  });
}

/* ==========================================================================
   Navigation & Connection Status
   ========================================================================== */

function switchView(viewName) {
  if (!VIEW_TITLES[viewName]) return;
  currentView = viewName;

  document.querySelectorAll('.view').forEach((el) => {
    el.classList.toggle('active', el.id === `view-${viewName}`);
  });

  document.querySelectorAll('.nav-item, .mobile-nav-item').forEach((btn) => {
    const active = btn.dataset.view === viewName;
    btn.classList.toggle('active', active);
    if (active) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });

  document.getElementById('topbar-title').textContent = VIEW_TITLES[viewName];
  document.getElementById('main-content').scrollTop = 0;
}

function updateNetworkStatusUI() {
  const online = navigator.onLine;
  const label = online ? 'Online' : 'Offline Mode';

  ['sidebar-connection-status', 'topbar-connection-status'].forEach((id) => {
    const pill = document.getElementById(id);
    if (!pill) return;
    pill.classList.toggle('offline', !online);
    const textEl = pill.querySelector('.status-text');
    if (textEl) textEl.textContent = label;
  });

  const pwaNetEl = document.getElementById('pwa-network-status');
  if (pwaNetEl) {
    pwaNetEl.textContent = online ? 'Online (Connected)' : 'Offline (Running from local cache)';
  }
}

/* ==========================================================================
   Sample Starter Data (Optional 1-Click Helper for Beginners)
   ========================================================================== */

async function seedSampleData() {
  const nowMs = Date.now();
  const today = getLocalDateString();
  const tomorrow = addDays(today, 1);

  const sampleTasks = [
    {
      id: generateId('task'),
      title: 'Review JavaScript Arrays & Objects notes',
      description: 'Read LEARNING_NOTES.md and trace filterTasks() step by step.',
      category: 'Study',
      priority: 'high',
      dueDate: today,
      dueTime: '18:00',
      recurrence: 'none',
      completed: false,
      completedAt: null,
      createdAt: nowMs - 3600 * 1000,
      updatedAt: nowMs
    },
    {
      id: generateId('task'),
      title: '30-minute evening walk',
      description: 'Step away from the screen for fresh air and light exercise.',
      category: 'Health',
      priority: 'medium',
      dueDate: today,
      dueTime: '19:30',
      recurrence: 'daily',
      completed: false,
      completedAt: null,
      createdAt: nowMs - 2400 * 1000,
      updatedAt: nowMs
    },
    {
      id: generateId('task'),
      title: 'Organize project folder & commit to GitHub',
      description: 'Practice git status, git add, and git commit locally.',
      category: 'Projects',
      priority: 'medium',
      dueDate: tomorrow,
      dueTime: '11:00',
      recurrence: 'none',
      completed: false,
      completedAt: null,
      createdAt: nowMs - 1800 * 1000,
      updatedAt: nowMs
    },
    {
      id: generateId('task'),
      title: 'Plan weekly study goals',
      description: 'Set realistic milestones for this week.',
      category: 'Personal',
      priority: 'low',
      dueDate: today,
      dueTime: '09:00',
      recurrence: 'weekly',
      completed: true,
      completedAt: nowMs - 1200 * 1000,
      createdAt: nowMs - 7200 * 1000,
      updatedAt: nowMs
    }
  ];

  for (const t of sampleTasks) {
    await putRecord(STORES.TASKS, t);
  }

  await putRecord(STORES.REMINDERS, {
    id: generateId('rem'),
    taskId: sampleTasks[0].id,
    title: 'Hey! You planned to study today. Have you started?',
    remindAt: nowMs + 45 * 60 * 1000,
    recurrence: 'none',
    status: 'pending',
    createdAt: nowMs,
    snoozedUntil: null
  });

  await putRecord(STORES.HABITS, {
    id: generateId('habit'),
    name: 'Code & Practice 30 mins',
    category: 'Study',
    targetPerWeek: 6,
    cue: 'Right after breakfast',
    completedDates: [addDays(today, -3), addDays(today, -2), addDays(today, -1), today],
    createdAt: nowMs - 86400 * 1000 * 5
  });

  await putRecord(STORES.HABITS, {
    id: generateId('habit'),
    name: 'Read 15 pages',
    category: 'Personal',
    targetPerWeek: 7,
    cue: 'Before sleep',
    completedDates: [addDays(today, -2), addDays(today, -1)],
    createdAt: nowMs - 86400 * 1000 * 5
  });

  await putRecord(STORES.PLANNER, {
    date: today,
    timeBlocks: [
      { id: generateId('blk'), title: 'Deep Study Session', startTime: '09:00', endTime: '10:30', category: 'Study', completed: true },
      { id: generateId('blk'), title: 'Project Coding Practice', startTime: '14:00', endTime: '15:30', category: 'Projects', completed: false },
      { id: generateId('blk'), title: 'Evening Walk & Review', startTime: '19:00', endTime: '19:45', category: 'Health', completed: false }
    ],
    goals: [
      { id: generateId('goal'), text: 'Complete 1 study chapter with notes', completed: false },
      { id: generateId('goal'), text: 'Stay consistent with daily coding habit', completed: true }
    ],
    review: {
      mood: 'good',
      wins: 'Started the morning with a clear plan.',
      challenges: ''
    },
    tomorrowPrep: 'Review habit streak and tackle high-priority study block first.'
  });
}

/* ==========================================================================
   Dashboard Renderer
   ========================================================================== */

async function renderDashboard(taskCtrl, reminderCtrl) {
  const settings = loadSettings();
  const now = new Date();
  const nowMs = now.getTime();
  const todayStr = getLocalDateString(now);

  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  document.getElementById('dash-today-date').textContent = formatReadableDate(todayStr);
  document.getElementById('topbar-date').textContent = formatReadableDate(todayStr);
  document.getElementById('dash-welcome-heading').textContent = `${greeting}, ${settings.userName}!`;
  document.getElementById('dash-motivation').textContent = getDailyMotivation(now);

  const [tasks, reminders, habits] = await Promise.all([
    getAllRecords(STORES.TASKS),
    getAllRecords(STORES.REMINDERS),
    getAllRecords(STORES.HABITS)
  ]);

  // Show "Load Sample Data" only when database is empty
  const loadDemoBtn = document.getElementById('dash-load-demo-btn');
  loadDemoBtn.classList.toggle('hidden', tasks.length > 0 || habits.length > 0 || reminders.length > 0);

  const todayTasks = tasks.filter((t) => t.dueDate === todayStr);
  const completedCount = tasks.filter((t) => t.completed).length;
  const pendingCount = tasks.filter((t) => !t.completed).length;
  const overdueCount = tasks.filter((t) => isTaskOverdue(t, nowMs)).length;

  document.getElementById('stat-today-tasks').textContent = String(todayTasks.length);
  document.getElementById('stat-completed-tasks').textContent = String(completedCount);
  document.getElementById('stat-pending-tasks').textContent = String(pendingCount);
  document.getElementById('stat-overdue-tasks').textContent = String(overdueCount);

  // Navigation badge for pending tasks
  const navTaskBadge = document.getElementById('nav-badge-tasks');
  navTaskBadge.textContent = String(pendingCount);
  navTaskBadge.classList.toggle('hidden', pendingCount === 0);

  // Algorithm D: Daily Progress
  const { totalToday, completedToday, percentage } = calculateDailyProgress(tasks, todayStr);
  document.getElementById('dash-progress-pill').textContent = `${percentage}%`;
  document.getElementById('dash-progress-percent').textContent = `${percentage}%`;

  const circle = document.getElementById('dash-progress-circle');
  const circumference = 2 * Math.PI * 50; // r=50 -> ~314.16
  circle.style.strokeDashoffset = String(circumference - (percentage / 100) * circumference);

  document.getElementById('dash-progress-summary').textContent =
    totalToday === 0
      ? 'No tasks scheduled for today yet. Add one to track your daily progress.'
      : `${completedToday} of ${totalToday} today's tasks completed (${percentage}%).`;

  // Habits progress today
  const habitsDoneToday = habits.filter((h) => (h.completedDates || []).includes(todayStr)).length;
  const habitsPct = habits.length ? Math.round((habitsDoneToday / habits.length) * 100) : 0;
  document.getElementById('dash-habits-today').textContent = `${habitsDoneToday} / ${habits.length}`;
  document.getElementById('dash-habits-bar').style.width = `${habitsPct}%`;

  // Weekly Productivity Chart
  const weekly = getWeeklyProductivitySummary(tasks, habits, todayStr);
  const maxWeekly = Math.max(1, ...weekly.map((d) => d.count));
  const weeklyTotal = weekly.reduce((sum, d) => sum + d.count, 0);
  document.getElementById('dash-weekly-total').textContent = `${weeklyTotal} completion(s) this week`;

  document.getElementById('dash-weekly-chart').innerHTML = weekly.map((day) => {
    const heightPct = Math.round((day.count / maxWeekly) * 100);
    return `
      <div class="week-col ${day.isToday ? 'is-today' : ''}">
        <span class="week-count">${day.count}</span>
        <div class="week-bar-wrap">
          <div class="week-bar" style="height: ${Math.max(day.count ? 12 : 4, heightPct)}%"></div>
        </div>
        <span class="week-day">${day.label}</span>
      </div>
    `;
  }).join('');

  // Focus Tasks List (Today's pending + Overdue, top 5)
  const focusTasks = sortTasks(
    tasks.filter((t) => !t.completed && (t.dueDate === todayStr || isTaskOverdue(t, nowMs))),
    'priority'
  ).slice(0, 5);

  const dashTasksEl = document.getElementById('dash-tasks-list');
  if (focusTasks.length === 0) {
    dashTasksEl.innerHTML = '<div class="empty-state">No overdue or today pending tasks. Add a task or check your Tasks tab.</div>';
  } else {
    dashTasksEl.innerHTML = focusTasks.map((t) => {
      const overdue = isTaskOverdue(t, nowMs);
      return `
        <div class="timeblock-item" data-dash-task="${escapeHtml(t.id)}">
          <div class="item-main">
            <button type="button" class="check-toggle" data-action="dash-toggle-task" aria-label="Complete task"></button>
            <div class="item-content">
              <div class="item-title">${escapeHtml(t.title)}</div>
              <div class="item-meta">
                <span class="pill">${escapeHtml(t.category)}</span>
                ${overdue ? '<span class="pill pill-danger">Overdue</span>' : ''}
              </div>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  dashTasksEl.onclick = async (e) => {
    const btn = e.target.closest('[data-action="dash-toggle-task"]');
    const row = e.target.closest('[data-dash-task]');
    if (btn && row) {
      await taskCtrl.toggleTask(row.dataset.dashTask);
    }
  };

  // Reminders Overview & Nav Badges
  const { dueNow, missed, upcoming } = evaluateReminders(reminders, nowMs);
  const attentionCount = dueNow.length + missed.length;

  const navRemBadge = document.getElementById('nav-badge-reminders');
  const topRemBadge = document.getElementById('topbar-reminder-badge');
  navRemBadge.textContent = String(attentionCount);
  navRemBadge.classList.toggle('hidden', attentionCount === 0);
  topRemBadge.textContent = String(attentionCount);
  topRemBadge.classList.toggle('hidden', attentionCount === 0);

  const dashRemPreview = [...missed, ...dueNow, ...upcoming].slice(0, 5);
  const dashRemEl = document.getElementById('dash-reminders-list');

  if (dashRemPreview.length === 0) {
    dashRemEl.innerHTML = '<div class="empty-state">No active reminders. Click <strong>+ Set Reminder</strong> to schedule one.</div>';
  } else {
    dashRemEl.innerHTML = dashRemPreview.map((r) => {
      const isLate = r.effectiveTime <= nowMs;
      return `
        <div class="timeblock-item" data-dash-rem="${escapeHtml(r.id)}">
          <div class="item-content">
            <div class="item-title">${escapeHtml(r.title)}</div>
            <div class="item-meta">
              <span class="pill ${isLate ? 'pill-danger' : ''}">${isLate ? 'Due / Missed' : 'Upcoming'}</span>
              <span class="muted text-xs">${escapeHtml(formatDateTime(r.effectiveTime))}</span>
            </div>
          </div>
          <div class="item-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-action="dash-snooze">15m</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="dash-dismiss">Done</button>
          </div>
        </div>
      `;
    }).join('');
  }

  dashRemEl.onclick = async (e) => {
    const row = e.target.closest('[data-dash-rem]');
    if (!row) return;
    const id = row.dataset.dashRem;
    if (e.target.closest('[data-action="dash-snooze"]')) {
      await reminderCtrl.snoozeReminder(id, 15);
    } else if (e.target.closest('[data-action="dash-dismiss"]')) {
      await reminderCtrl.dismissReminder(id);
    }
  };
}

/* ==========================================================================
   Settings & PWA Controller
   ========================================================================== */

function populateSettingsForms() {
  const s = loadSettings();
  document.getElementById('setting-user-name').value = s.userName;
  document.getElementById('setting-theme').value = s.theme;
  document.getElementById('setting-notif-enabled').checked = s.notificationsEnabled;
  document.getElementById('setting-smart-nudges').checked = s.smartNudgesEnabled;
  document.getElementById('setting-sound-enabled').checked = s.soundEnabled;
  document.getElementById('setting-nudge-interval').value = String(s.unfinishedCheckIntervalMin);
  document.getElementById('setting-quiet-start').value = s.quietHoursStart;
  document.getElementById('setting-quiet-end').value = s.quietHoursEnd;
}

function updateSwStatusUI() {
  const swEl = document.getElementById('pwa-sw-status');
  const countEl = document.getElementById('pwa-cache-count');

  if (!('serviceWorker' in navigator)) {
    swEl.textContent = 'Not supported in this browser';
    countEl.textContent = '0';
    return;
  }

  if (swRegistration && swRegistration.active) {
    swEl.textContent = 'Active & Ready Offline';
    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => {
      if (event.data) {
        countEl.textContent = `${event.data.cachedCount} files (${event.data.cacheVersion})`;
      }
    };
    swRegistration.active.postMessage({ type: 'GET_CACHE_STATUS' }, [channel.port2]);
  } else {
    swEl.textContent = 'Registering... (requires HTTP/HTTPS)';
    countEl.textContent = 'Pending';
  }
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    updateSwStatusUI();
    return;
  }
  try {
    swRegistration = await navigator.serviceWorker.register('./service-worker.js');
    await navigator.serviceWorker.ready;
    updateSwStatusUI();
  } catch (err) {
    console.warn('Service worker registration skipped or failed:', err);
    updateSwStatusUI();
  }
}

/* ==========================================================================
   Bootstrap
   ========================================================================== */

async function bootstrap() {
  const settings = loadSettings();
  applyTheme(settings.theme);
  populateSettingsForms();
  updateNetworkStatusUI();

  try {
    await openDatabase();
  } catch (err) {
    showToast(`Database error: ${err.message}`, 'danger', 6000);
    return;
  }

  let taskCtrl;
  let reminderCtrl;
  let habitCtrl;
  let plannerCtrl;

  const refreshAll = async () => {
    await Promise.all([
      renderDashboard(taskCtrl, reminderCtrl),
      taskCtrl.render(),
      reminderCtrl.render(),
      habitCtrl.render(),
      plannerCtrl.render()
    ]);
  };

  taskCtrl = createTaskController({
    onDataChanged: refreshAll,
    confirmAction,
    onToggleModal: toggleModal
  });

  reminderCtrl = createReminderController({
    onDataChanged: refreshAll,
    confirmAction,
    onToggleModal: toggleModal
  });

  habitCtrl = createHabitController({
    onDataChanged: refreshAll,
    confirmAction,
    onToggleModal: toggleModal
  });

  plannerCtrl = createPlannerController({
    onDataChanged: refreshAll,
    onToggleModal: toggleModal
  });

  // Wire Navigation
  document.querySelectorAll('.nav-item, .mobile-nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  document.querySelectorAll('[data-goto]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.goto));
  });

  document.getElementById('topbar-reminders-btn').addEventListener('click', () => switchView('reminders'));

  // Quick Add buttons
  document.getElementById('topbar-quick-add').addEventListener('click', () => taskCtrl.openTaskModal());
  document.getElementById('dash-add-task-btn').addEventListener('click', () => taskCtrl.openTaskModal());
  document.getElementById('dash-add-reminder-btn').addEventListener('click', () => reminderCtrl.openReminderModal());

  // Load Sample Data Buttons
  document.getElementById('dash-load-demo-btn').addEventListener('click', async () => {
    await seedSampleData();
    await refreshAll();
    showToast('Sample starter data loaded!', 'success');
  });

  document.getElementById('load-sample-data-btn').addEventListener('click', async () => {
    const ok = await confirmAction({
      title: 'Add Sample Starter Data',
      message: 'This will add example tasks, habits, a reminder, and planner blocks to help you explore LifeTrack.',
      confirmText: 'Load Sample Data'
    });
    if (!ok) return;
    await seedSampleData();
    await refreshAll();
    showToast('Sample starter data added!', 'success');
  });

  // Theme Toggles
  const handleThemeToggle = () => {
    const next = toggleTheme();
    document.getElementById('setting-theme').value = next;
    showToast(`Switched to ${next} mode.`, 'info', 2000);
  };
  document.getElementById('sidebar-theme-toggle').addEventListener('click', handleThemeToggle);
  document.getElementById('topbar-theme-toggle').addEventListener('click', handleThemeToggle);

  // Modal close buttons & Escape key
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => toggleModal(btn.dataset.closeModal, false));
  });

  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop && backdrop.id !== 'confirm-modal') {
        backdrop.classList.add('hidden');
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((m) => {
        if (m.id !== 'confirm-modal') m.classList.add('hidden');
      });
    }
  });

  // Settings Forms
  document.getElementById('settings-profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const updated = saveSettings({
      userName: document.getElementById('setting-user-name').value,
      theme: document.getElementById('setting-theme').value
    });
    applyTheme(updated.theme);
    await refreshAll();
    showToast('Profile & theme saved.', 'success');
  });

  document.getElementById('settings-notifications-form').addEventListener('submit', (e) => {
    e.preventDefault();
    saveSettings({
      notificationsEnabled: document.getElementById('setting-notif-enabled').checked,
      smartNudgesEnabled: document.getElementById('setting-smart-nudges').checked,
      soundEnabled: document.getElementById('setting-sound-enabled').checked,
      unfinishedCheckIntervalMin: Number(document.getElementById('setting-nudge-interval').value),
      quietHoursStart: document.getElementById('setting-quiet-start').value,
      quietHoursEnd: document.getElementById('setting-quiet-end').value
    });
    showToast('Notification settings saved.', 'success');
  });

  document.getElementById('setting-test-notif-btn').addEventListener('click', async () => {
    const perm = await requestNotificationPermission();
    await dispatchNotification({
      key: `test:${Date.now()}`,
      type: 'test',
      refId: 'test',
      title: 'LifeTrack Test Notification',
      body: perm === 'granted'
        ? 'Your scheduled task is coming up! Notifications are working.'
        : 'In-app notification works! Enable browser permission for OS banners.',
      cooldownMs: 0,
      bypassQuietHours: true
    });
  });

  // Export JSON Backup
  document.getElementById('export-data-btn').addEventListener('click', async () => {
    const payload = await exportAllData();
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lifetrack-backup-${getLocalDateString()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('JSON backup exported.', 'success');
  });

  // Import JSON Backup with Validation + Confirmation
  const importInput = document.getElementById('import-file-input');
  const importStatusEl = document.getElementById('import-status-text');

  importInput.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const validation = validateImportPayload(parsed);

      if (!validation.valid) {
        importStatusEl.textContent = `Invalid backup: ${validation.errors[0]}`;
        showToast(`Import rejected: ${validation.errors[0]}`, 'danger', 5000);
        importInput.value = '';
        return;
      }

      const { tasks, reminders, habits, planner } = validation.counts;
      const confirmed = await confirmAction({
        title: 'Restore Backup Data',
        message: `This valid backup contains ${tasks} task(s), ${reminders} reminder(s), ${habits} habit(s), and ${planner} planner day(s). Replace your current local data with this backup?`,
        confirmText: 'Restore Backup'
      });

      if (!confirmed) {
        importInput.value = '';
        return;
      }

      await importAllData(parsed);
      const loaded = loadSettings();
      applyTheme(loaded.theme);
      populateSettingsForms();
      await refreshAll();
      importStatusEl.textContent = `Restored backup (${tasks} tasks, ${habits} habits).`;
      showToast('Backup restored successfully!', 'success');
    } catch (err) {
      importStatusEl.textContent = 'Could not parse JSON file.';
      showToast(`Import error: ${err.message}`, 'danger', 5000);
    } finally {
      importInput.value = '';
    }
  });

  // Clear All Data
  document.getElementById('clear-all-data-btn').addEventListener('click', async () => {
    const confirmed = await confirmAction({
      title: 'Reset All Local Data',
      message: 'This will permanently erase all tasks, reminders, habits, and daily planner entries on this device. Export a JSON backup first if you want to keep your data.',
      confirmText: 'Erase Everything'
    });
    if (!confirmed) return;

    await clearAllData();
    await refreshAll();
    showToast('All local data cleared.', 'warning');
  });

  // Online / Offline events
  window.addEventListener('online', updateNetworkStatusUI);
  window.addEventListener('offline', updateNetworkStatusUI);

  // PWA Install Prompt
  const sidebarInstallBtn = document.getElementById('install-app-btn');
  const settingsInstallBtn = document.getElementById('settings-install-btn');

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    sidebarInstallBtn.classList.remove('hidden');
    settingsInstallBtn.classList.remove('hidden');
  });

  const triggerInstall = async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      showToast('LifeTrack installed!', 'success');
    }
    deferredInstallPrompt = null;
    sidebarInstallBtn.classList.add('hidden');
    settingsInstallBtn.classList.add('hidden');
  };

  sidebarInstallBtn.addEventListener('click', triggerInstall);
  settingsInstallBtn.addEventListener('click', triggerInstall);
  document.getElementById('settings-refresh-sw-btn').addEventListener('click', updateSwStatusUI);

  // Initial render & background engines
  await refreshAll();
  reminderCtrl.startEngine();
  await registerServiceWorker();
}

bootstrap();
