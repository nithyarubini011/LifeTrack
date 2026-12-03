# LifeTrack Algorithms Reference

This guide explains all **10 core algorithms** implemented inside LifeTrack. Every algorithm is written cleanly in JavaScript and verified in `tests/algorithms.test.mjs`.

---

## A. Task Completion Algorithm

- **What it does**: Toggles a task between pending and completed, records the completion timestamp, and triggers recurring task creation if needed.
- **Why it is needed**: Completing a task is more than flipping a boolean — we need `completedAt` for daily/weekly charts, and we must avoid generating duplicate future tasks if a user accidentally checks and unchecks a recurring task.
- **How it works**: Inspects `task.completed`. If becoming completed, sets `completed = true`, records `completedAt = nowMs`, and checks `recurrence !== 'none' && !task.recurrenceSpawned` before calling Algorithm F. If uncompleting, clears `completedAt` while preserving `recurrenceSpawned`.
- **Step-by-step logic**:
  1. Check if `task.completed` is currently `false`.
  2. If `false` (becoming completed):
     - Check if task repeats and has not already spawned a child.
     - If yes, call `generateNextRecurringTask(task)`.
     - Return `updatedTask` with `completed: true`, `completedAt: nowMs`, and `recurrenceSpawned: true`.
  3. If `true` (reopening):
     - Return `updatedTask` with `completed: false` and `completedAt: null`.
- **Pseudocode**:
```text
FUNCTION toggleTaskCompletion(task, now):
  IF task.completed IS FALSE:
    nextTask = NULL
    IF task.recurrence != "none" AND NOT task.recurrenceSpawned:
      nextTask = generateNextRecurringTask(task, now)
    RETURN { updatedTask: { ...task, completed: TRUE, completedAt: now }, nextTask }
  ELSE:
    RETURN { updatedTask: { ...task, completed: FALSE, completedAt: NULL }, nextTask: NULL }
```
- **Actual JavaScript (`js/tasks.js`)**:
```javascript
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
```
- **Practical Example**: Completing `"30-minute evening walk"` (`recurrence: 'daily'`, `dueDate: '2026-11-30'`) marks today's copy done and automatically inserts a fresh pending task for `'2026-12-01'`.

---

## B. Task Filtering Algorithm

- **What it does**: Returns only the tasks that match the user's selected status (`All`, `Pending`, `Completed`, `Overdue`), category, and search text.
- **Why it is needed**: When a user has dozens of tasks, combining multiple filters simultaneously lets them find `"Study"` tasks that are `"Overdue"` or search `"exam"` instantaneously.
- **How it works**: Runs a single linear pass (`Array.prototype.filter`) applying all active predicates conjunctively (logical AND).
- **Step-by-step logic**:
  1. Normalize the search string (`trim().toLowerCase()`).
  2. For each task:
     - Reject if status filter doesn't match (`pending`, `completed`, or `overdue` via `isTaskOverdue`).
     - Reject if `category !== 'All'` and `task.category !== category`.
     - Reject if search query is non-empty and not found in title, description, or category.
  3. Keep tasks passing all checks.
- **Pseudocode**:
```text
FUNCTION filterTasks(tasks, criteria, now):
  query = LOWERCASE(TRIM(criteria.search))
  RETURN tasks WHERE:
    (criteria.filter == "all"
      OR (criteria.filter == "pending" AND NOT task.completed)
      OR (criteria.filter == "completed" AND task.completed)
      OR (criteria.filter == "overdue" AND isTaskOverdue(task, now)))
    AND (criteria.category == "All" OR task.category == criteria.category)
    AND (query == "" OR CONTAINS(task.title + task.description + task.category, query))
```
- **Actual JavaScript (`js/tasks.js`)**:
```javascript
export function filterTasks(tasks, criteria = {}, nowMs = Date.now()) {
  const { filter = 'all', category = 'All', search = '' } = criteria;
  const query = search.trim().toLowerCase();

  return tasks.filter((task) => {
    if (filter === 'pending' && task.completed) return false;
    if (filter === 'completed' && !task.completed) return false;
    if (filter === 'overdue' && !isTaskOverdue(task, nowMs)) return false;
    if (category && category !== 'All' && task.category !== category) return false;

    if (query) {
      const haystack = `${task.title || ''} ${task.description || ''} ${task.category || ''}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}
```
- **Practical Example**: Typing `"array"` while `filter = 'pending'` and `category = 'Study'` shows only incomplete Study tasks mentioning `"array"`.

---

## C. Task Sorting Algorithm

- **What it does**: Orders tasks by `Priority`, `Due Date`, or `Creation Time`, while always placing pending tasks ahead of completed tasks.
- **Why it is needed**: Completed tasks shouldn't bury urgent pending work at the bottom of the screen, and ties (like two High priority tasks) should break predictably by due date.
- **How it works**: Clones the array (`[...tasks]`) so the original isn't mutated, then sorts using a comparator function with numeric weights (`high: 3, medium: 2, low: 1`).
- **Step-by-step logic**:
  1. Copy `tasks` into a new array.
  2. Compare `a.completed` vs `b.completed`: pending (`false`) comes before completed (`true`).
  3. If `sortBy === 'priority'`, compare priority weights descending, breaking ties by earliest due timestamp.
  4. If `sortBy === 'date'`, compare due timestamps ascending (tasks without dates go last), breaking ties by priority.
  5. Otherwise (`'created'`), compare `createdAt` descending (newest first).
- **Pseudocode**:
```text
FUNCTION sortTasks(tasks, sortBy):
  COPY tasks
  SORT using comparator(a, b):
    IF a.completed != b.completed: RETURN (a.completed ? +1 : -1)
    IF sortBy == "priority":
      diff = WEIGHT(b.priority) - WEIGHT(a.priority)
      RETURN diff != 0 ? diff : DUE_MS(a) - DUE_MS(b)
    IF sortBy == "date":
      RETURN DUE_MS(a) - DUE_MS(b)
    RETURN b.createdAt - a.createdAt
```
- **Actual JavaScript (`js/tasks.js`)**:
```javascript
export function sortTasks(tasks, sortBy = 'priority') {
  const copy = [...tasks];
  copy.sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;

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
```
- **Practical Example**: A `high` priority task due tomorrow appears above a `low` priority task due today when sorting by Priority, and both appear above any completed task.

---

## D. Daily Progress Calculation

- **What it does**: Computes how many of today's relevant tasks are completed and expresses that as a clean percentage `0–100%`.
- **Why it is needed**: Drives the circular progress ring on the Dashboard so you get instant visual feedback on your day.
- **How it works**: Collects tasks due today OR completed today (so finishing an earlier overdue task today also rewards your progress!), avoids division by zero when 0 tasks exist, and rounds `(completed / total) * 100`.
- **Step-by-step logic**:
  1. Filter `tasks` to those where `task.dueDate === todayStr` OR `completedAt` falls on `todayStr`.
  2. If `totalToday === 0`, return `{ totalToday: 0, completedToday: 0, percentage: 0 }`.
  3. Count how many of those have `completed === true`.
  4. Compute `Math.round((completedToday / totalToday) * 100)`.
- **Pseudocode**:
```text
FUNCTION calculateDailyProgress(tasks, todayStr):
  relevant = tasks WHERE task.dueDate == todayStr OR DATE(task.completedAt) == todayStr
  IF LENGTH(relevant) == 0: RETURN { totalToday: 0, completedToday: 0, percentage: 0 }
  done = COUNT(relevant WHERE completed == TRUE)
  RETURN { totalToday: LENGTH(relevant), completedToday: done, percentage: ROUND((done / LENGTH(relevant)) * 100) }
```
- **Actual JavaScript (`js/tasks.js`)**:
```javascript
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
```
- **Practical Example**: If 2 tasks are due today and you also finished 1 overdue task today (`totalToday = 3`, `completedToday = 2`), daily progress is `67%`.

---

## E. Reminder Scheduling Algorithm

- **What it does**: Evaluates active reminders on every timer tick and classifies upcoming vs due-now reminders, plus schedules next timestamps for recurring reminders and snoozes.
- **Why it is needed**: Separates what should fire *right now* from what is still waiting in the future, and supports snoozing (`+15m`, `+1h`) and repeating (`daily`, `weekly`, `monthly`).
- **How it works**: Compares each reminder's `effectiveTime` (`snoozedUntil` if snoozed, else `remindAt`) against `nowMs`. Within `[nowMs - 2min, nowMs]`, it enters `dueNow` and triggers `dispatchNotification`.
- **Step-by-step logic**:
  1. Skip reminders with `status === 'dismissed'`.
  2. Determine `effectiveTime`.
  3. If `effectiveTime > nowMs`, classify as `upcoming`.
  4. If `0 <= nowMs - effectiveTime <= 2 minutes`, classify as `dueNow` and fire notification.
  5. When snoozed by `M` minutes, update `remindAt = nowMs + M * 60000` and `status = 'snoozed'`.
- **Pseudocode**:
```text
FUNCTION evaluateReminders(reminders, now):
  FOR EACH r IN reminders:
    IF r.status == "dismissed": ADD to dismissed; CONTINUE
    t = (r.status == "snoozed" AND r.snoozedUntil) ? r.snoozedUntil : r.remindAt
    IF t > now: ADD to upcoming
    ELSE IF (now - t) <= 2_MINUTES: ADD to dueNow
    ELSE: ADD to missed
```
- **Actual JavaScript (`js/reminders.js`)**:
```javascript
export function evaluateReminders(reminders, nowMs = Date.now()) {
  const dueNow = [], missed = [], upcoming = [], dismissed = [];

  for (const rem of reminders) {
    if (rem.status === 'dismissed') {
      dismissed.push(rem);
      continue;
    }
    const effectiveTime = rem.status === 'snoozed' && rem.snoozedUntil ? rem.snoozedUntil : rem.remindAt;

    if (effectiveTime > nowMs) {
      upcoming.push({ ...rem, effectiveTime });
    } else if (nowMs - effectiveTime <= DUE_NOW_GRACE_MS) {
      dueNow.push({ ...rem, effectiveTime });
    } else {
      missed.push({ ...rem, effectiveTime });
    }
  }
  return { dueNow, missed, upcoming, dismissed };
}
```
- **Practical Example**: A reminder set for `18:00` checked at `18:00:20` falls inside the 2-minute grace window (`dueNow`) and fires immediately.

---

## F. Recurring Task Generation Algorithm

- **What it does**: Creates the next future instance of a recurring task (`daily`, `weekly`, `monthly`) when the current instance is completed.
- **Why it is needed**: Habits and routines repeat; generating the next due date automatically prevents manual re-entry and handles calendar edge cases safely.
- **How it works**: Adds 1 day (`daily`), 7 days (`weekly`), or 1 calendar month (`monthly`) using `addMonths()`, which clamps day-of-month so `Jan 31 + 1 month` becomes `Feb 28/29` instead of overflowing into March!
- **Step-by-step logic**:
  1. Verify `task.recurrence` is `'daily'`, `'weekly'`, or `'monthly'`.
  2. Use `task.dueDate` (or today if missing) as `baseDate`.
  3. Compute `nextDueDate`.
  4. Return a new pending task object with a fresh ID and `completed: false`.
- **Pseudocode**:
```text
FUNCTION generateNextRecurringTask(task, now):
  IF task.recurrence == "none": RETURN NULL
  base = task.dueDate OR TODAY()
  IF daily: nextDate = addDays(base, 1)
  IF weekly: nextDate = addDays(base, 7)
  IF monthly: nextDate = addMonthsClamped(base, 1)
  RETURN newPendingTask(task.title, nextDate, task.recurrence)
```
- **Actual JavaScript (`js/tasks.js` + `js/utils.js`)**:
```javascript
export function addMonths(dateStr, months) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const targetMonth = m - 1 + months;
  const targetYear = y + Math.floor(targetMonth / 12);
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  const maxDayInTarget = new Date(targetYear, normalizedMonth + 1, 0).getDate();
  const clampedDay = Math.min(d, maxDayInTarget);
  return getLocalDateString(new Date(targetYear, normalizedMonth, clampedDay));
}
```
- **Practical Example**: Completing a monthly task due `2026-01-31` creates the next task for `2026-02-28` instead of `2026-03-03`.

---

## G. Habit Streak Calculation Algorithm

- **What it does**: Calculates a habit's active streak (`currentStreak`), all-time record (`longestStreak`), and 7-day / 30-day completion rates.
- **Why it is needed**: Streaks motivate daily consistency, and the logic must handle edge cases like duplicate dates or checking the app in the morning before today's habit is logged.
- **How it works**: Deduplicates dates into a `Set`. For `currentStreak`, starts at `todayStr` if completed today, otherwise `yesterday` (so your streak isn't shown as broken at 8 AM before you do the habit!), and walks backward 1 day at a time. For `longestStreak`, sorts unique dates ascending and counts consecutive `addDays(prev, 1) === curr` steps.
- **Step-by-step logic**:
  1. Put valid `YYYY-MM-DD` strings into `uniqueSet`.
  2. Start `cursor` at `todayStr` if present, else `yesterday`.
  3. While `uniqueSet.has(cursor)`, increment `currentStreak` and step `cursor` back 1 day.
  4. Sort `uniqueSet` ascending; scan pairs to find the longest consecutive run (`longestStreak`).
  5. Count matches in the last 7 days and last 30 days.
- **Pseudocode**:
```text
FUNCTION calculateHabitStreaks(dates, today):
  set = UNIQUE_DATES(dates)
  IF set IS EMPTY: RETURN all zeros

  cursor = set.HAS(today) ? today : addDays(today, -1)
  currentStreak = 0
  WHILE set.HAS(cursor):
    currentStreak += 1
    cursor = addDays(cursor, -1)

  sorted = SORT(set)
  longest = 1, run = 1
  FOR i FROM 1 TO LENGTH(sorted) - 1:
    IF addDays(sorted[i-1], 1) == sorted[i]: run += 1; longest = MAX(longest, run)
    ELSE: run = 1
```
- **Actual JavaScript (`js/habits.js`)**: See `calculateHabitStreaks()` in `js/habits.js`.
- **Practical Example**: With dates `Nov 1–4` and `Nov 28–29` evaluated on `Nov 30`, `currentStreak = 2` (still alive!) and `longestStreak = 4`. Checking off `Nov 30` updates `currentStreak` to `3`.

---

## H. Missed Reminder Detection Algorithm

- **What it does**: Identifies any active (`pending` or `snoozed`) reminder whose scheduled time passed more than 2 minutes ago while the app was closed or suspended.
- **Why it is needed**: Because browser timers stop when the browser is closed, detecting missed reminders on startup/focus ensures nothing silently disappears.
- **How it works**: In `evaluateReminders()`, any non-dismissed reminder where `nowMs - effectiveTime > DUE_NOW_GRACE_MS` is placed into `missed`, sorted oldest-first, displayed in the "Missed & Due Now" section + live alert banner, and tagged for action (Snooze / Dismiss).
- **Step-by-step logic**:
  1. Run `runSchedulerTick()` immediately on app startup, on `visibilitychange` (tab becomes visible), and on `window.focus`.
  2. Partition reminders via `evaluateReminders()`.
  3. If `missed.length > 0`, show the top missed reminder in `#live-reminder-banner` and send a deduplicated alert.
- **Pseudocode**:
```text
ON APP_START OR TAB_FOCUS:
  { dueNow, missed } = evaluateReminders(allReminders, NOW())
  IF LENGTH(missed) > 0:
    SHOW_BANNER(missed[0], "Missed Reminder")
    DISPATCH_DEDUP_NOTIFICATION("missed", missed[0].id, missed[0].effectiveTime)
```
- **Actual JavaScript (`js/reminders.js`)**: Implemented across `evaluateReminders()` and `runSchedulerTick()`.
- **Practical Example**: A `09:00` reminder when you open your laptop at `10:15` is detected immediately as **Missed** with one-click `Snooze 15m` and `Dismiss` buttons.

---

## I. Offline Caching Strategy

- **What it does**: Pre-caches all HTML, CSS, JavaScript, manifest, and icon files locally inside the browser Cache Storage so LifeTrack loads and works with zero internet.
- **Why it is needed**: Without a Service Worker cache, refreshing the page offline shows the browser's "No Internet" error even though IndexedDB data is on disk.
- **How it works**: Uses **Pre-cached App Shell + Stale-While-Revalidate** for static assets and **Network-First with Cache Fallback to `index.html`** for navigations.
- **Step-by-step logic**:
  1. `install`: Open `lifetrack-shell-v1.0.0` and `cache.addAll(APP_SHELL_ASSETS)`.
  2. `activate`: Delete any older cache versions (`key !== CACHE_VERSION`).
  3. `fetch`:
     - Ignore non-GET and cross-origin requests.
     - If `request.mode === 'navigate'`, try `fetch(request)` and fall back to `caches.match('./index.html')` when offline.
     - Otherwise, return `caches.match(request)` immediately while refreshing the cache in the background when online.
- **Pseudocode**:
```text
ON INSTALL:
  CACHE_ALL(APP_SHELL_ASSETS) under CACHE_VERSION
ON ACTIVATE:
  DELETE_CACHES_EXCEPT(CACHE_VERSION)
ON FETCH(req):
  IF req is navigation: TRY network ELSE RETURN cached index.html
  ELSE: RETURN cached(req) OR network(req), updating cache in background
```
- **Actual JavaScript (`service-worker.js`)**: See `install`, `activate`, and `fetch` listeners in `service-worker.js`.
- **Practical Example**: Turning on Airplane Mode and reloading LifeTrack loads the entire UI in milliseconds from `lifetrack-shell-v1.0.0`, while all tasks and habits continue saving to IndexedDB.

---

## J. Duplicate Notification Prevention Algorithm

- **What it does**: Ensures the same reminder or smart nudge does not spam the user repeatedly across 20-second scheduler ticks, multiple tabs, or page reloads.
- **Why it is needed**: `runSchedulerTick()` checks reminders every 20 seconds and on tab focus. Without deduplication, a reminder in its 2-minute due window or a missed reminder would fire 6+ times!
- **How it works**: Generates a deterministic composite key `type:refId:stamp` (e.g., `reminder:rem_12:1764500000000`) and stores `{ key, firedAt }` persistently in IndexedDB's `notificationLog` store (plus sets `tag: key` on the browser `Notification` object). Before firing, it checks whether `nowMs - firedAt < cooldownMs`.
- **Step-by-step logic**:
  1. Build `key = buildNotificationKey(type, refId, stamp)`.
  2. Query `notificationLog` in IndexedDB for `key`.
  3. If found and `(nowMs - entry.firedAt) < cooldownMs`, abort (`return false`).
  4. Write `{ key, firedAt: nowMs }` to `notificationLog` *before* showing the notification.
  5. Display the toast / browser notification.
- **Pseudocode**:
```text
FUNCTION dispatchNotification(key, title, body, cooldownMs):
  existing = DB_GET("notificationLog", key)
  IF existing AND (NOW() - existing.firedAt) < cooldownMs:
    RETURN FALSE // Duplicate prevented!
  DB_PUT("notificationLog", { key, firedAt: NOW() })
  SHOW_TOAST_AND_SYSTEM_NOTIFICATION(title, body, tag=key)
  RETURN TRUE
```
- **Actual JavaScript (`js/notifications.js`)**: See `buildNotificationKey()`, `canFireNotification()`, and `dispatchNotification()` in `js/notifications.js`.
- **Practical Example**: If you open LifeTrack, close the tab, and reopen it 5 minutes later, the same missed reminder alert will not spam another OS notification because its key is already logged in `notificationLog` within the cooldown window.
