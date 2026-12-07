# Admin: postavke obavijesti po korisniku — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the admin page, the admin can view and change each phone user's alarm-push filter and send them a test push, the same controls the Android dialog has.

**Architecture:** Admin-only routes under the existing `/api/admin` gate in `dashboard/app.js` reuse one extracted filter validator that `/api/push/settings` also uses. `dashboard/public/admin/adminSystem.js` extends the existing "Telefoni s obavijestima" list with a collapsed form per user.

**Tech Stack:** Node.js 24 CommonJS, Express, node:test, plain browser JS (no build step).

**Spec:** `docs/superpowers/specs/2026-12-07-admin-push-postavke-design.md`

## Global Constraints

- Admin and user edit the **same** filter (`push.store.saveFilter(username, …)`); last save wins; no locking.
- `/api/push/*` user routes keep their current behaviour and responses.
- Without the FCM key / push store, the new admin routes answer the existing 503 `{ code: "PUSH_NOT_CONFIGURED" }` (`pushUnavailable`).
- Validation is one shared function, not a copy: same rules as today (`enabled`/`notifyNormal` boolean, `types` array ≤ 100 strings ≤ 128 chars, each type in the controller's cached list or in **the target user's** saved types when that list is non-empty, `maxPriority` null or integer 0–1000), error 400 `{ error: "Postavke obavijesti nisu ispravne.", code: "INVALID_PUSH_FILTER" }`.
- UI copy matches the Android dialog: "Uključeno", "Svi sustavi", "Javi alarme s prioritetom do", "Manji broj = hitnije. Prazno polje javlja sve prioritete.", "Javi i kad se alarm vrati u normalu", "Spremi", "Pošalji probnu obavijest", "Postavke su spremljene.", "Poslano na X od Y telefona.", "Probna obavijest nije poslana: nijedan telefon nije registriran."
- Follow `docs/ui-style-guide.md`; reuse existing admin classes (`admin-button`, `admin-card`, `admin-status`).

## Review Focus

- Admin saves a type only the *target* user saved earlier (controller no longer reports it) → accepted; a type only the admin saved → 400. Pinned in Task 1.
- A regular user calls any new admin route → 403 `ADMIN_REQUIRED` (existing gate). Pinned in Task 1.
- Unknown or deleted username → 404 `{ error: "Korisnik više ne postoji." }`, nothing saved. Pinned in Task 1.
- Admin form for a user must not be savable until that user's data rendered, and a failed save leaves the form as edited with the error shown. Checked in Task 2's browser step.
- Controller unreachable (empty types list): form still renders with the user's saved types and saves. Pinned in Task 1 (validator) and Task 2 (render from `filter.types`).

---

### Task 1: Admin push API

**Files:**
- Modify: `dashboard/app.js` (push routes around lines 259–262 and 316–360; admin gate around line 239)
- Test: `dashboard/test/pushApi.test.js`

**Interfaces:**
- Produces (HTTP, consumed by Task 2):
  - `GET /api/admin/push/devices` → `{ devices, configured: boolean, types: string[], filters: { [username]: { enabled, types, maxPriority, notifyNormal } } }`, `filters` has one entry per username present in `devices`.
  - `POST /api/admin/push/settings` body `{ username, enabled, types, maxPriority, notifyNormal }` → `200 { filter }` | 400 | 404.
  - `POST /api/admin/push/test` body `{ username }` → `200 { sent, total }` | 404 | 503 when `!push.configured`.
- Internal: `parsePushFilter(body, savedTypes) -> filter | null` in `app.js`, used by both `/api/push/settings` and the admin route (null → the 400 above).

- [ ] **Step 1: Write the failing tests** in `pushApi.test.js` (use the file's `startDashboard`, `login`, `post`, `get`, `register` helpers):

```js
test("admin reads and saves another user's push filter", async t => {
  const { login, post, get, register } = await startDashboard(t);
  const operator = await login("operator", "test-operator");
  const admin = await login("admin", "test-admin");
  await register(operator, "tok-op", "Pixel");
  const list = await get("/api/admin/push/devices", admin);
  assert.deepEqual(list.types, ["Alarm", "Kvar"]);
  assert.equal(list.configured, false);
  assert.deepEqual(list.filters, { operator: { enabled: false, types: [], maxPriority: null, notifyNormal: false } });
  const filter = { enabled: true, types: ["Kvar"], maxPriority: 50, notifyNormal: true };
  const saved = await post("/api/admin/push/settings", { username: "operator", ...filter }, admin);
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { filter });
  assert.deepEqual((await get("/api/push/settings", operator)).filter, filter, "the user sees the admin's change");
  assert.equal((await post("/api/admin/push/settings", { username: "operator", ...filter, maxPriority: 1001 }, admin)).status, 400);
  const gone = await post("/api/admin/push/settings", { username: "nema", ...filter }, admin);
  assert.equal(gone.status, 404);
  assert.equal((await gone.json()).error, "Korisnik više ne postoji.");
});

test("admin push routes are admin only", async t => {
  const { login, post, request } = await startDashboard(t);
  const operator = await login("operator", "test-operator");
  assert.equal((await request("/api/admin/push/devices", { headers: operator })).status, 403);
  assert.equal((await post("/api/admin/push/settings", { username: "operator", enabled: true, types: [], maxPriority: null, notifyNormal: false }, operator)).status, 403);
  assert.equal((await post("/api/admin/push/test", { username: "operator" }, operator)).status, 403);
});

test("admin save accepts the target user's stale types, not the admin's", async t => {
  // typesFail → save "Dizalica topline" as operator; typesFail=false → reload types;
  // admin saves it for operator → 200; admin saves for operator a type only admin saved → 400.
});

test("admin push test answers 503 without FCM and 404 for an unknown user", async t => {
  // startDashboard with DASHBOARD_FCM_CREDENTIALS_FILE pointing at a missing file (mock console.warn as the existing 503 test does):
  // POST /api/admin/push/test { username: "operator" } → 503 PUSH_NOT_CONFIGURED;
  // admin settings save still works (200), like the user route.
  // In DEMO_MODE=true (no store): GET /api/admin/push/devices → 503 PUSH_NOT_CONFIGURED.
});
```

Write the two commented tests out in the same style as the first.

- [ ] **Step 2: Run, verify they fail**

Run: `npm test --prefix dashboard -- --test-name-pattern="admin"` (or `node --test dashboard/test/pushApi.test.js`)
Expected: the four new tests FAIL (404 on the new routes / missing `types`, `filters`).

- [ ] **Step 3: Implement in `dashboard/app.js`**
  - Extract `parsePushFilter(body, savedTypes)` from the `/api/push/settings` POST handler; that handler calls it with the session user's saved types.
  - Extend `GET /api/admin/push/devices` with `configured`, `types: await alarmTypes()`, `filters` (`push.store.getFilter(name)` for each distinct `device.username`). `alarmTypes` is declared after the admin block today: move its declaration (and `alarmTypesCache`) above the `if (dashboardAuth)` block.
  - Add the two admin POST routes (`requireJson`, `express.json({ limit: "64kb" })` / `"4kb"`). Username check: `typeof username === "string"` and `users.find(username)`, else 404 with the copy above. Save with the target's saved types. Test route: 503 via `pushUnavailable` when `!push?.configured`, else `push.dispatcher.sendTest(user.username)`, errors via `sendOperationError(response, error, "PUSH_TEST_FAILED", "Probnu obavijest nije moguće poslati.")`.
  - In the admin gate, skip the transfer-busy/configuration counting for `request.path.startsWith("/push/")`, like `/system` (a filter is not dashboard configuration).

- [ ] **Step 4: Run tests**

Run: `npm run test:dashboard`
Expected: all pass (524 existing + 4 new).

- [ ] **Step 5: Commit**

```bash
git add dashboard/app.js dashboard/test/pushApi.test.js
git commit -m "feat(dashboard): admin API for each user's alarm push filter"
```

### Task 2: Admin page form and docs

**Files:**
- Modify: `dashboard/public/admin/adminSystem.js` (`loadPush`, lines ~113–141)
- Modify: `dashboard/public/admin/admin.css` (only if existing classes do not cover the layout)
- Modify: `dashboard/README.md` (alarm push section, the bullet list starting "In the **Obavijesti** dialog")
- Modify: `dashboard/lib/http/adminPage.js` section `#push` description text, so it mentions the settings ("…i njihove postavke obavijesti")

**Interfaces:**
- Consumes: Task 1's three admin routes and response shapes.

- [ ] **Step 1: Implement the per-user form in `loadPush`**
  - Keep the current heading and phone rows with **Ukloni**.
  - Below them a `<details>` with `<summary>Postavke obavijesti</summary>` containing a `<form>`: Uključeno checkbox, fieldset "Sustavi" with "Svi sustavi" and one checkbox per name in `[...new Set([...types, ...filter.types])]`, number input 0–1000 with the hint, "Javi i kad se alarm vrati u normalu", buttons **Pošalji probnu obavijest** (type=button) and **Spremi** (submit), and a per-user `role="status"` line.
  - "Svi sustavi" behaviour exactly as `public/shared/pushSettings.js`: checking it clears the boxes; checking any box clears it; saving sends `types: []` when it is checked; empty priority → `null`.
  - Build controls with `document.createElement` + `textContent` (usernames and type names are untrusted strings; no `innerHTML`). Give each input a unique `id` (prefix + index) so labels work.
  - When `configured` is false, the controls are disabled and the form shows "Push obavijesti nisu postavljene na serveru."
  - Save: `request("/api/admin/push/settings", { username, … })`, disable **Spremi** while in flight, show "Postavke su spremljene." or the error; do not re-render the list on success (keeps the open `<details>`).
  - Test: same messages as the Android dialog.

- [ ] **Step 2: README** — add one bullet: the admin page shows each phone user's notification settings and can change them and send a test notification; the admin and the user edit the same settings and the last save counts.

- [ ] **Step 3: Verify in the browser**

Start a throwaway dashboard (`DEMO_MODE=false`, `MIDDLEWARE_URL` pointing at an unused local port, temp `DASHBOARD_DB_FILE`, test credentials), register a phone for `operator` with `POST /api/push/devices`, open `/admin` as admin:
  - the operator's block shows "Postavke obavijesti"; opening it shows the fields; saving shows "Postavke su spremljene.", and `GET /api/push/settings` as operator returns the saved filter;
  - "Svi sustavi" toggling behaves as on the phone;
  - with no FCM key the controls are disabled with the message;
  - 412 px wide: nothing overflows.

- [ ] **Step 4: Run tests**

Run: `npm run test:dashboard`
Expected: all pass (the asset check in `pushSettingsUi.test.js` still parses `adminSystem.js`).

- [ ] **Step 5: Commit**

```bash
git add dashboard/public/admin/adminSystem.js dashboard/README.md
git commit -m "feat(dashboard): edit each user's alarm push settings on the admin page"
```
(Add `dashboard/lib/http/adminPage.js` and `admin.css` when changed.)
