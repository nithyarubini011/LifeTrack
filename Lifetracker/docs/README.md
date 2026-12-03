# LifeTrack — Offline-First Personal Productivity Assistant

LifeTrack is a complete, zero-framework, offline-first **Progressive Web App (PWA)** built with **HTML5**, **CSS3**, **Vanilla JavaScript (ES6+)**, **IndexedDB**, **LocalStorage**, **Service Workers**, and the **Notifications API**.

It is designed both as a daily personal assistant for organizing studies, work, projects, personal goals, habits, and schedules — and as a real-world codebase for learning modern web engineering.

## Key Features

- **Dashboard**: Today's date, personalized welcome, daily motivation, task KPIs (today, completed, pending, overdue), circular daily progress meter, 7-day productivity summary chart, and focus lists.
- **Smart Task Manager**: Full CRUD (Create, Read, Update, Delete), categories (`Study`, `Work`, `Personal`, `Projects`, `Health`, `Other`), priorities (`High`, `Medium`, `Low`), due dates/times, recurring tasks (`Daily`, `Weekly`, `Monthly`), live search, status filters (`All`, `Pending`, `Completed`, `Overdue`), and sorting (`Priority`, `Due Date`, `Creation Time`).
- **Smart Reminder System**: Custom reminder dates/times, multiple reminders per task, recurring reminders, snoozing, dismissal, missed-reminder detection, smart unfinished-task nudges, duplicate notification prevention, quiet hours, and permission handling.
- **Habit Tracker**: Habit creation/editing, daily check-ins, active & longest streak calculation, 7-day interactive grid, and 30-day consistency heatmap.
- **Daily Planner**: Morning / Afternoon / Evening time-blocking, daily goals, daily reflection/review, and tomorrow's preparation notes.
- **Offline-First PWA**: Installable on Android and desktop ("Add to Home Screen"), Service Worker shell caching, and local-only data storage.
- **Backup & Restore**: Export all data as JSON, validate imported JSON backups before restoring, and confirmation dialogs before destructive actions.

## Project Structure

```text
LifeTrack/
  index.html
  manifest.json
  service-worker.js
  .gitignore
  css/
    style.css
    responsive.css
  js/
    app.js
    database.js
    tasks.js
    reminders.js
    notifications.js
    habits.js
    planner.js
    settings.js
    utils.js
  assets/
    icons/
      icon.svg
      icon-192.png
      icon-512.png
      icon-maskable-512.png
  tests/
    algorithms.test.mjs
  docs/
    README.md
    ARCHITECTURE.md
    ALGORITHMS.md
    LEARNING_NOTES.md
    SETUP_GUIDE.md
    TESTING.md
```

## Documentation Index

- [Architecture Guide](./ARCHITECTURE.md) — System design, storage model, PWA lifecycle, and Android background notification architecture.
- [Algorithms Explained](./ALGORITHMS.md) — Step-by-step explanations, pseudocode, JavaScript implementations, and examples for all 10 core algorithms.
- [Beginner Learning Notes](./LEARNING_NOTES.md) — Plain-English guide covering all 18 foundational web concepts with LifeTrack examples and exercises.
- [Setup Guide](./SETUP_GUIDE.md) — How to run locally, install as a PWA on Android/desktop, and publish on GitHub Pages.
- [Testing Report](./TESTING.md) — Automated unit tests and end-to-end verification results.
