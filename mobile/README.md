# IoT Electric mobile shell (spike)

Capacitor 8 Android app. It opens on a bundled home screen with modules:

- **Dashboard** checks `/health` on the saved server and opens that dashboard in
  the WebView, so the dashboard keeps serving its own UI, sessions and SSE. On
  first use it goes to the connect screen.
- **Bluetooth uređaji** and **NFC oznake** are marked "U pripremi" and open a
  placeholder page (`module.html?id=…`) until their scope is decided.
- **Postavke** shows the saved server (change it, forget it after a confirmation,
  give it a name for the home screen), the theme and the app version.

The module list and icons are in `www/shell.js`; `www/shell.css` mirrors the
dashboard's tokens and uses the bundled Barlow (`www/fonts`, SIL OFL). Back (button
or gesture) returns to the home screen from every other page, the dashboard
included. Inside the dashboard a back arrow at the start of the header (or in a bar
of its own on the sign-in page) links to `https://localhost/`, Capacitor's local
origin on Android. iOS uses a different origin (`capacitor://localhost`).

### Theme

The theme (Sustav, Svijetla, Tamna) is chosen in Postavke and stored natively by
`AppThemePlugin`. The bundled pages and the dashboard are different origins, and
native night mode does not change the WebView's `prefers-color-scheme`, so the
plugin hands the choice to every page as `window.__iotAppTheme` through a
document-start script (`androidx.webkit`). `www/appTheme.js` and the dashboard's
`theme.js` read it; "Sustav" follows the phone.

### Status bar and feedback

The app draws edge to edge: `SystemBars.style` is `DARK` (light icons on the
anthracite headers) and pages pad themselves with the safe-area insets. The
dashboard adds `viewport-fit=cover` from `theme.js` inside the app only. The
`VIBRATE` permission lets the dashboard and the shell give a short tick through
`navigator.vibrate()` when a command is given.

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
- a light tile fills with warm light up to its brightness and a blind tile fills
  from the top down to its position; nothing is drawn when the state is unknown;
- search and the type filter fold behind a search button and open below the view
  switch; closing the search resets them;
- the header has one top line (back arrow, mark, last check, "Demo", ⋮ menu with
  sign-out); the theme is the app's;
- numbers and headings use the bundled Barlow;
- a command gives a short vibration;
- the footer, the device count, the type label and "Detalji funkcija" are hidden.

The web dashboard is unchanged, except that a sensor whose headline reading is
light now shows a sun instead of the sensor mark there too.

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
