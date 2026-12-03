# LifeTrack Architecture

## 1. Architectural Overview

LifeTrack follows a **layered, modular client-side architecture** using native browser APIs with zero external runtime dependencies.

```text
+-------------------------------------------------------------------+
|                        UI Layer (index.html)                      |
|         css/style.css + css/responsive.css (Dark / Light)         |
+-------------------------------------------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
|               Application Orchestrator (js/app.js)                |
|     Navigation, Dashboard, Modals, PWA Install, Backup UI         |
+-------------------------------------------------------------------+
       |               |               |               |
       v               v               v               v
  js/tasks.js    js/reminders.js   js/habits.js   js/planner.js
  (Alg A,B,C,D,F)  (Alg E, H)        (Alg G)      (Time-blocks)
       |               |
       |               v
       |       js/notifications.js (Alg J + Notification API)
       v               |
+-------------------------------------------------------------------+
|      Persistence Layer (js/database.js + js/settings.js)          |
|   IndexedDB ("LifeTrackDB")        LocalStorage (Preferences)     |
+-------------------------------------------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
|            Offline PWA Layer (service-worker.js)                  |
|      App Shell Cache ("lifetrack-shell-v1.0.0") (Alg I)           |
+-------------------------------------------------------------------+
```

### Structure Improvement Notes

In addition to the requested core files, two lightweight additions were made for engineering best practices:
1. `tests/algorithms.test.mjs`: Automated zero-dependency Node.js unit tests using `node:test` so every core algorithm can be verified repeatably after edits.
2. `.gitignore`: Ensures editor files, OS thumbnails, and temporary logs are excluded before pushing to GitHub.

---

## 2. Two-Tier Storage Design

LifeTrack uses **two complementary browser storage mechanisms**:

### A. IndexedDB (`LifeTrackDB`, Version 1) — Structured Application Data
Used for larger, queryable, structured collections in `js/database.js`:
- `tasks` (`keyPath: 'id'`, indexes: `completed`, `dueDate`, `category`, `createdAt`)
- `reminders` (`keyPath: 'id'`, indexes: `taskId`, `remindAt`, `status`)
- `habits` (`keyPath: 'id'`, index: `createdAt`)
- `planner` (`keyPath: 'date'`)
- `notificationLog` (`keyPath: 'key'`, index: `firedAt`)

Why IndexedDB? It is asynchronous (never freezes the UI), supports structured objects and indexes, holds far more data than LocalStorage, and persists offline across browser restarts.

### B. LocalStorage (`lifetrack_settings_v1`) — Lightweight Settings
Used in `js/settings.js` for small synchronous preferences needed immediately at startup (like applying the Dark or Light theme before rendering):
- `userName`, `theme`, `notificationsEnabled`, `smartNudgesEnabled`, `soundEnabled`, `unfinishedCheckIntervalMin`, `quietHoursStart`, `quietHoursEnd`.

---

## 3. Data Models

### Task Record (`tasks`)
```json
{
  "id": "task_...",
  "title": "Review JavaScript Arrays",
  "description": "Practice map, filter, sort",
  "category": "Study",
  "priority": "high",
  "dueDate": "2026-11-30",
  "dueTime": "18:00",
  "recurrence": "none",
  "completed": false,
  "completedAt": null,
  "createdAt": 1764500000000,
  "updatedAt": 1764500000000,
  "recurrenceSpawned": false
}
```

### Reminder Record (`reminders`)
```json
{
  "id": "rem_...",
  "taskId": "task_...",
  "title": "Hey! You planned to study today. Have you started?",
  "remindAt": 1764503600000,
  "recurrence": "none",
  "status": "pending",
  "createdAt": 1764500000000,
  "snoozedUntil": null
}
```

### Habit Record (`habits`)
```json
{
  "id": "habit_...",
  "name": "Code 30 minutes",
  "category": "Study",
  "targetPerWeek": 6,
  "cue": "After breakfast",
  "completedDates": ["2026-11-28", "2026-11-29", "2026-11-30"],
  "createdAt": 1764400000000
}
```

### Planner Day Record (`planner`)
```json
{
  "date": "2026-11-30",
  "timeBlocks": [
    { "id": "blk_...", "title": "Deep Study", "startTime": "09:00", "endTime": "10:30", "category": "Study", "completed": false }
  ],
  "goals": [
    { "id": "goal_...", "text": "Finish chapter 3", "completed": false }
  ],
  "review": { "mood": "good", "wins": "...", "challenges": "..." },
  "tomorrowPrep": "..."
}
```

---

## 4. Browser & Android Notification Limitations (Honest Technical Analysis)

### What Standard PWAs Can Do
- When LifeTrack is open in a tab or minimized while the browser process is alive, `js/reminders.js` runs periodic checks (`setInterval` + `visibilitychange` + `focus`) and fires notifications via `ServiceWorkerRegistration.showNotification()` or `new Notification()`.
- When the user returns after the app was closed, **Algorithm H (Missed Reminder Detection)** immediately identifies any overdue active reminders, surfaces the live in-app banner, and lets the user snooze or dismiss them.

### What Standard PWAs Cannot Guarantee
- **When the browser is completely closed or force-stopped**, JavaScript timers (`setInterval`, `setTimeout`) do **not** run.
- **On Android**, Doze Mode, Adaptive Battery, and OEM background killers suspend background browser processes.
- **On iOS Safari**, PWAs do not support arbitrary local background wakeups without server-sent Web Push.
- Therefore, **no local-only browser timer can guarantee exact-time delivery while the browser/phone app is completely closed**.

### How Reliable Closed-App Notifications Would Be Implemented Later (Native Android Path)
To achieve guaranteed background delivery even after the app is swiped away or the phone reboots:
1. **Native Android Wrapper (Kotlin or Capacitor/Trusted Web Activity + Native Plugin)**:
   - Use **`WorkManager`** (`OneTimeWorkRequest` / `PeriodicWorkRequest`) for deferrable background reminder checks (e.g., unfinished-task nudges that survive app restarts and device reboots).
   - Use **`AlarmManager.setExactAndAllowWhileIdle()`** (with `SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM` permission where appropriate) paired with a `BroadcastReceiver` and Android `NotificationChannel` for exact-minute task reminders.
2. **Optional Server-Backed Web Push (for pure web)**:
   - A backend scheduler + **Push API / Firebase Cloud Messaging (FCM)** wakes the Service Worker via the `push` event even when the browser tab is closed (requires internet and a server, which LifeTrack intentionally avoids for local-first offline independence).
