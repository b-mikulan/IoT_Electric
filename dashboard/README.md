# IoT Electric PLC dashboard

This is the second, independent Node.js service. It polls the protected DDC middleware, detects changed values with `EventEmitter`, and pushes only those changes to open browsers over Server-Sent Events. The browser never receives the middleware username or password.

For end users, see the [Croatian dashboard user guide](../docs/korisnicke-upute-dashboard.html). It is a standalone HTML file with embedded screenshots, image zoom and print/PDF styling; it can be opened offline and shared as one file.

## Source layout

- `public/pages/` contains the HTML entry points. Frontend assets are grouped under `public/dashboard/`, `public/devices/`, `public/admin/`, `public/trends/`, `public/transfer/` and `public/shared/`.
- `public/partials/` holds markup shared by `index.html` and `technical.html`: the dialogs and their item templates. A page pulls a partial in with a line such as `{{> dialogs appTheme}}`, and the server composes the page on each request (`lib/http/pageTemplates.js`). Edit a shared dialog in the partial, not in the pages. Inside a partial, `{{#appTheme}}…{{/appTheme}}` marks markup only for the page that loads `dashboardTheme.css`, and `{{^appTheme}}…{{/appTheme}}` marks markup for the page that does not.
- `lib/auth/` handles accounts, sessions and room access. `lib/devices/` handles device commands, metadata and room organization.
- `lib/telemetry/` handles polling, history and refresh scopes. `lib/storage/` holds SQLite, the configuration stores and import/export.
- `lib/http/` serves the existing asset URLs and writes Server-Sent Events.
- Visual design tokens live in the `:root` block at the top of `public/shared/styles.css`, which every page loads, including the sign-in and admin pages. They cover colour, type, spacing, radii and shadows. Use them instead of hex values. Blue (`--action`) is reserved for actions, links, selection and focus. Green, amber and red (`--ok`, `--warn`, `--alarm`) mean normal, abnormal and alarm states. The same tokens also feed Materialize's `--md-sys-color-*` and `--btn-*` variables. `public/devices/deviceCards.css` writes each token with a fallback (`var(--ink, #23292D)`) because the user guide embeds that file without `styles.css`. The full visual rules (page header, components, text and accessibility) are in `docs/ui-style-guide.md`.
- Light and dark themes use the same token names. The dark values are defined twice in `styles.css`, under `:root[data-theme="dark"]` and under `@media (prefers-color-scheme: dark)` for pages without JavaScript, and a test keeps the two blocks identical. `public/shared/theme.js` is loaded as a blocking script in every page's `<head>`, before the stylesheets, so the chosen theme is applied before the first paint. It sets `data-theme` (the applied theme) and `data-theme-choice` (`light`, `dark` or `system`) on `<html>`, and it adds the theme switch (sun, moon and screen icons labelled **Svijetla tema**, **Tamna tema** and **Tema sustava**) at the end of the header actions, or under the panel on the sign-in and password pages. The choice is a per-browser preference saved in `localStorage` under `iotElectric.dashboard.theme`; **Tema sustava** removes the key and follows the operating system, including later changes. Without storage, the page follows the system theme. Code that reads colours once, such as the trends chart, listens for the `iot-themechange` event on `document` and redraws. `/theme.js` is served without sign-in, like `/styles.css`.
- The interface defaults to Croatian. Open **Moje postavke → Jezik** (**My settings → Language**) and select **Hrvatski** or **English**. The page reloads immediately. The sign-in and password setup pages also offer **HR | EN** below the form. The choice is a per-browser cookie (`iot_dashboard_lang`, one year); without it, or with any other value, pages are Croatian. The Croatian text is the key and `public/shared/en.js` holds the English. `public/shared/i18n.js` translates texts written by scripts, and `lib/http/language.js` translates the page markup before it is sent. API messages stay Croatian, because all clients share them over SSE, and the browser translates them; a text without a translation is shown in Croatian. Names entered by users, controller descriptions and alarms, push notifications and the mobile app's own screens are not translated. `/i18n.js` and `/en.js` are served without sign-in. How to write new texts is in `docs/ui-style-guide.md`.

## Quick preview

```sh
cp .env.example .env
npm install
npm start
```

Set your dashboard credentials in `.env`, then open `http://localhost:3001` and sign in. Demo mode is enabled by default and is visibly marked in the interface.

## Navigation

Every signed-in page has the same sidebar: **Zgrada** (Uređaji, Tehnički prikaz), **Uvid** (Trendovi, Alarmi) and, for administrators, **Administracija** (users, notifications, system, building organization, building scan and **Prijenos postavki**). Without sign-in there is no admin page, so that group holds only **Prijenos postavki**. **Moje postavke** and sign-out are at the bottom. **Moje postavke** opens a dialog with this browser's own choices: the language, the theme (not in the mobile app, which follows the phone), **Kartice / Pločice**, and **Moje obavijesti** where phone notifications are available. The language is saved in a cookie. The theme and card view are saved in `localStorage`. On desktop the sidebar can be collapsed to icons (remembered per browser); below 760 px and in the mobile app it is a drawer opened from the page header. Pages are composed per session, so they are sent with `Cache-Control: private`.

The device view lists every device in order: floor, room, then kind of device. Above the cards there is only a search field for names, full paths and room labels; it stays as readings update and only filters the display. Floors appear in the sidebar under **Uređaji** as shortcuts, not filters: choosing one clears an active search, loads the cards up to that floor and moves focus to its heading. Each floor and room heading has a ↻ button that refreshes what it covers (see [SETTINGS.md](SETTINGS.md#manual-device-room-and-floor-refresh)).

Administrators (and everyone when there is no sign-in) get **Uredi raspored** in the header of the device and technical views. It opens a bar with the tools the page and installation offer: **Prostorije** and **Odaberi uređaje** (device view only), **Vidljivost pointova** and **Dodaj pointove**; without sign-in also **Postavke osvježavanja**, since there is no admin area. The button reads **Gotovo** while the bar is open; closing it also ends device selection. Edit mode is not remembered across reloads. The links `/#rooms`, `/#visibility` and `/#discovery` still open those dialogs directly. While polling is paused, those who manage the dashboard see an amber bar under the header, with a link to **Sustav** in the admin area (or, without sign-in, a button for the refresh settings); regular users do not get it.

## Dashboard accounts

Set the following variables in the dashboard's local `.env`, the repository-root `.env` for Docker Compose, or the Portainer stack environment.

| Account | Username variable | Password variable |
| --- | --- | --- |
| Administrator | `DASHBOARD_ADMIN_USER` | `DASHBOARD_ADMIN_PASSWORD` |

Sign in as the administrator and open **Korisnici i prava** under **Administracija** in the sidebar to add, rename or delete dashboard users, change their passwords and choose which rooms each user can view. New users start with no rooms selected. **Pregled svih prostorija i uređaja bez prostorije** also includes future rooms and devices without an assigned room. Choose **Samo čitanje** or **Čitanje i upravljanje** for each room. The second option allows supported device commands for that room, subject to the configured point permissions and controller checks. Users can refresh the devices and rooms they can view. Enable **Dopusti uređivanje postavki kartica** to let a user change the card name, displayed readings and unit for accessible devices. Card changes are shared across accounts. Administrators manage device placement, point configuration, discovery, global polling and backups. All signed-in users can view trends and alarms for the building. Existing grants remain read-only until an administrator adds control permission. Updating or deleting an account ends its active sessions. Sessions also expire after 12 hours or when the dashboard process restarts. **Zapamti me na ovom uređaju** on the sign-in page (ticked by default in the mobile app) keeps the session for `DASHBOARD_REMEMBER_DAYS` days (default 30) after its latest use instead; `0` hides the option. Remembered sessions still end when the dashboard restarts, when the password changes or the account is updated or deleted, and with **Odjavi sve sesije**.

Regular accounts, room IDs and scrypt password hashes are stored in SQLite. Existing `DASHBOARD_LOGIN_USER` and `DASHBOARD_LOGIN_PASSWORD` can seed a regular account with read access to all rooms if there is no legacy users file. This happens once, when the database is initialized.

Set a temporary password when creating a user or resetting their password. The user signs in with it and must choose a different password before accessing the dashboard. The temporary password stops working once setup is complete. Existing passwords remain valid when the database upgrades.

The admin page includes user search, room search and floor filters, a selected-rooms view and bulk selection of the displayed rooms. Filtering never clears existing room selections. The session count shows currently valid sign-ins (including administrator sessions), rather than the number of open tabs; **Odjavi sve sesije** signs a regular user out everywhere without changing the account or password. Counts refresh every 30 seconds while the page is visible. The system section shows connection and polling status and opens the shared polling settings. **Stanje instalacije** shows the dashboard and middleware versions (warning when they differ), whether the middleware is reachable (`/health` only, no controller call), the number of configured points, and hints when HTTPS or reverse-proxy settings do not match the current request. **Provjeri vezu s kontrolerom** runs one read-only `GET /api/info` through the middleware on request; it is refused during a building scan and distinguishes rejected middleware credentials, a controller fault and an unreachable middleware. With SQLite storage, **Preuzmi backup baze** (`GET /api/admin/backup`) downloads a consistent copy of the whole database, including accounts and password hashes but not the environment-only administrator, the middleware password or building scans. Restore by stopping the dashboard and replacing `dashboard.sqlite`. The section also links to room organization, point visibility, discovery, configuration transfer and diagnostics where available. Configuration exports do not include user accounts.

For HTTPS deployments, set `DASHBOARD_SECURE_COOKIES=true` so browsers send the session cookie only over HTTPS. The session cookie is `SameSite=Lax` so that the mobile app, which opens the dashboard from its own origin, keeps the sign-in; cross-site POSTs still do not carry it.

**Admin → Organizacija zgrade → Predloži organizaciju** prepares an offline preview from saved metadata and configured visible devices. It suggests missing rooms from exact ancestor zones with manual assignments, or uniquely matching registered room names. An optional full branch and target room let an administrator preview bulk placement. Explicit device room choices (including no room), room suppression rules and saved membership lists take precedence. Possible same-room light/sensor grouping requires individual review; it does not prove physical group membership. Existing automatic sensor grouping stays automatic. The preview lists room-access changes, supports selecting a subset and rejects application if configuration or user grants changed. Application saves a downloadable backup and broadcasts the updated settings; restore the backup through **Prijenos postavki**. SQLite uses the existing ten-backup retention; file-backed storage (used only when the dashboard runs without a database, e.g. in tests) keeps organization backups beside the device settings file. See [ORGANIZATION.md](ORGANIZATION.md) for the API and scope.

## Dashboard storage

Docker Compose and Portainer use `/app/config/dashboard.sqlite` on the mounted configuration volume. Local runs use `dashboard.sqlite` beside the configured `WIDGETS_FILE`, or under `dashboard/config/` when no widget file is configured. Override the location with `DASHBOARD_DB_FILE`. The dashboard service must be able to write to that directory. Use a separate database file for each dashboard instance.

On the first start the dashboard imports point definitions, device cards, rooms and floors, room permissions, users, saved polling settings and catalog metadata from the existing configuration. Keep the same volume and legacy file variables for the upgrade. `DASHBOARD_USERS_FILE` selects the old users file if it has a custom location. If present, an interrupted legacy import is recovered before migration. The database takes over after a successful migration, and subsequent edits to the legacy files have no effect.

To move a complete instance including accounts, stop the dashboard and copy `dashboard.sqlite` to the destination volume. Supply the destination's middleware credentials and administrator account through its environment. For a configuration-only transfer, use **Prijenos postavki**.

## Move a dashboard to another server

Open **Prijenos postavki** on the dashboard, or `/transfer.html`.

1. On the source dashboard, click **Preuzmi postavke** to download `dashboard-backup.json`.
2. Deploy the updated dashboard image on the destination server with its own working EWS/middleware connection and a persistent writable configuration volume.
3. Open **Prijenos postavki** on that server, select the downloaded file and review the point, card and room counts. Confirm **Želim primijeniti ovaj prikaz na dashboard**, then click **Uvezi postavke**.

The versioned JSON bundle contains widget definitions, visibility and write flags, card names, room assignments, chosen readings and units, saved device metadata and polling settings. It excludes live values, accounts, credentials and EWS addresses. All open dashboard views reload after import. The poller discards results from any in-flight read of the old configuration and starts a fresh read.

The page also accepts an older `widgets.json` array. That replaces the point list while retaining destination card preferences for matching owners and any available destination metadata. It cannot transfer source room assignments or descriptions; use the full bundle for this building. Imports replace the point set rather than merging it, so deliberately removed duplicate points stay removed. Maximum upload size: 16 MB. If a reverse proxy limits request bodies, allow at least 16 MB there as well.

For Docker Compose or Portainer, set these stack variables (middleware credentials remain configured separately):

```dotenv
DASHBOARD_DEMO_MODE=false
DASHBOARD_DB_FILE=/app/config/dashboard.sqlite
DASHBOARD_POLL_INTERVAL_MS=180000
DASHBOARD_READ_BATCH_SIZE=128
DASHBOARD_READ_BATCH_DELAY_MS=1000
DASHBOARD_MIDDLEWARE_TIMEOUT_MS=30000
```

Both Compose definitions mount `/app/config` read/write. Keep that volume across redeploys. A fresh live deployment can start with an empty database and accept an upload.

Preview validates the entire document. The confirmation token covers both the upload and the current configuration, so an intervening change requires another preview. Import waits for queued storage work and rejects concurrent edits or discovery. SQLite commits the previous configuration backup and the replacement together. To restore the previous configuration, download it using **Preuzmi prethodne postavke** after import, or open `/api/dashboard-transfer/backups/<backup-id>` as administrator, then import that JSON file.

API: `GET /api/dashboard-transfer/status`, `GET /api/dashboard-transfer/export`, `POST /api/dashboard-transfer/preview` with `{document}`, and `POST /api/dashboard-transfer/import` with `{document, token}`.

## Trends and alarms

Open **Trendovi** or **Alarmi** in the sidebar (or `/trends.html`). The page uses locally served [DataTables](https://datatables.net/) for searchable, sortable, paginated tables and [Chart.js](https://www.chartjs.org/) for a history line chart. No CDN access is required in the browser.

Use **Pronađi trend kroz mape kontrolera** to browse from the root or paste a known container ID. Select a history item, choose **Od** and **Do**, then click **Dohvati trend**. A trend has its own EWS history ID; the live value/widget ID is not interchangeable with it. Dates use the browser's local time zone and are sent to EWS in UTC. The graph uses elapsed time on its horizontal axis and displays numeric values; the table retains all records and EWS state codes.

Click **Dohvati alarme** to retrieve the controller's alarm event list. Each row shows the message with its source, the priority and the last change; **Detalji** opens the occurrence time, raw EWS state, type and identifiers under the row (they remain searchable). On narrow screens priority and time move under the message. Opening `/trends.html#alarmi` loads the list straight away. This view reads alarms only; it does not acknowledge them.

For administrators on the main page, the sidebar's **Alarmi** entry shows a red lamp with the number of entries in the controller's alarm list (`N`, `N+` when EWS reports more pages). Each open admin main page reads the list when it loads, every 5 minutes and when the tab becomes visible again; the lamp is hidden when the list is empty or cannot be read.

Both views expose **Učitaj još** when EWS returns `MoreDataAvailable`. Each click fetches one additional controller page with `MoreDataRef` and the original query. DataTables pagination/search/sort operate on the rows already fetched. The status explicitly distinguishes partial data from a completed query. A new query clears the previous result; a failed continuation retains the successfully fetched rows and allows retrying. A repeated continuation token stops loading and asks for a new query. History and alarm queries run on demand, independently of live widget polling.

The backend calls the existing middleware `/api/history/query`, `/api/alarms/query`, and `/api/containers` endpoints with the configured middleware credentials; credentials remain on the server. Demo mode supplies clearly labelled synthetic history and one demo alarm without contacting EWS.

History and alarm paging tokens and identifiers retain their exact strings, including leading zeros and surrounding whitespace. XML paging/refresh flags accept `true`, `false`, `1` and `0`; a missing or invalid paging flag, or a missing/non-string continuation token when more data is advertised, is reported as an error rather than completed history. Numeric record values, states and priorities are converted explicitly while identifiers remain strings. Deploy the updated middleware and dashboard together for this behavior.

### Live verification, 22 September 2026

Read-only checks against the configured EWS controller succeeded through the dashboard and authenticated middleware:

- Container `00/ES/Test4EWS/Trend Logs` exposed two history items: **Multistate Value Interval Trend Log** and **Multistate Value Change of Value Trend Log** (IDs start with `03/ES/Test4EWS/Trend Logs/`).
- Each trend returned **1,441 records over two controller pages** for `2026-09-21T00:00:00Z` through `2026-09-22T00:00:00Z`, with a completed continuation sequence.
- The alarm event query returned **4 alarms**, with no further page.
- Browser verification confirmed history discovery, the real history chart/table, **Učitaj još**, and the real alarm table. These counts describe that check; they are not fixed expected production values.

When running the middleware directly on Windows, use the project CA just as the Docker image does: set `NODE_EXTRA_CA_CERTS` to the absolute path of `middleware/root_certificate_iotelectric.crt` before starting Node. TLS verification remains enabled.

## Alarm push notifications

The Android app can show a system notification when the controller raises an alarm. The dashboard watches the controller's alarm changes and sends them through Firebase Cloud Messaging (FCM). Browsers do not receive pushes.

### Server setup

1. Create a Firebase project (the free Spark plan is enough) and add an Android app with package name `hr.iotelectric.dashboard`.
2. Download its `google-services.json`. Store it base64-encoded in the GitHub secret `GOOGLE_SERVICES_JSON_BASE64` for CI builds, or put it in `mobile/android/app/` for local builds (git-ignored). See [mobile/README.md](../mobile/README.md).
3. In the Firebase project settings create a service-account key. Mount it into the dashboard container as a read-only secret file and set `DASHBOARD_FCM_CREDENTIALS_FILE` to its path (the commented lines in `docker-compose*.yml` show this). Never commit either file.

| Variable | Meaning |
| --- | --- |
| `DASHBOARD_FCM_CREDENTIALS_FILE` | Path of the service-account JSON. If it is empty, push stays off silently. If the file is missing, unreadable or invalid, push stays off with one warning in the log. The rest of the dashboard is unaffected either way. |
| `DASHBOARD_PUSH_ALARM_INTERVAL_MS` | How often alarm changes are read (default `15000`). |

Push needs the SQLite database; it is not available in demo or file-backed mode.

This release raises the database schema to version 5. An older dashboard image refuses a version 5 database and there is no downgrade path, so download a database backup (**Preuzmi backup baze**) before upgrading.

### Before enabling push on a site

Do not turn push on for a site's users until both checks are done and recorded. Run the phone checks against a test dashboard that has the FCM key, not against a site in use.

1. One passive read of middleware `POST /api/alarms/updates` against the real controller (read only; do not trigger alarms on equipment). Confirm the response keys the watcher reads, that `LastUpdate` is present, and that the state codes mean what the watcher assumes (`1` raised, `3` back to normal).
2. The manual phone checks listed under "Alarm notifications (FCM)" in [mobile/README.md](../mobile/README.md).

### What users get

- Notifications for a new active alarm and, if the user opts in, for an alarm returning to normal. The EWS state codes used for these (`1` raised, `3` back to normal) still have to be confirmed on a real controller.
- In the **Obavijesti** dialog, visible only in the Android app, each user turns notifications on or off and chooses the systems (EWS alarm types), "priority up to N" (a lower number is more urgent) and return-to-normal messages.
- The admin page lists phones under **Telefoni s obavijestima** and can remove them. Logging out removes that phone. **Odjavi sve sesije** by an admin removes all the user's phones but keeps the filter; it stays available after a restart while the user still has phones. Deleting a user removes both; renaming a user moves them. At start the dashboard drops the phones and filters of accounts that no longer exist, such as the previous admin after `DASHBOARD_ADMIN_USER` changed.
- Under **Postavke obavijesti** the admin page also shows each phone user's notification settings, can change them and send a test notification. The admin and the user edit the same settings; the last save counts.
- **Ukloni** (in the dialog or on the admin page) does not stop a phone that is still signed in: it registers itself again on the next app open, at the latest within 24 hours. To stop notifications on a phone for good, sign out on the phone, use **Odjavi sve sesije**, or turn notifications off.
- Each user keeps at most 10 phones; registering an eleventh removes the one seen least recently.
- **Pošalji probnu obavijest** reports how many of the user's registered phones it reached ("Poslano na X od Y telefona").

### Behaviour

- The watcher reads changes with middleware `POST /api/alarms/updates`, only while at least one user has notifications enabled and a registered phone. It runs through the shared controller scheduling and keeps running while polling is paused. During a catalog scan it waits and keeps its state.
- The first read after start (or after a pause because nobody subscribes) only remembers the current alarms and sends nothing. Alarms raised while the dashboard was stopped are therefore not notified after a restart.
- When a read fails or the controller reports `NeedsRefresh`, the watcher keeps the alarms it knows and reads the full alarm list on the next tick. It sends the differences: new active alarms and, for users who opted in, returns to normal. It logs one warning until that full read succeeds.
- An alarm first seen already back in normal (raised and cleared between two reads) is sent as a new alarm.
- A summary message counts new alarms and returns to normal separately, for example "3 nova alarma, 2 u normalu".
- A phone is removed when FCM reports its token as unregistered or invalid. Any other rejected message is only dropped and the phone stays registered.
- The same alarm is not sent again within 10 minutes. Each user gets at most one message per minute: 2 or 3 events are listed in one message, more than 3 become one summary message. Messages still queued when the dashboard stops are lost.

### Privacy and Firebase project

The alarm text (message, source name) passes through Google's FCM servers. One Firebase project is shared by all IoT Electric installations, which are run by us. If customer-run installations are added later, use a central relay or per-customer app builds instead.

Database backups (the admin download and the scheduled copies in `DASHBOARD_BACKUP_DIR`) contain the phones' FCM tokens and session hashes. Because one service-account key is shared by all installations, a leaked backup together with any site's key could send notifications to those phones. Store and share backups accordingly.

### API

`GET /api/push/settings`, `POST /api/push/settings`, `POST /api/push/devices` (the app registers its token and the server address it uses, which comes back as `origin` in each push), `POST /api/push/devices/remove`, `POST /api/push/test` and, for admins, `GET /api/admin/push/devices`. POST bodies must be JSON. The FCM token is never returned; phones are identified by a hash of it.

## Connect real PLC points with Docker Compose

To seed a new database from sample widget definitions, create a local file and set `WIDGETS_FILE` before the first start:

```powershell
Copy-Item dashboard/config/widgets.example.json dashboard/config/widgets.json
```

For a previously mapped building, the [building catalog](../tools/building-catalog/README.md#populate-the-dashboard-with-native-points) can populate every native point with `npm run catalog -- widgets --apply` from the repository root. It backs up the current list, keeps settings for native points already present and saves `catalog-metadata.json` beside the widget file. The command writes JSON files only, so they take effect only when seeding a new database. For an already-initialized database, upload the generated `widgets.json` through **Prijenos postavki** (and the metadata as described below); a restart alone does not load it. Saved descriptors cover the whole catalog without another EWS discovery pass; live value polling still uses the middleware.

`catalog-metadata.json` is detected automatically beside `WIDGETS_FILE` when seeding the database. Set `DEVICE_METADATA_FILE` (Compose: `DASHBOARD_DEVICE_METADATA_FILE`) for a different source. To update an existing database from a new metadata export, export a dashboard backup, replace its `metadata` field with the contents of the catalog export and import the resulting bundle. Without saved catalog metadata, the existing bounded live metadata lookup remains available. Commands still require fresh controller validation.

Large buildings can set `READ_BATCH_SIZE` (1–500, default 500) and `READ_BATCH_DELAY_MS` (0–60000, default 0). Compose forwards `DASHBOARD_READ_BATCH_SIZE` and `DASHBOARD_READ_BATCH_DELAY_MS`. Reads remain sequential and retain the 60 KB request-body bound; the delay is idle time between completed batches. A batch failure stops that refresh without automatically retrying it. Choose `POLL_INTERVAL_MS` and `MIDDLEWARE_TIMEOUT_MS` for the building's measured response times. Overlapping refresh ticks share the in-flight cycle, and stopping the poller prevents further batches from being scheduled.

Edit the seed `widgets.json` as normal formatted JSON before the first start; later edits have no effect once the database exists. Each `id` must match a DDC value identifier accepted by `POST /api/values/read`:

```json
[
  {
    "id": "01/ES/Building/Temperature",
    "label": "Temperatura ureda",
    "description": "Ured · prizemlje",
    "unit": "°C",
    "precision": 1,
    "writable": true
  }
]
```

Then keep only the connection settings in the repository-root `.env`:

```env
DASHBOARD_DEMO_MODE=false
DASHBOARD_MIDDLEWARE_PASSWORD=the_plaintext_middleware_password
DASHBOARD_WIDGETS_FILE=/app/config/widgets.json
```

Local Compose supplies `http://middleware:3000`, the shared `MIDDLEWARE_USER`, and a writable volume for SQLite. The dashboard needs the plaintext password because it is an API client. Keep it in the ignored root `.env` or a Docker secret.

Widgets without `"writable": true` are read-only. Only widgets with that setting appear in the **Postavi vrijednost** dropdown when visible. The first version accepts finite numeric values and sends them from the dashboard backend to the existing middleware `POST /api/values/write` endpoint, so middleware credentials are never exposed to browser JavaScript. The page asks for confirmation and does not update a card optimistically; the normal poll displays the value reported by the controller.

The round refresh button opens object discovery. An empty search starts at the EWS root, a container ID lists its immediate child containers and values, and a pasted full value ID is resolved through its parent container. Containers can be opened in the result list. **Dodaj** saves a selected value to the database and adds it to the running dashboard immediately. Discovered values are deliberately added as read-only widgets. Enable writing in the widget settings when needed.

**Automatski dodaj sve vrijednosti** recursively scans the whole EWS from the root and saves all discovered value items in one batch. Existing IDs are skipped and keep their labels, visibility, precision and write permissions. Progress is synchronized through SSE; the scan continues on the server if the dialog or browser closes. At completion the dialog displays a collapsible folder/value tree with controller IDs and dashboard membership. Repeat scans add only new values. If an individual branch fails or returns an incomplete response, discovery continues through the other branches, keeps any readable items from partial responses, and adds the values it found. The progress and completion summary count branches with warnings, and their tree entries display a warning and the error details. A root that cannot be read, a persistence failure or a size-limit error still stops the scan. The manual search's 500-result display limit does not apply; automatic discovery stops with an explicit error if it exceeds 10,000 containers or 50,000 values. Only one automatic scan runs at a time. Scan progress and the resulting tree stay available until the dashboard server restarts; saved widgets survive restart.

To scan a specific folder, choose **Automatski dodaj iz ove mape** next to a container in the search results. This recursively adds values from that container and its descendants, using the same persistence, duplicate handling and progress reporting as the root scan. The progress and completion summary show the starting container ID. The original root-scan button remains available. `POST /api/discovery/auto` accepts an optional `containerId`; omitting it or passing an empty string starts at the EWS root. An unreadable starting container stops the scan without adding widgets.

The hamburger button next to discovery controls which configured widgets are shown. Turning a widget off saves its visibility setting, and it can be turned on again at any time. Hidden writable widgets are removed from the write dropdown. Visibility changes are synchronized to other open dashboard pages through SSE.

Widgets appear in collapsible groups based on their owning device's EWS path. For recognized EBO paths, `Values`, `Points` (including Modbus register subfolders), `External Bindings`, `Logs`, `Alarms`, and `Graphics` are organizational branches within one owner. For example, `.../B301/Values/BlndPos` and `.../B301/Points/BlndBtnUp` appear together, as do AC309's input/holding registers and direct device properties. The `01`/`11` prefix is excluded from the group identity only; exact point IDs are retained for controller reads. Group headings show the short device name plus server/controller/zone context, while membership, rename and deletion use the complete owner path. Equal names on different controllers stay separate, including external-binding copies. A `Zones/Z312/Values` aggregate appears as **Zona Z312**, rather than a physical device.

The optional `group` setting overrides automatic grouping and remains unchanged. Unknown path formats keep parent-folder grouping; IDs without a parent folder appear under **PLC vrijednosti**. Grouping does not hide or remove points, combine aliases, classify controls, or enable writing. Hidden widgets do not appear in a group, and a group with no visible widgets is hidden. Group headers show the visible/total count when some widgets are hidden.

### Automatic discovery flow

Discovery runs on the backend independently of the browser connection. It collects readable values before saving new point definitions; existing IDs and their settings are preserved.

```mermaid
flowchart TD
    Start["Start at root or selected container"]
    Browse["Read next queued container"]
    Result{"Container readable?"}
    Collect["Collect values and queue unseen children"]
    Failure{"Starting container failed?"}
    Warning["Record branch warning"]
    Stop["Stop scan without adding points"]
    More{"More containers?"}
    Save["Save new IDs to SQLite"]
    Runtime["Add points to running poller"]
    Browser["Broadcast configuration and scan result"]

    Start --> Browse
    Browse --> Result
    Result -->|Yes, possibly with warnings| Collect
    Result -->|No| Failure
    Failure -->|Yes| Stop
    Failure -->|No| Warning
    Collect --> More
    Warning --> More
    More -->|Yes| Browse
    More -->|No| Save
    Save -->|Save succeeds| Runtime
    Runtime --> Browser
```

Progress is streamed over SSE throughout the scan. Exceeding scan limits stops discovery before saving; a save failure prevents the collected points from being added to the running poller. New points are read-only until writing is explicitly enabled.

### Live refresh

```mermaid
sequenceDiagram
    participant Browser
    participant App as Backend app.js
    participant Poller as PointPoller
    participant Middleware

    Browser->>App: GET /api/config
    App-->>Browser: Point definitions and card preferences
    Browser->>App: Open /events
    App-->>Browser: Cached snapshot

    loop Shared polling cycle
        Poller->>Middleware: POST /api/values/read in sequential batches
        Middleware-->>Poller: Values, states, and point errors
        Poller->>Poller: Compare with previous snapshot
        opt Points changed
            Poller-->>App: update with changed points
            App-->>Browser: SSE update
        end
        Poller-->>App: sync with successful read timestamp
        App-->>Browser: SSE sync
    end
```

The sequence shows a successful cycle. A failed batch retains the preceding snapshot and sends an error status instead of a successful sync.

The dashboard service starts one shared PointPoller immediately and schedules later polls with `POLL_INTERVAL_MS`. Overlapping ticks reuse the in-flight poll. It reads every configured point in sequential requests to middleware `POST /api/values/read`, bounded by `READ_BATCH_SIZE` and 60 KB request bodies, with `READ_BATCH_DELAY_MS` between batches. Middleware calls SOAP `GetValues` once for each batch. A successful complete cycle compares value, state and error against the previous snapshot. A point retains its `updatedAt` when those fields are unchanged, while the overall `syncedAt` advances after every successful cycle. A failed batch retains the preceding successful snapshot and publishes a connection error.

The browser receives a full cached snapshot when connecting to `/events`, then changed-point `update` messages and successful-cycle `sync` messages over SSE. Changed values are emitted before successful read/status timestamps, so command readback cannot confirm an old value against a newer cycle timestamp. The 25-second stream heartbeat does not read the controller. Multiple browser tabs share the service poller.

SSE backpressure pauses subsequent writes until the response emits `drain`;
`response.write()` returning `false` does not close a healthy connection. Updates,
sync messages and heartbeats retain their order. Pending data is bounded to
8 MiB per client; a stalled client that exceeds this queue is disconnected and
can reconnect for a fresh snapshot without affecting other clients.

The refresh settings (**Postavke osvježavanja** under **Sustav** in the admin area) can pause automatic polling and adjust its interval and batching. Command readback defaults to the device's room, or just the device when it has no room; it does not schedule a full-building refresh. See [settings and targeted refresh](SETTINGS.md) for persistence, scheduling and partial-read behavior, and [floors and rooms](ORGANIZATION.md) for the saved organization model.

Device cards keep an in-memory point-to-owner index and the resolved models. Ordinary reads merge only value/state/error/updatedAt and rebuild only affected owners, including linked legacy aliases and auxiliary property owners. Unaffected models retain object identity. Only already mounted, unfiltered cards for those owners update their DOM; unloaded cards retain the latest model until scrolling or search mounts them. Values alone do not rebuild room/search filters. Connection transitions refresh mounted controls and warnings without regrouping points. A successful unchanged sync only advances the read clock and checks outstanding command confirmations.

The browser collects the latest changed point IDs until its next animation frame, then calls `updateValues` once. Structure is rebuilt through `update` after a full snapshot/reconnect, added/removed/hidden points, metadata changes or saved room/card preferences. This initializes ownership and dependency indexes again while retaining control drafts where their source remains valid. This optimization reduces browser work, not EWS read volume or frequency.

### Experimental device cards

```mermaid
flowchart TD
    Points["Configured points and live readings"]
    Grouping["widgetGrouping.js: full owner paths"]
    Model["deviceModel.js: roles and device types"]
    Metadata["Descriptions, units, permissions, enums"]
    Preferences["Saved card preferences and room rules"]
    Cards["deviceCards.js: readings and controls"]
    Details["Diagnostics and unrecognized functions"]

    Points --> Grouping
    Grouping --> Model
    Metadata --> Model
    Preferences --> Model
    Model --> Cards
    Model --> Details
```

Full owner paths keep identically named devices on different controllers separate. Function roles distinguish commands from feedback and diagnostics; controller write permission alone does not establish a user control. Display preferences are saved separately from point definitions and do not grant command permissions.

**Uređaji** is the main dashboard view, combining functions into cards for lights, lighting groups, climate units, blinds, sensors and zone summaries. It uses locally served JavaScript and styles, with no additional framework or build step. The former technical value view is preserved as a separate page at `/technical.html`, with a link back to the dashboard. Only that page creates individual point widgets and the manual write form. The main dashboard keeps point configuration and readings in memory without building their technical DOM. The visibility list is created only while its dialog is open and released on close. Polling and saved configuration are unchanged.

Device cards load in batches of 24 as the bottom of the list approaches the viewport. **Prikaži još uređaja** provides keyboard access and a fallback for browsers without IntersectionObserver. Search matches the entire building, including cards not yet loaded. Changing the search restarts the displayed slice; live updates retain the loaded count. **Odaberi sve rezultate** selects every device matching the current search, including those below the loaded slice, and selection survives scrolling and filtering. Only requested cards are created; cards excluded by filters are detached and retain their local draft/command state. Live/status events in the same animation frame share one device-card refresh.

Each device card has a settings gear when its settings can be saved. **Postavke kartice** edits the card's own name, room, primary reading and up to 12 secondary readings. Pick an existing room, create a new room, choose **Bez prostorije**, or keep automatic assignment. Both primary and secondary readings are restricted to the same device by their complete owner path, including its configured aliases. The picker and save API enforce this restriction. Legacy primary references to other owners fall back to the device's automatic reading and unit; foreign secondary references are excluded from rendering and selection. They can be repaired on the next save without rewriting the old file on load. Selecting a reading never grants write permission or changes a command's source. Missing/hidden saved readings from the same owner remain explicitly unavailable. **Vrati automatski odabir** resets the form; **Spremi karticu** persists the reset.

For a light group (`GrpPct`), administrators also see **Svjetla u grupi** in card settings. The checked lights are shown inside the group card under a closed **Svjetla u grupi (N)** disclosure instead of on the main list. This is display organization only: it does not change the DALI group or what the group command controls, and each light keeps its own room, controls and permissions. Inside the group a light is a compact row (name, reading, switch and slider) built from the same card element, with warnings and command status always visible; the chevron beside the name opens its room, extra readings, refresh, settings and function details. A light can be listed by several groups and appears as a full row in every shown group that lists it; the rows share command status, while each row keeps its own open state. When none of its groups is shown (left out by a search or not visible to the user) it appears once on the main list with a `U grupi: A` or `U grupama: A, B` note, and text search lists matching lights directly. Card settings show `također u grupi …` beside a light that is already in another group. Sensors still belong to at most one zone (`SENSOR_ALREADY_IN_ZONE`). Only administrators can change the list; the settings API rejects `lightMembers` from users who may edit cards. Omitting the field keeps the saved list, and `null` or `[]` clears it.

Cards are always ordered by floor (saved floor order, unknown floor after), then room (by name, numbers in natural order), then kind of device: zone overview, light group, light, blind, climate, sensor, other. Devices without a room come last. When the shown result spans several rooms, each room's first card is preceded by a room heading, and by a floor heading when it spans several floors (devices without a room then get their own floor-level "Bez prostorije" heading); a single room shows no headings. When no device has a room and refreshing is available, a single "Bez prostorije" heading carries the ↻ for all of them. The sidebar lists only floors that have a heading; a light or sensor nested in a group or zone card counts on the floor of the card that shows it. Live readings never move cards.

Each room heading is a button that collapses or expands that room's cards (keyboard: Tab to the heading, then Enter or Space). A collapsed room keeps its heading with its name and device count, and the summary line shows how many cards are in collapsed rooms. Collapsed cards do not count toward **Prikaži još uređaja**. The collapsed state is a per-browser view preference: it is saved in the browser's `localStorage` under `iotElectric.dashboard.collapsedRooms` by stable room key (`room:<id>`, or `unassigned` for **Bez prostorije**), so it survives SSE updates and reloads. It belongs to the browser profile, not the dashboard account: accounts that sign in on the same browser share it, and other browsers and devices keep their own. Renaming a registered room keeps its state; a room known only by its name (no registry ID) gets a new key when renamed and starts expanded. When storage is unavailable, rooms start expanded. While a text search is active, collapsing is ignored and every match is shown; clearing it restores the saved state. Collapsing only changes what is displayed: polling, command readback and permissions are unaffected, and cards in collapsed rooms are updated when they are shown again. Jumping to a floor from the sidebar keeps its collapsed rooms collapsed. **Odaberi sve rezultate** also selects devices in collapsed rooms. Rooms are collapsible only where a room heading is shown, so a single selected room and the floor-level **Bez prostorije** group are always expanded.

**Kartice / Pločice** in **Moje postavke** switches between full cards and compact tiles at once, a per-browser preference saved in `localStorage` under `iotElectric.dashboard.cardView` (cards when nothing is stored, tiles in the mobile app). A tile shows the device icon, name and one line of state: on/off and brightness for lights, position for blinds, the temperature and setpoint for climate devices, and the main reading for sensors and zones. Lights the account may control get a round quick button that sends the same command as the card's switch, with the same permission, range and connection checks; a pending command shows as "šaljem…" and a rejected one as "Naredba nije potvrđena". Tapping a tile opens the full card as a bottom sheet with every control, readback status, refresh and details; The sheet slides up from the bottom and back down (instantly with reduced motion). Esc, the close button, the dimmed background, or pulling the handle or the header down closes it (a short pull springs back), and it closes by itself when a search, a collapsed room or an update hides the card. In the sheet, lights and blinds get a large vertical slider beside the readings (brightness fills from the bottom; a blind's closed share fills from the top, since 0 % is open) and preset buttons: 100, 50 and 25 % for lights, Otvori, Pola and Zatvori (0, 50 and 100 %) for blinds with a confirmed 0–100 % range. A chip in the sheet header shows the command state: Šaljem, Prihvaćeno, Potvrđeno or Nije potvrđeno. Presets and the slider send commands through the same path and checks as the card's own controls; the slider still sends when it is released. Blinds the account may control get up and down buttons on the tile: up sends position 0 % (open) and down 100 % (closed), only when the position command's 0–100 % range is confirmed. Rows inside light groups and zones keep their row layout. The view only changes presentation; polling, commands and permissions are the same in both.

A zone card lists its sensors the same way, under **Senzori u zoni (N)**. Until an administrator edits the list, a sensor is paired automatically only when the match is not in doubt: its path carries a zone code that exactly one zone card on the same server carries, and their rooms do not disagree. When sensors with that code sit under more than one controller, the code alone is not trusted and the room must also match. Other sensors stay on the main list. In the zone's card settings an administrator can add or remove sensors. The saved `sensorMembers` list, even an empty one, replaces automatic pairing for that zone, and `null` returns the zone to it. A sensor can be in one saved list, and a sensor listed in any zone is never paired automatically with another.

**Ukloni karticu uređaja** in card settings asks for confirmation and shows the number of affected points. It removes all points belonging to that exact owner, including hidden points, from the saved point list and poller. Equal device names under other controllers and manually grouped widgets from other owners remain intact. No EWS object or catalog record is deleted. Historical card preferences are retained, and a later explicit discovery or full catalog widget import can add the points again. The points are removed from storage before the running configuration changes; a storage failure keeps the existing saved points and active configuration.

**Prostorije** (in **Uredi raspored**) opens the room registry and can create an empty room independently of any device. Created rooms remain available after restart, even when no device is assigned to them. **Odaberi uređaje** (in **Uredi raspored**; it reads **Završi odabir** while on) enables card checkboxes and **Odaberi sve rezultate** selects the cards currently shown by the search. Selections survive refreshes and search changes; removed cards are dropped from the selection. **Premjesti u prostoriju** assigns all selected device keys in one save, using an existing or newly created room, **Bez prostorije**, or automatic server assignment. Other names, readings, units and control settings remain intact. A stale device key, invalid room or file failure does not partially move the selection. Changes are synchronized through SSE and only change dashboard organization.

**Prostorije** also supports selecting a room row, editing its name with **Spremi naziv**, and **Izbriši prostoriju** with an explicit confirmation. Rename updates every saved member, including temporarily absent devices, while retaining their other card preferences. Delete removes the room from the registry and moves manually assigned members to **Bez prostorije**; device cards, points, polling and EWS objects are retained. Delete also removes the room from every user's view and control grants and ends those users' active sessions, so a later room with the same ID does not inherit them. Existing names cannot be merged accidentally: a conflicting destination returns `409 ROOM_ALREADY_EXISTS`. An unknown or already removed room returns `404 ROOM_NOT_FOUND`.

Room management uses `POST /api/rooms/rename` with `{ "name": "Office", "newName": "Lab" }` and `POST /api/rooms/delete` with `{ "name": "Office" }`. Optional version-1 `roomRules: [{ "from": "Server room", "to": "Lab" }]` records dashboard overrides for automatic server labels; an empty `to` suppresses automatic assignment. Rules are flattened on later renames/deletions, persist through restart, and also apply to newly discovered devices. Explicit per-device room settings take precedence. Available automatic names come from metadata already served to the browser; room management does not request additional EWS data. Settings responses and SSE carry the rules with rooms and device preferences.

The version-1 card document also supports an optional `rooms` registry, preserving compatibility with older files (see [ORGANIZATION.md](ORGANIZATION.md) for the current room-ID format). Creating a room uses `POST /api/rooms` with `{ "name": "Office" }`; a bulk move uses `POST /api/devices/rooms` with `{ "keys": ["full owner key"], "room": "Office" }`. `room: null` restores automatic assignment; `room: ""` means unassigned. Up to 1000 distinct current devices can be moved together. `DELETE /api/devices` accepts `{ "key": "full owner key" }` for whole-card removal and shares the bulk-widget-operation lock.

SQLite stores card configuration separately from point definitions: points are rows in `dashboard_widgets`, while card preferences, rooms and floors form one JSON document named `devices` in `dashboard_documents`. The versioned card document contains one entry per discovered owner key and preserves manual choices across browser reloads, dashboard restarts and later rediscovery. Set `DEVICE_WIDGETS_FILE` (Compose: `DASHBOARD_DEVICE_WIDGETS_FILE`) if the legacy card file used for the first migration is outside the widget directory.

The schema is `{ "version": 1, "devices": [...] }`; entries contain `key`, `label`, `room`, `primaryPointId`, `primaryUnit`, and `secondaryPointIds`, plus optional `lightMembers`/`sensorMembers`. A `null` field uses the inferred/default value, `room: ""` explicitly removes room assignment, and `secondaryPointIds: []` hides all secondary readings. Keys and point IDs retain their full controller paths. Writes are serialized and validated before saving; failures retain the saved configuration and are shown to the user. See [the example document](config/device-widgets.example.json), which shows the legacy file format used for migration. Current values and controller capabilities continue to come from live polling and metadata, rather than being saved in this file.

The primary reading's display unit can be automatic, omitted, or a literal custom suffix (up to 40 trimmed characters). `primaryUnit: null` or an omitted field keeps automatic behavior; `primaryUnit: ""` explicitly displays no unit. This setting only labels the primary display: it does not convert numeric values, change source metadata, affect secondary units or control ranges, or alter controller writes. In automatic mode, blind height may use the dashboard's `%` fallback when EWS reports no unit, and group brightness may use `%` from its known 0–100 command range.

**Postavke funkcija uređaja** opens the point settings dialog with a **Funkcija uređaja** selector, listing commands first. Choose a function to edit its raw point settings or enable **Dozvoli upis vrijednosti**, then save. The technical view's individual widget gears remain available too.

In real mode these cards send **actual commands** through `POST /api/devices/write`. A point must have `writable:true` in the widget configuration, a recognized native command role and a supported value range. Before each write, the backend bypasses the display cache and reads the exact point's current EWS Writeable, value, state and enum options. Forced and other non-Good points, aliases, hidden points, ambiguous bindings and unsupported value ranges are rejected. The same guard applies to recognized device commands through the legacy `/api/write` form. Demo mode still provides four synthetic examples with local simulation only; **Vrati simulaciju** never sends a command.

Sliders send once when a change finishes. Cards show pending, accepted, readback and error states, without changing actual feedback optimistically or retrying writes automatically. Brightness uses 0–100. Temperature uses an explicit dashboard test policy of 5–35 °C (41–95 °F, 278.15–308.15 K); these are not limits supplied by EWS, and the controller can reject values within them. See [the detailed grouping, classification and command rules](../docs/device-cards.md).

Two seconds after the last successful controller write acknowledgement (consecutive commands are coalesced), the backend reads the configured points of the devices in the commanded device's room, including related feedback and hidden points, and broadcasts the results to connected dashboards. A device without a room, or the **Samo uređaj** setting, limits the read to that device. A running full read yields after its current request. Failed writes do not schedule an extra refresh, and a command never schedules a full-building read; normal interval polling continues independently (see [SETTINGS.md](SETTINGS.md)). The acknowledgement confirms acceptance of the command, rather than physical actuator completion.

`deviceModel.js` uses full owner paths, observed function names, descriptions, units, enumerations and controller capabilities. It distinguishes commands from feedback, measurements and diagnostics; `Writeable` alone is not a user-control classification. A `/Value` reference is merged only when its full native source ID is present. Other properties remain attached in details. Unknown meanings and graphic colours stay available for review rather than becoming controls. Blind and lamella positions (`BlndPos`, `BlndSlt`) both use the corrected user-confirmed 0–100% range with a 1% slider step. A 36% command sends 36, with no division by 100; the backend validates the same bounds. Feedback numbers are preserved; position readings display % when the server omits their unit, while the separate lamella angle keeps its original scale. Open/closed direction is not inferred.

The read-only `/api/devices/metadata` endpoint retrieves configured point descriptions with `GetItems`, their enums, and exact zone descriptions through the middleware. Credentials remain on the backend. Results are cached for 60 seconds, fetched in bounded groups, and partial failures return safe warnings. Room keys use the complete zone path; equal zone codes on different controllers are not merged. Kitchen comes from the Z312 description; AC309 and B301 remain without a room when no matching zone path is available. Metadata is loaded when the page opens and when widget configuration changes.

The saved 9 October installation snapshot produces 10 owner cards, 30 main functions, 17 native diagnostic functions, 63 auxiliary properties, 8 other points and 34 merged Value references. These cards are not a verified count of physical devices: the two S3201 paths and the zone aggregate remain distinct.

#### Device command flow

The backend repeats command checks using a fresh controller read, even when display metadata comes from a saved catalog. The browser keeps command acceptance separate from confirmation by a subsequent reading.

```mermaid
sequenceDiagram
    participant Browser as Browser card
    participant Commands as DeviceCommandService
    participant Metadata as DeviceMetadataClient
    participant Poller as PointPoller
    participant Middleware

    Browser->>Commands: POST /api/devices/write through backend app.js
    Commands->>Commands: Check visible, writable, native, unambiguous command
    Commands->>Metadata: readFreshPoint
    Metadata->>Middleware: Read current point and enum options
    Middleware-->>Metadata: Value, state, permissions, options
    Metadata-->>Commands: Fresh point information
    Commands->>Commands: Recheck configuration and validate requested value

    alt Validation passes
        Commands->>Poller: writeValue
        Poller->>Middleware: POST /api/values/write
        Middleware-->>Poller: Successful write result
        Poller-->>Commands: Acknowledgement
        Commands-->>Browser: Command accepted
        Note over Poller,Middleware: After two seconds, finish the current batch and read the device's room or device
        Poller->>Middleware: POST /api/values/read in batches
        Middleware-->>Poller: Reported values
        Poller-->>Browser: Updates and sync through backend SSE
        Browser->>Browser: Check matching command value in a fresh read
    else Validation fails
        Commands-->>Browser: Rejection with reason
    end
```

The successful path is shown after validation; middleware or controller write failures return an error and do not schedule an extra read. Readback confirms the reported command value. Physical completion must be assessed using the device's feedback points.

### Offline grouping preview

From the repository root, run `npm run widgets:group-preview -- path/to/input.json`. The input can be a widget configuration array or a saved EWS container-tree report (`records[].data.containers`). An optional second argument selects the output directory; otherwise the tool writes `output/widget-grouping/grouping-preview.html` and `grouping-preview.json`. The HTML is standalone and can be opened directly. This tool never contacts the controller or changes the input configuration. Points extracted from a tree are read-only in the preview. Explicit groups and visibility in a widget array are preserved.

The 8 October 2026 saved apartment tree groups 152 exposed value/property IDs into 10 groups instead of 73 immediate-parent groups: four light owners, one group owner, the two separate S3201 paths, B301, AC309, and one zone aggregate. These are owner groups, not a verified physical-device count. Importance filtering and alias deduplication remain separate work.

Click **Preimenuj** in a group header to rename the entire group in one operation, including hidden widgets. The hamburger dialog offers the same action through **Grupa za uređivanje**, so hidden-only groups can be renamed too. The change preserves all other widget settings and live readings, persists across restart, and updates other open dashboards while preserving whether the group is expanded or collapsed. An existing group name is rejected to prevent accidental merging; entering the current name leaves it unchanged.

Each visible card has a cog button for editing its `label`, `description`, `unit`, optional `precision` (0–6), `group`, `writable`, and `visible` settings. Leave **Grupa** empty to use automatic EWS device grouping (or parent-folder fallback for unknown paths). Saving updates the database and refreshes open dashboard pages immediately. The controller `id` is read-only. Use discovery to add a different ID.

The same settings dialog has **Obriši widget**, followed by a confirmation. Deletion removes the widget from dashboard configuration and immediately updates other open dashboard pages. The controller point remains available through discovery. An empty widget list survives restart, and `/ready` returns `503` until configured points are successfully polled.

The hamburger dialog also provides **Obriši sve widgete** and a group selector with **Obriši grupu**, so groups containing only hidden widgets can still be removed. Each visible group has its own **Obriši grupu** button. Confirmation shows the number of widgets to remove, including hidden widgets. Removing a group deletes all of its widgets and its dashboard heading while preserving other groups. Bulk deletion saves the configuration before updating the running dashboard and other open pages; a save failure keeps the widgets. Automatic discovery and bulk deletion cannot run simultaneously. Removed values can be added again through discovery.

The unit controls the card symbol and colour. Supported units include `°C`, `%`, `W`/`kW`, `V`, and `A`. Unknown units use a generic indicator.

`Zadnja uspješna provjera` advances after every successful poll. The `Promjena` time on an individual card advances only when the dashboard observes a different value, state, or point error; it therefore remains unchanged when a poll succeeds but the value stays the same. Card change times survive a browser refresh, but reset when the dashboard container is restarted because they are kept in memory.

`WIDGETS_JSON` takes precedence over `WIDGETS_FILE` when seeding a new database. Use **Prijenos postavki** to replace points in an existing database.

## Portainer storage configuration

To use an existing directory on the Docker server and migrate its `widgets.json`, set these stack variables:

```env
DASHBOARD_CONFIG_SOURCE=/opt/iot-electric/dashboard-config
DASHBOARD_WIDGETS_FILE=/app/config/widgets.json
DASHBOARD_DEMO_MODE=false
```

The dashboard container user (UID `1000`) must be able to write to the directory for SQLite. The legacy JSON files only need to be readable. A mounted password secret can still be read with `MIDDLEWARE_PASSWORD_FILE=/run/secrets/middleware_password`.

`/health` is a container liveness check. `/ready` returns `503` until a middleware poll succeeds and can be used when controller connectivity must be part of readiness.

## Building scans from the admin page

Open **Admin → Skeniranje zgrade** in real mode. The dashboard uses its configured
middleware credentials; none are entered in or sent to the browser. Local runs
require Python 3.10+ (`python` on Windows, `python3` elsewhere). Docker includes
Python. Override the executable with `DASHBOARD_SCAN_PYTHON`; for HTTPS middleware
with a private CA, set `DASHBOARD_SCAN_CA_FILE` to its readable PEM path. Certificate
verification remains enabled. These variables belong to the dashboard process;
mount a CA and add the environment variable explicitly in a custom Compose stack.

Leave the starting branch empty to scan the entire structure exposed by EWS, or
enter an exact EWS container ID. The default **Uređaji i točke** profile skips
technical branches as documented in the [mapper README](../tools/ews-topology/README.md).
**Sve dostupne grane** traverses those branches too. Neither profile proves that
EWS exposes every physical object. The UI reports errors, unconfirmed completeness
and excluded branches separately, without estimating a percentage from an unknown total.

Confirm the temporary pause, then choose **Pokreni novi sken**. The dashboard waits
for existing reads, pauses its poller and blocks controller commands, manual reads,
discovery and configuration changes until the scan/export finishes. Cached views
and SSE remain available. Each run uses one worker, a minimum three-second request
spacing, no automatic retries and a stop after three consecutive transient failures.
This coordination covers this dashboard instance, not other dashboards or CLI mappers.

The default budget is 500 page requests per run (including failures). Choose 2000
or unlimited if appropriate. **Pauziraj aktivni sken** drains the current request
and saves progress. Closing the browser does not stop the job. Resume a paused or
interrupted snapshot after confirming another pause; its original branch, profile
and middleware URL must stay the same. **Ponovi i neuspjele grane** retries `error`
pages only. For `partial`/`unknown` branches, start a new scan of the exact branch.
The previous polling pause state returns when scanning/indexing ends. Restarted
jobs never resume controller access automatically.

Snapshots live in `building-scans/<job-id>/` beside `DASHBOARD_DB_FILE` (beside the
legacy widgets file, or under `dashboard/config`, in file-backed operation). Every
page is checkpointed. After a run with collected pages, a separate catalog worker
indexes a catalog database. Admins can search devices and download CSV, topology
JSON, checkpoint SQLite or catalog SQLite. Active files cannot be downloaded.
The selector shows up to 30 recent snapshots, always including the active snapshot;
older files remain on disk. No automatic retention/deletion runs. Include this
directory separately in installation backups: portable dashboard backups do not
contain scan snapshots. Snapshots contain building data, so keep the volume private.

Scanning keeps the results in a separate catalog. A device is marked
**Na dashboardu** when at least one of its points is already configured, even
if that point is hidden. To add devices to the dashboard,
select them in the results and choose **Dodaj odabrane u dashboard** next to the
download links. **Označi prikazane** and **Poništi odabir prikazanih** apply to the
current page. Selections on other pages or from other searches stay selected in
the same snapshot. The dashboard adds the selected devices' native `01/` points directly
from the saved snapshot, including any missing points on an existing device.
It keeps the settings of existing points and enables dashboard write access by
default for newly imported points. Actual device commands still require controller
permission and the user's room write access.
The result reports how many points were added and how many already existed.
Downloads are optional. **Organizacija zgrade** uses the configured points and
their existing metadata, including saved room assignments.

Admin API (authenticated admin session and JSON for POST):

| Endpoint | Purpose |
| --- | --- |
| `GET /api/admin/catalog/status` | Availability, current job and snapshot history |
| `POST /api/admin/catalog/start` | `{confirmPause:true, root:"", profile:"catalog", maxRequests:500}`; use `resumeId` and optional `retryFailed` for resume |
| `POST /api/admin/catalog/pause` | `{id:"<job-id>"}`; waits for current page asynchronously |
| `GET /api/admin/catalog/:id/devices?search=...&offset=0` | Offline search, 50 devices per page, with `onDashboard` on each result |
| `GET /api/admin/catalog/:id/files/:filename` | Download an available snapshot artifact |
| `POST /api/admin/catalog/:id/import` | Add native points for 1–1000 exact catalog `deviceKeys` from a saved snapshot of the current source. Returns `{ added, skipped }`. |

## Docker

From the repository root:

```sh
docker compose up --build
```

The middleware is available on port `3000` and this dashboard on port `3001`.

The dashboard image now builds from the repository root so it can include the
shared catalog importer and Python mapper: `docker build -f dashboard/Dockerfile .`.
The Dockerfile-specific ignore file includes only application code and package
manifests; local configuration, credentials and scan databases stay out of the image.
The persistent volume remains `/app/config`.

The test stack serves HTTP on port `3001`. Use an HTTPS reverse proxy for production deployments.
