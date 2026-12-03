# LifeTrack Setup & Deployment Guide

## Why You Should Serve LifeTrack Over HTTP (Not `file://`)

Modern browsers block **ES6 Modules** (`<script type="module">`) and **Service Workers** when opening `index.html` directly via `file:///...` for security reasons.
Running a local web server takes one command and requires zero frameworks.

---

## 1. Run Locally (Choose Any One Option)

### Option A: Using Python (Built-in)
Open a terminal inside the `Lifetracker` folder and run:
```bash
python -m http.server 8080
```
Then open your browser to:
`http://localhost:8080`

### Option B: Using Node.js
```bash
npx serve . -l 8080
```
(Or any static file server on `localhost:8080`.)

### Option C: VS Code Live Server
If using VS Code, install the **Live Server** extension, right-click `index.html`, and select **Open with Live Server**.

---

## 2. Install as a Desktop or Android App (PWA)

### Desktop (Chrome / Edge)
1. Open `http://localhost:8080` (or your HTTPS GitHub Pages URL).
2. Look for the **Install** icon in the browser's address bar, or click **Install LifeTrack App** in LifeTrack's sidebar/Settings.
3. Confirm installation — LifeTrack opens in its own standalone app window and works offline.

### Android (Chrome)
1. Host LifeTrack over **HTTPS** (e.g., free GitHub Pages — required for Service Workers on remote phones) or via USB port-forwarding (`chrome://inspect`).
2. Open the URL in Chrome on Android.
3. Tap the **⋮** menu -> **Add to Home screen** / **Install app**.
4. Open LifeTrack from your Android Home Screen!

---

## 3. Test Offline Mode

1. Visit LifeTrack once while online so `service-worker.js` caches the app shell.
2. Go to **Settings & Data** -> check **Service Worker: Active & Ready Offline** and **Cached App Shell Files**.
3. Turn on **Airplane Mode** (or open DevTools `F12` -> **Network** -> select **Offline**).
4. Refresh the page — LifeTrack loads cleanly, and creating/editing tasks, habits, and planner items continues working via IndexedDB.

---

## 4. Publish on GitHub & GitHub Pages

1. Initialize Git in the project root:
   ```bash
   git init
   git add .
   git commit -m "Initial LifeTrack PWA release"
   ```
2. Create a new repository on GitHub (e.g. `LifeTrack`) and push:
   ```bash
   git branch -M main
   git remote add origin https://github.com/<your-username>/LifeTrack.git
   git push -u origin main
   ```
3. In your GitHub repository: **Settings** -> **Pages** -> **Source: Deploy from a branch** -> select `main` and `/ (root)` -> **Save**.
4. Wait ~1 minute and open `https://<your-username>.github.io/LifeTrack/` — your installable HTTPS PWA is live!

---

## 5. Run the Automated Unit Tests

```bash
node --test tests/algorithms.test.mjs
```
