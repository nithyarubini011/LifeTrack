# LifeTrack Beginner Learning Notes

Welcome! This guide teaches you how **LifeTrack** works from the ground up. Every single concept below is illustrated using real code from this project, followed by a small hands-on exercise you can try yourself.

---

## 1. What is HTML?
**HTML (HyperText Markup Language)** is the skeleton of a webpage. It defines the meaning and structure of elements: headings, buttons, forms, navigation bars, and cards.

**In LifeTrack (`index.html`)**:
```html
<button type="button" class="btn btn-primary" id="tasks-add-btn">+ New Task</button>
```
Here `<button>` tells the browser this is a clickable button, `id="tasks-add-btn"` gives it a unique name so JavaScript can find it, and `class="btn btn-primary"` lets CSS style it.

**Try it**: Search `index.html` for `view-habits` and see how the Habit Tracker section is structured.

---

## 2. What is CSS?
**CSS (Cascading Style Sheets)** controls the visual design — colors, spacing, typography, layout grids, and mobile responsiveness.

**In LifeTrack (`css/style.css` and `css/responsive.css`)**:
We use **CSS Variables** (`--bg-app: #0B1120;`, `--primary: #2563EB;`) at the top of `css/style.css`. That way, switching to Light Mode only requires changing those variable values under `html[data-theme="light"]`!

**Try it**: Open `css/style.css` and inspect `.stats-grid` (4 columns on desktop), then look at `css/responsive.css` to see how it shrinks to 2 columns on phones.

---

## 3. What is JavaScript?
**JavaScript (JS)** is the programming language that makes the page interactive. While HTML is the skeleton and CSS is the clothing, JavaScript is the brain: it handles button clicks, saves data, filters tasks, and calculates streaks.

**In LifeTrack (`js/*.js`)**:
We split JavaScript into **ES6 Modules** (`import` and `export`), so task logic lives in `js/tasks.js`, habit logic lives in `js/habits.js`, and database logic lives in `js/database.js`.

---

## 4. What are Variables and Data Types?
A **variable** is a named box that holds a value.
- `const` = a variable whose binding won't be reassigned (use by default).
- `let` = a variable whose value will change (e.g., a loop counter).

Common **data types** in LifeTrack:
- **String** (text): `'Study'`, `"Review JavaScript"`
- **Number**: `15`, `1764500000000` (timestamps in milliseconds)
- **Boolean** (`true` / `false`): `completed: false`
- **Null / Undefined**: `completedAt: null` (intentionally empty)
- **Array** (ordered list): `['2026-11-28', '2026-11-29']`
- **Object** (key-value bundle): `{ title: 'Walk', priority: 'medium' }`

**In LifeTrack (`js/utils.js`)**:
```javascript
export const TASK_CATEGORIES = ['Study', 'Work', 'Personal', 'Projects', 'Health', 'Other'];
```

---

## 5. What are Functions?
A **function** is a reusable block of instructions that takes inputs (**parameters**), does work, and optionally returns an output.

**In LifeTrack (`js/tasks.js`)**:
```javascript
export function isTaskOverdue(task, nowMs = Date.now()) {
  if (!task || task.completed || !task.dueDate) return false;
  const dueMs = combineDateTimeToMs(task.dueDate, task.dueTime || '23:59');
  return dueMs !== null && dueMs < nowMs;
}
```
Notice how `isTaskOverdue` is small, clear, and reusable on the Dashboard, Tasks list, and Reminders!

---

## 6. What are Arrays and Objects?
- An **Object** represents one thing with named properties (like one Task).
- An **Array** holds a list of things (like all your Tasks).

**In LifeTrack**:
```javascript
const tasks = [
  { id: 'task_1', title: 'Read notes', priority: 'high', completed: false },
  { id: 'task_2', title: 'Go for a walk', priority: 'low', completed: true }
];
```
We use array methods like `.filter()` (keep matching items), `.sort()` (order items), and `.map()` (turn each item into HTML).

**Try it**: Look at `renderTaskCardHtml` in `js/tasks.js` to see `.map()` turning an array of task objects into HTML cards.

---

## 7. What is DOM Manipulation?
The **DOM (Document Object Model)** is the live tree of HTML elements inside the browser's memory. **DOM manipulation** means using JavaScript to read or update what is shown on screen.

**In LifeTrack (`js/app.js`)**:
```javascript
document.getElementById('stat-completed-tasks').textContent = String(completedCount);
```
This finds `<strong id="stat-completed-tasks">` and updates its number whenever you complete a task. (Note: we also use `escapeHtml()` before inserting user text via `innerHTML` to keep the app safe from XSS bugs.)

---

## 8. What are Event Listeners?
An **event listener** waits for something to happen (a mouse click, typing in a search box, submitting a form, or going offline) and runs a function in response.

**In LifeTrack (`js/tasks.js`)**:
```javascript
searchInput.addEventListener('input', (e) => {
  taskState.search = e.target.value;
  render();
});
```
Every time you type a letter into the search box, the `'input'` event fires and re-renders the filtered task list.

---

## 9. What is CRUD?
**CRUD** stands for the 4 basic operations of any data-driven app:
- **C**reate: Adding a new task (`putRecord(STORES.TASKS, taskRecord)`)
- **R**ead: Loading all tasks (`getAllRecords(STORES.TASKS)`)
- **U**pdate: Editing a task or marking it completed
- **D**elete: Removing a task (`deleteRecord(STORES.TASKS, taskId)`)

Every core LifeTrack feature (Tasks, Reminders, Habits, Planner) implements full CRUD.

---

## 10. What is IndexedDB?
**IndexedDB** is a built-in NoSQL database inside your web browser. Unlike temporary JavaScript variables (which vanish when you close the tab), IndexedDB saves structured objects permanently on your device.

**In LifeTrack (`js/database.js`)**:
Our database is named `LifeTrackDB` and holds 5 "object stores" (like tables): `tasks`, `reminders`, `habits`, `planner`, and `notificationLog`. Because reading from disk takes a tiny bit of time, IndexedDB is **asynchronous** and uses JavaScript `Promise` / `async` / `await`.

---

## 11. What is LocalStorage?
**LocalStorage** is a simpler key-value store in the browser that only stores small text strings synchronously.

**In LifeTrack (`js/settings.js`)**:
We save lightweight preferences (`theme: "dark"`, `userName: "Friend"`, quiet hours) in LocalStorage under `'lifetrack_settings_v1'` so the theme can be read instantly on startup. Larger collections stay in IndexedDB.

---

## 12. What is a Service Worker?
A **Service Worker** is a special background script that sits between your web app and the network. It can intercept requests and return cached files from disk when there is no internet connection.

**In LifeTrack (`service-worker.js`)**:
1. On `install`, it downloads and caches `index.html`, CSS, JS, and icons.
2. On `fetch`, if you are offline, it serves those saved files directly from Cache Storage.

---

## 13. What is a PWA (Progressive Web App)?
A **PWA** is a website enhanced with modern browser features so it feels and behaves like a native mobile/desktop app:
- Works offline (`service-worker.js`)
- Has an app name, theme color, and home-screen icons (`manifest.json`)
- Can be installed via **Add to Home Screen** without an app store.

---

## 14. What is an API?
An **API (Application Programming Interface)** is a set of ready-made functions and rules that lets your code talk to another system.

In LifeTrack, we don't call external internet APIs — instead, we use built-in **Browser Web APIs**:
- **IndexedDB API** (local database)
- **Notifications API** (desktop/mobile alert banners)
- **Cache Storage API** (offline files)
- **Web Audio API** (gentle reminder chime)

---

## 15. What is a Notification System?
A notification system decides **when** to alert the user, **how** to alert them (system popup, in-app banner, or sound), and **how not to repeat** the same alert (`Algorithm J`).

In `js/reminders.js` and `js/notifications.js`, LifeTrack checks reminders every 20 seconds while open, detects missed reminders on startup, respects quiet hours, and remembers fired keys in `notificationLog`.

---

## 16. What is an Algorithm?
An **algorithm** is a clear, step-by-step recipe for solving a problem.
For example, **Algorithm G** (`calculateHabitStreaks` in `js/habits.js`) takes a messy array of dates and follows exact steps to compute your active streak and longest streak. See [ALGORITHMS.md](./ALGORITHMS.md) for all 10 algorithms!

---

## 17. What is Git?
**Git** is a version control tool installed on your computer. It takes snapshots ("commits") of your project over time so you can experiment safely, compare changes, and undo mistakes.

Basic commands:
```bash
git status          # See which files changed
git add .           # Stage changes for a snapshot
git commit -m "Add habit streak feature"
```

---

## 18. What is GitHub?
**GitHub** is an online platform that hosts Git repositories in the cloud. It lets you back up your code, collaborate with others, and even host static PWAs like LifeTrack for free using **GitHub Pages**.

---

## Hands-On Beginner Exercises

1. **Add a 7th Task Category**: Find `TASK_CATEGORIES` in `js/utils.js` and the `<select id="task-category-input">` options in `index.html`, and add `"Finance"`.
2. **Change the Default Snooze Time**: In `js/reminders.js`, find where `snoozeReminder(activeBannerReminderId, 15)` is called and change `15` to `10`. Update the button text in `index.html` to `Snooze 10m`.
3. **Add Your Own Motivational Quote**: Open `js/utils.js`, add a quote to `MOTIVATIONAL_MESSAGES`, and reload the Dashboard!
4. **Inspect IndexedDB in Your Browser**: Open Developer Tools (`F12` in Chrome/Edge) -> **Application** tab -> **IndexedDB** -> `LifeTrackDB` -> `tasks` to see your saved tasks live!
