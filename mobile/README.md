# IoT Electric mobile shell (spike)

Capacitor 8 Android app. It opens on a bundled home screen with modules:

- **Dashboard** checks `/health` on the saved server and opens that dashboard in
  the WebView, so the dashboard keeps serving its own UI, sessions and SSE. On
  first use it goes to the connect screen.
- **Bluetooth uređaji** and **NFC oznake** are placeholder pages
  (`module.html?id=…`) until their scope is decided.
- **Postavke** shows the saved server (change or forget it) and the app version.

The module list is in `www/shell.js`. Back (button or gesture) returns to the
home screen from every other page, the dashboard included. Inside the dashboard,
the ⋮ menu also has "Početna", which links to `https://localhost/`, Capacitor's
local origin on Android. iOS uses a different origin (`capacitor://localhost`).

Status: **spike**. See `docs/superpowers/specs/2026-11-26-mobilna-aplikacija-procjena.md`
for the assessment and the spike findings.

## Requirements

- Node.js 24+ and npm
- Android Studio 2025.2.1+ with Android SDK API 36 and an emulator (AVD).
  Android Studio's bundled JDK, or JDK 21, is enough for Gradle.
- iOS is not set up. It needs macOS with Xcode 26+ and an Apple Developer account.

## Commands (from `mobile/`)

| Command | Purpose |
| --- | --- |
| `npm ci` | Install Capacitor packages. |
| `npm test` | Unit tests for the shell code. |
| `npm run sync` | Copy `www/` and plugin config into `android/`. |
| `npm run android` | Build and run on a connected device or emulator. |
| `cd android && ./gradlew assembleDebug` | Build `app/build/outputs/apk/debug/app-debug.apk`. |

`android/local.properties` is ignored. Create it with `sdk.dir=C:/Users/<you>/AppData/Local/Android/Sdk`
(forward slashes) if Gradle cannot find the SDK.

## Trying it against a local dashboard

Start the dashboard in demo mode (`DASHBOARD_DEMO_MODE=true`). Then enter
`http://10.0.2.2:3001` under Postavke → Promijeni server. That is the emulator's address for the host
computer. Do not send commands to real equipment just to test the shell.

Inspect the WebView from desktop Chrome at `chrome://inspect`.

## Simpler dashboard inside the app

The dashboard recognises the app by the `IoTElectricApp/` user-agent suffix.
`dashboard/public/shared/theme.js` then sets `data-app="mobile"` on `<html>`
before the page renders, and stylesheets and `deviceCards.js` key off it. In the
app:

- tiles are the default view (a stored choice still wins);
- search and the type filter fold behind a search button, and closing it resets them;
- sign-out and the theme switch sit in a ⋮ menu, and the header shows the mark and
  last check on one line;
- the footer, the device count, the type label and "Detalji funkcija" are hidden.

The web dashboard is unchanged.

## Why the config and `MainActivity` look like this

These choices come from the spike findings in the spec:

- `server.allowNavigation: ["*"]` keeps a dashboard on any host inside the app.
  Without it, Android opens the dashboard in the external browser.
- `server.cleartext: true` is needed for HTTP installations on the LAN.
- `server.errorPath: "offline.html"` is shown for network failures only.
  `MainActivity` replaces the WebView client so that HTTP errors such as a
  401 for a wrong password stay visible.
- `MainActivity` handles back itself and loads the home screen instead of
  stepping through WebView history, which the dashboard's sign-in redirects fill.
- `MainActivity.onPause` flushes cookies. Otherwise a fresh login is lost when
  the app is closed within about 30 s.

Dashboard pages do not get the `window.Capacitor` wrapper. They can still reach
the raw `androidBridge` channel, so any page opened in the app can call native
plugins. This is a spike setting: production builds must restrict navigation
to the saved origin. See the security finding in the spec. Native behaviour
otherwise lives in `MainActivity` or on the bundled shell pages.
