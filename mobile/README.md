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
included. Inside the dashboard the first row of the menu drawer, "Početni ekran"
(or a back arrow in a bar of its own on the sign-in page), links to
`https://localhost/`, Capacitor's local origin on Android. iOS uses a different origin (`capacitor://localhost`).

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

### Alarm notifications (FCM)

The app receives alarm push messages from the dashboard through Firebase Cloud
Messaging (`firebase-messaging`, no Capacitor push plugin and no JS bridge
surface). Push is active only when `android/app/google-services.json` exists;
without it the app builds and runs as before and `FirebaseApp.getApps()` is empty,
so nothing is registered. The file is ignored by git and must never be committed.

- `PushRegistrar` registers the phone with `POST {serverOrigin}/api/push/devices`
  (token, `Build.MODEL`, notification permission) using the WebView's
  `iot_dashboard_session` cookie. It runs on every finished page of the saved
  server except `/login` and `/setup-password`, on resume and on a new FCM token,
  on a background thread with a 10 s timeout. It posts again only when the server,
  token, session or permission changed, or after 24 h. Only a SHA-256 fingerprint
  of these is stored, never the cookie or the token.
- Android 13+ asks for the notification permission once, on the first signed-in
  dashboard page. A refusal is still registered as `notificationsAllowed: false`.
- Notifications use the channel "Alarmi" (`alarms`, high importance), created at
  start. In the foreground `AlarmMessagingService` shows the same title and body.
- A tap opens `serverOrigin + path` from the message data, only when `path` starts
  with `/` and not `//`. The phone registers with its `serverOrigin` and the server
  sends it back as `origin`; when it differs from the server the app now uses, a
  tap shows which server the alarm came from instead of opening this server's list.
- When the session has expired, a tap leads to sign-in first and the alarm list
  opens after it, also when Android ended the app in the background meanwhile.
- Changing or forgetting the server makes the next registration go to the new
  server; the old server keeps the phone until a user or admin removes it.

CI: add the repository secret `GOOGLE_SERVICES_JSON_BASE64` (the file as base64,
as for the keystore below). Without it the workflow builds an APK without push.
The file must be for the Android app `hr.iotelectric.dashboard`; a file for another
package name fails the build instead of only turning push off.

Manual checks (need an emulator or a phone with Google Play services; never
trigger alarms on real equipment for this). Checks 1–6 passed on 2026-12-07 on a
Samsung SM-A546B (Android 16, debug build) against a test dashboard with the
FCM key. On 2026-12-08, after the origin and sign-in changes, 3, 5, 7 and 8 passed
on the same phone, and 4 with the process killed in the background (`am kill`)
instead of swiped away; 1, 2 and 6 were not repeated. 8 also passed with the
process killed (`am kill`) on the sign-in page and the app reopened from recents.
Repeat them after changes to the native push code:

1. Build without `google-services.json`, open the dashboard: no crash, only
   informational logcat lines.
2. With `google-services.json` and the server's FCM key: sign in, the phone
   appears in the dashboard's "Obavijesti" dialog.
3. "Pošalji probnu obavijest" arrives, in the foreground and in the background.
4. Swipe the app away from recents: the test notification still arrives.
5. Tapping it opens `/trends.html#alarmi` on the saved server.
6. Sign out, then a test notification sent by another user does not reach this phone.
7. Switch the app to another server, then tap a notification from the first one:
   a message names the first server and this server's alarm list does not open.
8. Restart the test dashboard (sessions end), tap a notification and sign in:
   `/trends.html#alarmi` opens.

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
| `cd android && ./gradlew testDebugUnitTest` | JVM unit tests for the native code (`PushRegistrar`). |

`android/local.properties` is ignored. Create it with `sdk.dir=C:/Users/<you>/AppData/Local/Android/Sdk`
(forward slashes) if Gradle cannot find the SDK.

## Publishing the APK

The **Build Android APK** workflow runs only by hand: GitHub → Actions → Build
Android APK → Run workflow, then enter an existing release tag such as `v0.18.0`.
It tests the shell, builds a signed release APK and attaches it to that release as
`iot-electric-<tag>.apk`. Running it again for the same tag replaces the file.
Run the workflow from the default branch and enter the desired app tag in the
input field. The first successful publication creates the `android-latest`
release. Later publications refresh its [permanent APK download](https://github.com/b-mikulan/IoT_Electric/releases/download/android-latest/iot-electric.apk)
when the app version and build number are at least as recent as the published
APK. The versioned downloads remain available on their respective releases.
The dashboard itself is loaded from the server, so a new APK is only needed after
changes in `mobile/`.

`versionCode` is the workflow run number, so every published APK installs over the
previous one. `versionName` is the tag without `v`. Local builds stay `1` / `1.0`.

### One-time signing setup

Android installs an update only when it is signed with the same key as the
installed app. Create the key once and keep a copy outside GitHub (for example in
the company password manager): if it is lost, installed apps cannot be updated
and must be reinstalled.

1. Create the keystore with `keytool`, which comes with any JDK (for example
   `C:\Program Files\Eclipse Adoptium\jdk-21…\bin` or Android Studio's `jbr\bin`). It asks for a password and
   your details; use the same password for the key when asked:

   ```powershell
   keytool -genkeypair -v -keystore iot-electric-release.jks -alias iot-electric -keyalg RSA -keysize 2048 -validity 10000
   ```

2. Add two repository secrets (GitHub → Settings → Secrets and variables → Actions):
   - `ANDROID_KEYSTORE_BASE64`: the keystore as base64. This copies it to the clipboard:

     ```powershell
     [Convert]::ToBase64String([IO.File]::ReadAllBytes("iot-electric-release.jks")) | Set-Clipboard
     ```

   - `ANDROID_KEYSTORE_PASSWORD`: the password from step 1.
   - Optional `ANDROID_KEY_ALIAS`, only if you chose an alias other than `iot-electric`.

`*.jks` and `*.keystore` are ignored by git; never commit the keystore.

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
- search and the type filter fold behind a search button and open below the view
  switch; closing the search resets them;
- the header has one top line (back arrow, mark, last check, "Demo", ⋮ menu with
  sign-out); the theme is the app's;
- numbers and headings use the bundled Barlow;
- a command gives a short vibration;
- the footer, the device count, the type label and "Detalji funkcija" are hidden.

Two tile changes apply to the web dashboard too:

- a light tile fills with warm light up to its brightness and a blind tile fills
  from the top down to its position; nothing is drawn when the state is unknown;
- a sensor whose headline reading is light shows a sun instead of the sensor mark.

## Why the config and `MainActivity` look like this

These choices come from the spike findings in the spec:

- `server.allowNavigation` is empty. `MainActivity.shouldOverrideUrlLoading`
  keeps the bundled shell pages and the saved server (same scheme, host and
  port) in the app; every other address opens in the external browser.
- `server.cleartext: true` is needed for HTTP installations on the LAN.
- `server.errorPath: "offline.html"` is shown for network failures only.
  `MainActivity` replaces the WebView client so that HTTP errors such as a
  401 for a wrong password stay visible.
- `MainActivity` handles back itself and loads the home screen instead of
  stepping through WebView history, which the dashboard's sign-in redirects fill.
- `MainActivity.onPause` flushes cookies. Otherwise a fresh login is lost when
  the app is closed within about 30 s.

Dashboard pages do not get the `window.Capacitor` wrapper and do not need the
native bridge: push registration reads the session cookie natively. With an
empty `allowNavigation`, Capacitor offers the raw `androidBridge` channel only
to the shell pages (`https://localhost`). The spike's `["*"]` exposed it to
every page (see the security finding in the spec). After a Capacitor upgrade,
check on a phone that `typeof androidBridge` is `"undefined"` on the dashboard.
Native behaviour otherwise lives in `MainActivity` or on the bundled shell pages.
