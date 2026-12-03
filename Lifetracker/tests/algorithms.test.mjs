import test from 'node:test';
import assert from 'node:assert/strict';

import {
  addDays,
  addMonths,
  combineDateTimeToMs,
  isWithinQuietHours
} from '../js/utils.js';
import {
  calculateDailyProgress,
  filterTasks,
  generateNextRecurringTask,
  getWeeklyProductivitySummary,
  isTaskOverdue,
  sortTasks,
  toggleTaskCompletionLogic
} from '../js/tasks.js';
import {
  buildUnfinishedTaskNudge,
  computeNextReminderAt,
  evaluateReminders,
  snoozeReminderRecord
} from '../js/reminders.js';
import {
  buildNotificationKey,
  canFireNotification
} from '../js/notifications.js';
import {
  calculateHabitStreaks,
  toggleHabitDateLogic
} from '../js/habits.js';
import {
  classifyTimeBlockPeriod,
  sortTimeBlocks
} from '../js/planner.js';
import { validateImportPayload } from '../js/database.js';

test('Algorithm A & F: Task completion and recurring task generation (daily, weekly, monthly clamping)', () => {
  const nowMs = combineDateTimeToMs('2026-01-31', '10:00');
  const task = {
    id: 't1',
    title: 'Pay rent / monthly review',
    category: 'Personal',
    priority: 'high',
    dueDate: '2026-01-31',
    dueTime: '18:00',
    recurrence: 'monthly',
    completed: false,
    completedAt: null,
    createdAt: nowMs - 1000
  };

  const { updatedTask, nextTask } = toggleTaskCompletionLogic(task, nowMs);
  assert.equal(updatedTask.completed, true);
  assert.equal(updatedTask.completedAt, nowMs);
  assert.ok(nextTask);
  assert.equal(nextTask.dueDate, '2026-02-28'); // Clamped safely from Jan 31
  assert.equal(nextTask.completed, false);

  // Toggling complete -> incomplete -> complete should not duplicate spawned child
  const reopened = toggleTaskCompletionLogic(updatedTask, nowMs + 1000);
  assert.equal(reopened.updatedTask.completed, false);
  const recompleted = toggleTaskCompletionLogic(reopened.updatedTask, nowMs + 2000);
  assert.equal(recompleted.nextTask, null);

  const dailyNext = generateNextRecurringTask({ ...task, recurrence: 'daily', dueDate: '2026-05-10' });
  assert.equal(dailyNext.dueDate, '2026-05-11');

  const weeklyNext = generateNextRecurringTask({ ...task, recurrence: 'weekly', dueDate: '2026-05-10' });
  assert.equal(weeklyNext.dueDate, '2026-05-17');
});

test('Algorithm B: Task filtering by status, category, and search query', () => {
  const nowMs = combineDateTimeToMs('2026-11-30', '12:00');
  const tasks = [
    { id: '1', title: 'Study IndexedDB', description: 'Read docs', category: 'Study', priority: 'high', dueDate: '2026-11-29', dueTime: '20:00', completed: false },
    { id: '2', title: 'Morning Jog', description: '5km run', category: 'Health', priority: 'medium', dueDate: '2026-11-30', dueTime: '07:00', completed: true },
    { id: '3', title: 'Build UI', description: 'CSS Grid', category: 'Projects', priority: 'low', dueDate: '2026-12-01', dueTime: '18:00', completed: false }
  ];

  assert.equal(isTaskOverdue(tasks[0], nowMs), true);
  assert.equal(isTaskOverdue(tasks[1], nowMs), false);
  assert.equal(isTaskOverdue(tasks[2], nowMs), false);

  assert.deepEqual(filterTasks(tasks, { filter: 'overdue' }, nowMs).map((t) => t.id), ['1']);
  assert.deepEqual(filterTasks(tasks, { filter: 'completed' }, nowMs).map((t) => t.id), ['2']);
  assert.deepEqual(filterTasks(tasks, { filter: 'pending' }, nowMs).map((t) => t.id), ['1', '3']);
  assert.deepEqual(filterTasks(tasks, { category: 'Projects' }, nowMs).map((t) => t.id), ['3']);
  assert.deepEqual(filterTasks(tasks, { search: 'indexeddb' }, nowMs).map((t) => t.id), ['1']);
});

test('Algorithm C: Task sorting by priority, due date, and creation time', () => {
  const tasks = [
    { id: 'low', title: 'Low', priority: 'low', dueDate: '2026-11-29', dueTime: '09:00', completed: false, createdAt: 300 },
    { id: 'done', title: 'Done High', priority: 'high', dueDate: '2026-11-28', dueTime: '09:00', completed: true, createdAt: 400 },
    { id: 'high', title: 'High', priority: 'high', dueDate: '2026-12-02', dueTime: '09:00', completed: false, createdAt: 100 },
    { id: 'med', title: 'Med', priority: 'medium', dueDate: '2026-11-30', dueTime: '09:00', completed: false, createdAt: 200 }
  ];

  assert.deepEqual(sortTasks(tasks, 'priority').map((t) => t.id), ['high', 'med', 'low', 'done']);
  assert.deepEqual(sortTasks(tasks, 'date').map((t) => t.id), ['low', 'med', 'high', 'done']);
  assert.deepEqual(sortTasks(tasks, 'created').map((t) => t.id), ['low', 'med', 'high', 'done']);
});

test('Algorithm D: Daily progress calculation & weekly summary', () => {
  const today = '2026-11-30';
  const todayNoon = combineDateTimeToMs(today, '12:00');
  const tasks = [
    { id: '1', dueDate: today, completed: true, completedAt: todayNoon },
    { id: '2', dueDate: today, completed: false, completedAt: null },
    { id: '3', dueDate: '2026-12-05', completed: true, completedAt: todayNoon }
  ];

  const progress = calculateDailyProgress(tasks, today);
  assert.equal(progress.totalToday, 3);
  assert.equal(progress.completedToday, 2);
  assert.equal(progress.percentage, 67);

  const habits = [{ id: 'h1', completedDates: [today, addDays(today, -1)] }];
  const weekly = getWeeklyProductivitySummary(tasks, habits, today);
  assert.equal(weekly.length, 7);
  assert.equal(weekly[6].count, 3); // 2 completed tasks + 1 habit today
  assert.equal(weekly[5].count, 1); // 1 habit yesterday
});

test('Algorithm E & H: Reminder scheduling, missed detection, snooze, and recurring computation', () => {
  const nowMs = combineDateTimeToMs('2026-11-30', '12:00');
  const reminders = [
    { id: 'r_missed', remindAt: nowMs - 10 * 60 * 1000, status: 'pending' },
    { id: 'r_due', remindAt: nowMs - 30 * 1000, status: 'pending' },
    { id: 'r_upcoming', remindAt: nowMs + 20 * 60 * 1000, status: 'pending' },
    { id: 'r_dismissed', remindAt: nowMs - 30 * 60 * 1000, status: 'dismissed' }
  ];

  const buckets = evaluateReminders(reminders, nowMs);
  assert.deepEqual(buckets.missed.map((r) => r.id), ['r_missed']);
  assert.deepEqual(buckets.dueNow.map((r) => r.id), ['r_due']);
  assert.deepEqual(buckets.upcoming.map((r) => r.id), ['r_upcoming']);
  assert.deepEqual(buckets.dismissed.map((r) => r.id), ['r_dismissed']);

  const snoozed = snoozeReminderRecord(reminders[0], 15, nowMs);
  assert.equal(snoozed.status, 'snoozed');
  assert.equal(snoozed.remindAt, nowMs + 15 * 60 * 1000);

  const nextDaily = computeNextReminderAt(nowMs, 'daily');
  assert.equal(nextDaily, combineDateTimeToMs('2026-12-01', '12:00'));

  const nudge = buildUnfinishedTaskNudge(
    [{ id: 's1', title: 'Read JS', category: 'Study', dueDate: '2026-11-30', completed: false }],
    nowMs
  );
  assert.ok(nudge.body.includes('planned to study today'));
});

test('Algorithm J: Duplicate notification prevention & quiet hours', () => {
  const nowMs = 1_700_000_000_000;
  const key = buildNotificationKey('reminder', 'rem_1', 12345);
  assert.equal(key, 'reminder:rem_1:12345');

  const log = { [key]: nowMs - 5 * 60 * 1000 };
  assert.equal(canFireNotification(log, key, 60 * 60 * 1000, nowMs), false);
  assert.equal(canFireNotification(log, key, 2 * 60 * 1000, nowMs), true);

  const lateNight = new Date(2026, 10, 30, 23, 30);
  const afternoon = new Date(2026, 10, 30, 14, 0);
  assert.equal(isWithinQuietHours('22:00', '07:00', lateNight), true);
  assert.equal(isWithinQuietHours('22:00', '07:00', afternoon), false);
});

test('Algorithm G: Habit streak calculation (current, longest, weekly, monthly)', () => {
  const today = '2026-11-30';
  const dates = [
    '2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', // 4-day historical streak
    '2026-11-28', '2026-11-29' // 2-day active streak ending yesterday (still alive!)
  ];

  const stats = calculateHabitStreaks(dates, today);
  assert.equal(stats.currentStreak, 2);
  assert.equal(stats.longestStreak, 4);
  assert.equal(stats.weeklyCount, 2);

  // Marking today extends current streak to 3
  const toggled = toggleHabitDateLogic({ id: 'h1', completedDates: dates }, today);
  const statsAfter = calculateHabitStreaks(toggled.completedDates, today);
  assert.equal(statsAfter.currentStreak, 3);
  assert.equal(statsAfter.longestStreak, 4);
});

test('Planner time-block classification & sorting', () => {
  assert.equal(classifyTimeBlockPeriod('08:30'), 'morning');
  assert.equal(classifyTimeBlockPeriod('13:00'), 'afternoon');
  assert.equal(classifyTimeBlockPeriod('19:15'), 'evening');

  const sorted = sortTimeBlocks([
    { id: 'b2', startTime: '14:00', endTime: '15:00' },
    { id: 'b1', startTime: '08:00', endTime: '09:00' }
  ]);
  assert.deepEqual(sorted.map((b) => b.id), ['b1', 'b2']);
});

test('Backup import validation rejects malformed payloads and accepts valid LifeTrack exports', () => {
  assert.equal(validateImportPayload(null).valid, false);
  assert.equal(validateImportPayload({ app: 'OtherApp' }).valid, false);
  assert.equal(
    validateImportPayload({
      app: 'LifeTrack',
      schemaVersion: 1,
      data: { tasks: [{ id: 't1', title: 'Valid' }], reminders: [], habits: [], planner: [] }
    }).valid,
    true
  );
  assert.equal(addMonths('2026-11-30', 2), '2027-01-30');
});
