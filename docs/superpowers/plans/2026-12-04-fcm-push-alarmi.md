# Push obavijesti alarma (FCM): plan implementacije

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Cilj:** dashboard server prati alarme na kontroleru i šalje FCM push na
Android telefone korisnika prema njihovom filtru (sustavi, prioritet „do N”,
povratak u normalu).

**Arhitektura:** middleware dobiva rutu za promjene alarma. Dashboard dobiva
`AlarmWatcher` (početno stanje i prijelazi), `PushDispatcher` (filtar,
ograničenja, tekst poruke), `FcmSender` (OAuth JWT i HTTP v1, bez novih
ovisnosti) i `PushStore` (SQLite). Android ljuska nativno registrira FCM token
s kolačićem sesije. Filtar se uređuje u dijalogu dashboarda koji se vidi samo
u aplikaciji.

**Tehnologije:** Node.js 24 (CommonJS, `node:test`, `node:crypto`,
`node:sqlite`), Express, Capacitor 8 Android (Java), Firebase Messaging (BoM).

**Spec:** `docs/superpowers/specs/2026-12-04-fcm-push-alarmi-design.md`.
Pročitaj ga prije svakog zadatka.

## Globalna ograničenja

- Bez novih npm ovisnosti u `dashboard/` i `middleware/`.
- Interval nadzora je `DASHBOARD_PUSH_ALARM_INTERVAL_MS`, zadano `15000`.
- Ključ je `DASHBOARD_FCM_CREDENTIALS_FILE`. Bez njega je push isključen i
  watcher ne radi.
- Ograničenja: isti alarm `ID` se ne šalje ponovno unutar `600000` ms, po
  korisniku najviše jedna poruka u `60000` ms, a više od `3` događaja daje
  zbirnu poruku.
- Prijelazi: novo stanje `1` znači „nastao”, `3` znači „normaliziran”, ostalo
  se samo pamti.
- Putanja kod dodira na obavijest: `/trends.html#alarmi`.
- Tekst: naslov `Alarm: {Type} (P{Priority})`, `Normalizirano: {Type}`, zbirno
  `{N} novih alarma`. Tijelo je `{Message}` i `{SourceName}`. Cijela poruka
  ostaje ispod 4 KB, pa tijelo reži na 1000 znakova.
- Prioritet u filtru je cijeli broj `0–1000` ili `null` (svi). Alarm prolazi
  ako vrijedi `Priority ≤ maxPriority`.
- Nove tablice nemaju FK prema `dashboard_users`, jer `saveUsers` briše i
  ponovno upisuje sve korisnike.
- FCM token se nikad ne vraća kroz API. Uređaj se identificira s
  `deviceId = sha256(token)`, prvih 16 hex znakova.
- Nema slanja naredbi ni izazivanja alarma na stvarnoj opremi radi testa.
- Svako čitanje kontrolera iz watchera ide kroz `controllerWork` iz `app.js`.
- `google-services.json` i ključ servisnog računa nikad se ne commitaju.
- Pravila UI-ja su u `docs/ui-style-guide.md`. Tekstovi za korisnika su na
  hrvatskom.

## Fokus pregleda

1. **Restart ili `NeedsRefresh` usred aktivnih alarma:** nijedna obavijest za
   alarme koji već postoje (Zadatak 4, test `rebaseline sends nothing`).
2. **Alarm koji titra 1 → 3 → 1 unutar 10 min:** jedan „nastao”, a s
   `notifyNormal` i jedan „normaliziran” (Zadatak 5, test `flapping alarm`).
3. **Odjava na jednom telefonu:** drugi telefon istog korisnika i dalje prima
   obavijesti (Zadatak 3, test `removeSession only removes that session`).
4. **FCM odgovori `UNREGISTERED` za jedan od dva tokena:** taj token se briše,
   drugi prima poruku (Zadatak 6, test `invalid token is removed`).
5. **Promjena filtra koju je poslao običan korisnik s tipom koji ne postoji ili
   prioritetom `1001`:** odgovor 400, ništa se ne sprema (Zadatak 7, test
   `settings validation`).

---

### Zadatak 1: Middleware ruta `POST /api/alarms/updates`

**Datoteke:**
- Izmjena: `middleware/routes/alarmRoutes.js`, `middleware/swaggerDocument.js`, `docs/known-issues.md`
- Test: `test/routes.test.js`

**Sučelja:**
- Koristi: `ews.getUpdatedAlarmEvents({ lastUpdate, moreDataRef, priorityFrom, priorityTo, types, metadata })` (postoji).
- Daje: `POST /api/alarms/updates`. Tijelo je `{ lastUpdate: string, moreDataRef?, types?, metadata? }`, a odgovor je sirovi EWS JSON kao kod `/api/alarms/query`.

- [ ] **Korak 1: Napiši test koji pada**

```js
test("alarm updates route passes lastUpdate and rejects a missing one", async () => {
  const calls = [];
  const app = createApp({ ews: createFakeEws({ async getUpdatedAlarmEvents(o) { calls.push(o); return { ok: true }; } }) /* + auth kao ostali testovi */ });
  // POST { lastUpdate: "x|1", moreDataRef: "m" } → 200, calls[0].lastUpdate === "x|1", calls[0].moreDataRef === "m"
  // POST {} → 400 { error: "lastUpdate is required." }
  // POST { lastUpdate: "x", types: "a" } → 400 (types must be an array)
});
```

- [ ] **Korak 2:** pokreni `npm run test:middleware`. Očekivano: novi test PADA (404).
- [ ] **Korak 3:** dodaj rutu u `alarmRoutes.js` uz istu validaciju kao `/alarms/query`, plus `lastUpdate` (neprazan string, ≤ 4096). Dodaj je u swagger. U `known-issues.md` ukloni `getUpdatedAlarmEvents` s popisa nekorištenog koda.
- [ ] **Korak 4:** pokreni `npm run test:middleware`. Očekivano: sve PROLAZI, uključujući provjeru swaggera ako postoji.
- [ ] **Korak 5: Commit** `feat(middleware): route for updated alarm events`

### Zadatak 2: Telemetrija: `LastUpdate`, promjene alarma i tipovi

**Datoteke:**
- Izmjena: `dashboard/lib/telemetry/telemetry.js`
- Test: `dashboard/test/telemetry.test.js`

**Sučelja:**
- Daje:
  - `normalizeResponse("alarms", payload)` sad vraća i `lastUpdate: string`.
  - `TelemetryClient#alarmUpdates({ lastUpdate, moreDataRef })` vraća `{ rows, moreDataAvailable, moreDataRef, needsRefresh, lastUpdate }`. Redovi imaju isti oblik kao u `query("alarms")`. Prefiks odgovora je `GetUpdatedAlarmEvents`.
  - `TelemetryClient#alarmTypes()` vraća `string[]` iz `GetAlarmEventTypesTypes.Type`. GET ide na `/api/alarm-event-types`. Provjeri podržava li `middlewareRequest` GET bez tijela, a ako ne podržava, dodaj to minimalno.
  - U demo modu `alarmUpdates` vraća `{ rows: [], moreDataAvailable: false, moreDataRef: null, needsRefresh: false, lastUpdate: "demo" }`, a `alarmTypes` vraća `["Demo"]`.

- [ ] **Korak 1:** napiši testove `alarm responses expose LastUpdate`, `alarm updates normalize GetUpdatedAlarmEvents` i `alarm types read the Type list`. Koristi lažni `fetch` kao postojeći testovi. Provjere:
  - `lastUpdate === "34e6…|1181868"`
  - jedan red s `{ id, priority: 100, state: 3, type: "Lighting" }`
  - `alarmTypes()` deepEqual `["System alarm","Lighting"]`
  - `ErrorResults` baca grešku kao kod upita
- [ ] **Korak 2:** `npm run test:dashboard -- --test-name-pattern=alarm`. Očekivano: PADA.
- [ ] **Korak 3:** implementiraj, s parametrom prefiksa u `normalizeResponse` umjesto kopiranja koda.
- [ ] **Korak 4:** ponovi naredbu. Očekivano: PROLAZI.
- [ ] **Korak 5: Commit** `feat(dashboard): read alarm updates and types through telemetry`

### Zadatak 3: `PushStore` i migracija baze na verziju 5

**Datoteke:**
- Izrada: `dashboard/lib/push/pushStore.js`
- Izmjena: `dashboard/lib/storage/dashboardDatabase.js`, `dashboard/lib/storage/dashboardSchema.sql`
- Test: `dashboard/test/pushStore.test.js`

**Sučelja:**
- Daje `class PushStore { constructor(database) }` (`DashboardDatabase`). Metode:
  - `registerDevice({ token, username, sessionHash, label, notificationsAllowed, now }) → { id }`: upsert po tokenu, a `registered_at` se postavlja samo kod umetanja
  - `listDevices(username?) → [{ id, username, label, notificationsAllowed, registeredAt, lastSeenAt }]`
  - `tokensFor(username) → string[]`
  - `removeDevice(id, username?) → boolean` (s `username` briše samo uređaj tog korisnika)
  - `removeToken(token)`
  - `removeSession(sessionHash) → number`
  - `removeUser(username)`
  - `renameUser(from, to)`
  - `getFilter(username) → { enabled, types, maxPriority, notifyNormal }`. Zadano je `{ enabled: false, types: [], maxPriority: null, notifyNormal: false }`.
  - `saveFilter(username, filter)`
  - `subscribers() → [{ username, filter }]`: samo `enabled` korisnici s barem jednim uređajem
- Daje i `deviceId(token)` i `sessionHash(sessionId)` (sha256 hex; `deviceId` uzima prvih 16 znakova).
- `DashboardDatabase` dobiva migraciju `version < 5` s tablicama iz spec §3. Prihvaća verzije `[1..5]`, a `dashboardSchema.sql` postavlja `user_version = 5`.

- [ ] **Korak 1:** napiši testove na privremenoj bazi (`fs.mkdtemp`):
  - `register upserts by token and keeps registered_at`
  - `removeSession only removes that session`: dva tokena istog korisnika iz dvije sesije, a nakon `removeSession(h1)` ostaje točno jedan
  - `renameUser moves devices and filter`
  - `removeUser removes devices and filter`
  - `subscribers lists only enabled users with devices`
  - `saving users keeps push rows`: `database.saveUsers([...])`, a zatim `listDevices().length` ostaje isti
  - `migrates a version 4 database`: napravi bazu sa shemom v4 bez push tablica, otvori je i provjeri da je `user_version === 5` i da `registerDevice` radi
- [ ] **Korak 2:** `npm run test:dashboard -- --test-name-pattern=push`. Očekivano: PADA.
- [ ] **Korak 3:** implementiraj. `types` se sprema kao JSON tekst, a booleani kao 0/1 uz `CHECK`.
- [ ] **Korak 4:** ponovi naredbu, a zatim pokreni cijeli `npm run test:dashboard`. Očekivano: PROLAZI.
- [ ] **Korak 5: Commit** `feat(dashboard): store push devices and alarm filters`

### Zadatak 4: `AlarmWatcher`

**Datoteke:**
- Izrada: `dashboard/lib/push/alarmWatcher.js`
- Test: `dashboard/test/alarmWatcher.test.js`

**Sučelja:**
- Koristi `telemetry.query("alarms", { moreDataRef })` i `telemetry.alarmUpdates(...)` iz Zadatka 2.
- Daje `class AlarmWatcher`:
  - konstruktor `{ telemetry, controllerWork = fn => fn(), intervalMs = 15000, isActive = () => true, onEvents, log = console }`
  - metode `start()`, `stop()`, `async tick()`
  - `onEvents(events)`, gdje je `events: [{ kind: "raised" | "normal", alarm }]`, a `alarm` je normalizirani red

Ponašanje (`tick`):
- Ako `!isActive()`, odbaci stanje (sljedeći aktivni tick radi novo početno stanje) i ništa ne čita.
- Bez stanja radi početno stanje: čita sve stranice `query`, pamti `Map(id → state)` i `lastUpdate`, i ne emitira ništa.
- Sa stanjem čita sve stranice `alarmUpdates`. Za svaki red je `prev = map.get(id)`:
  - `state === 1 && prev !== 1` daje `raised`
  - `state === 3 && prev !== 3 && prev !== undefined` daje `normal`
  - u oba slučaja se zapisuje novo stanje
- Zatim se pamti novi `lastUpdate`.
- `needsRefresh === true` ili bačena greška znače odbacivanje stanja i zapis u log, bez emitiranja. Greška ne smije srušiti petlju.
- Ticks se ne preklapaju: ako prethodni još radi, novi se preskače. `start` koristi `setTimeout` lanac s `unref()`.

- [ ] **Korak 1:** napiši testove s lažnom telemetrijom:
  - `baseline sends nothing`: 25 postojećih alarma, prvi tick, `onEvents` nije pozvan
  - `new active alarm is raised`: drugi tick vraća novi `id` sa `state: 1` i dobiva se `[{kind:"raised"}]`
  - `return to normal`: poznati `1` postaje `3` i dobiva se `normal`
  - `acknowledged state is only remembered`: `1 → 2` ne daje ništa, a zatim `2 → 1` daje `raised`
  - `rebaseline sends nothing`: `needsRefresh: true` pa sljedeći tick s postojećim alarmima ne daje ništa
  - `reads all pages`: `moreDataAvailable` na prvoj stranici dovodi do dva poziva i spojenih redova
  - `skips while inactive and rebaselines after`
  - `controller error keeps watching`: `controllerWork` baci grešku, a sljedeći tick ponovno radi početno stanje
- [ ] **Korak 2:** `npm run test:dashboard -- --test-name-pattern=watcher`. Očekivano: PADA.
- [ ] **Korak 3:** implementiraj.
- [ ] **Korak 4:** ponovi naredbu. Očekivano: PROLAZI.
- [ ] **Korak 5: Commit** `feat(dashboard): watch controller alarms for transitions`

### Zadatak 5: `PushDispatcher` (filtar, ograničenja, tekst)

**Datoteke:**
- Izrada: `dashboard/lib/push/pushDispatcher.js`
- Test: `dashboard/test/pushDispatcher.test.js`

**Sučelja:**
- Koristi `PushStore#subscribers()`, `#tokensFor()`, `#removeToken()` (Zadatak 3) i `sender.send(token, message)` (Zadatak 6).
- Daje:
  - `matchesFilter(filter, event) → boolean`
  - `formatMessage(events) → { title, body, path }`
  - `class PushDispatcher` s konstruktorom `{ store, sender, now = Date.now, log = console }` i metodama:
    - `handle(events)`: filtrira, primjenjuje ograničenje po alarmu i stavlja u red po korisniku
    - `async flush()`: šalje svakom korisniku kojem je prošlo ≥ 60000 ms od zadnje poruke
    - `async sendTest(username) → { sent: number }`: zaobilazi ograničenja; naslov je `Probna obavijest`, tijelo `Obavijesti s ovog servera stižu na ovaj telefon.`
  - konstante `ALARM_COOLDOWN_MS = 600000`, `USER_INTERVAL_MS = 60000`, `SUMMARY_THRESHOLD = 3`

Pravila:
- `normal` događaj ide samo uz `notifyNormal`.
- Ograničenje po alarmu: ključ je `${kind}:${id}`. Isti ključ unutar 600000 ms se odbacuje.
- Red s više od 3 događaja daje `formatMessage` zbirnu poruku: naslov `{N} novih alarma`, a tijelo je poruka najhitnijeg (najmanji `priority`).
- Rezultat `{ ok:false, invalidToken:true }` poziva `store.removeToken`.
- Rezultat `{ ok:false, retry:true }` vraća poruku u red **jednom** (oznaka `retried`). Drugi neuspjeh se zapisuje u log i odbacuje.

- [ ] **Korak 1:** napiši testove s lažnim `now`, store i sender:
  - `filter by type and priority`: `{types:["Lighting"], maxPriority:9}` propušta Lighting P4, a odbija Lighting P100 i System alarm P2. Prazan `types` i `maxPriority:null` propuštaju sve.
  - `normal only with notifyNormal`
  - `flapping alarm`: `raised`, `normal`, `raised` istog `id` unutar 10 min, uz `notifyNormal`, daje točno jedan `raised` i jedan `normal`
  - `one message per user per minute`: dva `flush` unutar 60 s, a drugi čeka; nakon `now + 60000` šalje se ostatak
  - `summary above three`: 4 događaja daju naslov `4 novih alarma` i tijelo s porukom alarma s P2
  - `message text`: `Alarm: Lighting (P4)`, `Normalizirano: Lighting`, `path === "/trends.html#alarmi"`, a tijelo s 5000 znakova se reže na 1000
  - `invalid token is removed`: dva tokena, prvi `invalidToken`, pa se zove `removeToken(prvi)` i drugi prima poruku
  - `retry once then drop`
- [ ] **Korak 2:** `npm run test:dashboard -- --test-name-pattern=dispatch`. Očekivano: PADA.
- [ ] **Korak 3:** implementiraj.
- [ ] **Korak 4:** ponovi naredbu. Očekivano: PROLAZI.
- [ ] **Korak 5: Commit** `feat(dashboard): filter, throttle and format alarm pushes`

### Zadatak 6: `FcmSender`

**Datoteke:**
- Izrada: `dashboard/lib/push/fcmSender.js`
- Test: `dashboard/test/fcmSender.test.js`

**Sučelja:**
- Daje `class FcmSender`:
  - konstruktor `{ credentials, fetchImpl = fetch, now = Date.now }`, gdje je `credentials` parsirani JSON servisnog računa (`project_id`, `client_email`, `private_key`)
  - `static fromFile(path)`: baca grešku s porukom bez sadržaja ključa ako datoteka ili polja nedostaju
  - `async send(token, { title, body, path }) → { ok: true } | { ok: false, invalidToken: boolean, retry: boolean }`

Postupak:
- JWT RS256 s `node:crypto` (`createSign("RSA-SHA256")`). Claims su `iss = client_email`, `scope = "https://www.googleapis.com/auth/firebase.messaging"`, `aud = "https://oauth2.googleapis.com/token"`, `iat` i `exp = iat + 3600`.
- `POST https://oauth2.googleapis.com/token` s `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`. Token se kešira do `expires_in − 60` s.
- Poruka ide na `POST https://fcm.googleapis.com/v1/projects/{project_id}/messages:send`, s ovim tijelom:
  `{ message: { token, notification: { title, body }, data: { path }, android: { priority: "HIGH", notification: { channel_id: "alarms" } } } }`
- Mapiranje odgovora:
  - 200 daje `ok`
  - 404, ili 400 s `errorCode` `UNREGISTERED` / `INVALID_ARGUMENT` u `error.details`, daje `invalidToken`
  - 401 jednom briše keširani OAuth token i ponavlja; ako opet ne uspije, daje `retry: false`
  - 429, 5xx i mrežna greška daju `retry: true`
- Ključ i OAuth token nikad ne idu u log ni u poruke grešaka.

- [ ] **Korak 1:** napiši testove s ključem iz `crypto.generateKeyPairSync("rsa", { modulusLength: 2048 })` i lažnim `fetchImpl`:
  - `signs a verifiable JWT`: dekodiraj `assertion` iz tijela token-poziva i provjeri potpis javnim ključem, `iss`, `scope`, `aud`
  - `caches the access token`: dva `send` daju jedan token-poziv
  - `message shape`: URL sadrži `projects/p1/messages:send`, a `channel_id === "alarms"`
  - `invalid token is reported` (404 i UNREGISTERED)
  - `retryable errors` (503, `fetch` baca)
  - `missing fields fail without leaking the key`: poruka greške ne sadrži `BEGIN PRIVATE KEY`
- [ ] **Korak 2:** `npm run test:dashboard -- --test-name-pattern=fcm`. Očekivano: PADA.
- [ ] **Korak 3:** implementiraj.
- [ ] **Korak 4:** ponovi naredbu. Očekivano: PROLAZI.
- [ ] **Korak 5: Commit** `feat(dashboard): send FCM messages without extra dependencies`

### Zadatak 7: Povezivanje: konfiguracija, API rute, odjava i admin

**Datoteke:**
- Izmjena:
  - `dashboard/lib/config.js` (ili gdje se čita env)
  - `dashboard/server.js`
  - `dashboard/app.js`
  - `dashboard/lib/auth/dashboardAuth.js`
  - `.env.example`
  - `docker-compose.yml`
  - `docker-compose.portainer.yml` (zakomentirani primjer secreta)
- Test: `dashboard/test/pushApi.test.js`

**Sučelja:**
- Koristi sve iz Zadataka 2–6.
- `createDashboardAuth(env, users, { onLogout } = {})`: `POST /logout` zove `onLogout(sessionId, username)` prije `endSession`. `revoke()` ostaje bez dodira s pushom.
- `createApp({ ..., push })`, gdje je `push = { store, dispatcher, configured: boolean } | undefined`.
- `startRuntime`:
  - stvara `PushStore` ako postoji `database` i nije demo mod
  - stvara `FcmSender.fromFile` ako je postavljen `DASHBOARD_FCM_CREDENTIALS_FILE`. Greška pri čitanju daje upozorenje u logu i `configured: false`.
  - stvara `AlarmWatcher` s `controllerWork` iz `app`. Izloži ga iz `createApp` kao `app.locals.controllerWork`, ili ga predaj drugim urednim putem.
  - `isActive = () => configured && store.subscribers().length > 0`
  - `onEvents = events => dispatcher.handle(events)`
  - poslije svakog ticka `dispatcher.flush()`
  - pokretanje i zaustavljanje uz `poller.start/stop` u `require.main` bloku
- Rute (spec §4):

| Ruta | Tijelo / odgovor |
| --- | --- |
| `POST /api/push/devices` | `{ token: string ≤ 4096, label: string ≤ 128, notificationsAllowed: boolean }` → `{ id }` |
| `GET /api/push/settings` | `{ configured, filter, devices: listDevices(user), types }`; `types` se kešira 1 h, a pri grešci je `[]` |
| `POST /api/push/settings` | `{ enabled, types, maxPriority, notifyNormal }` → `{ filter }` |
| `POST /api/push/devices/remove` | `{ id }` → `{ removed: true }`; običan korisnik smije samo svoje, inače 404 |
| `POST /api/push/test` | → `{ sent }`; bez `configured` daje 503 `{ code: "PUSH_NOT_CONFIGURED" }` |
| `GET /api/admin/push/devices` | `{ devices: listDevices() }` (samo admin) |

- Sve `/api/push/*` rute dodaj u `viewerEndpoints` / `userPostEndpoints`. Bez `push.store` (nema baze ili je demo mod) vraćaju 503 `PUSH_NOT_CONFIGURED`.
- Validacija postavki:
  - `enabled` i `notifyNormal` su boolean
  - `types` je niz od najviše 100 stringova duljine ≤ 128; ako je popis tipova poznat, svaki mora biti u njemu
  - `maxPriority` je `null` ili cijeli broj 0–1000
  - inače 400 bez spremanja
- Admin rute u `app.js`:
  - `/api/admin/users/revoke` dodatno zove `push.store.removeUser(username)`
  - `/api/admin/users/delete` zove `removeUser`
  - `/api/admin/users` kod promjene imena (`previous && previous !== user.username`) zove `renameUser(previous, user.username)`
  - spremanje korisnika **ne** briše uređaje
- `.env.example`: `DASHBOARD_FCM_CREDENTIALS_FILE=` i `DASHBOARD_PUSH_ALARM_INTERVAL_MS=15000`, s komentarom.

- [ ] **Korak 1:** napiši `pushApi.test.js` po uzoru na `dashboardAdminSessions.test.js` (`createRuntime` s `databaseFile` u privremenoj mapi, prijava admina i operatora). Testovi:
  - `device registration without Sec-Fetch-Site`: operator POST s kolačićem bez `Sec-Fetch-Site` daje 200, a `GET /api/push/settings` vraća jedan uređaj bez polja `token`
  - `settings validation`: `maxPriority: 1001` daje 400, `types: ["Nema"]` (kad su tipovi poznati) daje 400, valjano daje 200 i vraća se pri čitanju
  - `logout removes only that session's phone`
  - `admin revoke removes phones, admin save keeps them`
  - `rename moves phones`
  - `user cannot remove another user's phone` (404)
  - `push routes answer 503 when FCM is not configured` (samo `/api/push/test`; spremanje filtra radi)
- [ ] **Korak 2:** `npm run test:dashboard -- --test-name-pattern=push`. Očekivano: PADA.
- [ ] **Korak 3:** implementiraj.
- [ ] **Korak 4:** pokreni `npm run test:dashboard`. Očekivano: sve PROLAZI.
- [ ] **Korak 5: Commit** `feat(dashboard): push API, logout and admin hooks, runtime wiring`

### Zadatak 8: Dashboard UI: dijalog „Obavijesti” (samo u aplikaciji) i admin popis telefona

**Datoteke:**
- Izrada: `dashboard/public/shared/pushSettings.js` (ili prema konvenciji mape `shared/`)
- Izmjena:
  - `dashboard/public/partials/dialogs.html` (dijalog `#push-dialog`)
  - `dashboard/public/pages/index.html` i `technical.html` (stavka „Obavijesti” u `.app-menu-panel`, iznad Odjave)
  - `dashboard/lib/http/staticAssets.js` (ako se skripte registriraju ondje)
  - `dashboard/public/admin/adminSystem.js` (broj telefona po korisniku i „Ukloni”, preko `GET /api/admin/push/devices`)
  - CSS prema style guideu
- Test: `dashboard/test/pushSettingsUi.test.js`, po uzoru na `dashboardAdminUi.test.js` / `theme.test.js`

**Sučelja:**
- Koristi rute iz Zadatka 7.
- Stavka izbornika se prikazuje samo kad `/\bIoTElectricApp\//.test(navigator.userAgent)` (isti regex kao `shared/theme.js`). `.app-menu` je već vidljiv samo u aplikaciji, pa provjeri postoji li već ta zaštita i ne dupliciraj je.

Izgled je kao u skici iz spec §7:
- prekidač „Uključeno”
- „Svi sustavi” i kvačice tipova. „Svi” sprema `types: []`.
- polje „javi alarme s prioritetom do”, s napomenom „manji broj = hitnije”. Prazno polje sprema `null`.
- kvačica „javi i kad se alarm vrati u normalu”
- „Moji telefoni”: oznaka, zadnje javljanje, „Ukloni”; kod `notificationsAllowed:false` stoji napomena „Telefon nije dopustio obavijesti”
- „Pošalji probnu obavijest” i „Spremi”
- kad nije `configured`: „Push obavijesti nisu postavljene na serveru.”, a kontrole su onemogućene

- [ ] **Korak 1:** napiši testove:
  - `push menu item only in the app`: s UA aplikacije je stavka vidljiva, bez njega nije
  - `saving sends the filter shape`: kvačice i polje daju POST tijelo deepEqual `{ enabled:true, types:["Lighting"], maxPriority:9, notifyNormal:false }`
  - `unconfigured server disables the form`
- [ ] **Korak 2:** pokreni testove. Očekivano: PADA.
- [ ] **Korak 3:** implementiraj, s pristupačnošću iz style guidea (labele, `aria-describedby` za napomenu o prioritetu, fokus pri otvaranju dijaloga).
- [ ] **Korak 4:** pokreni `npm run test:dashboard`. Očekivano: PROLAZI. Zatim otvori dashboard u Browser pane s mobilnim viewportom i UA koji sadrži `IoTElectricApp/` te provjeri dijalog vizualno.
- [ ] **Korak 5: Commit** `feat(dashboard): in-app alarm notification settings`

### Zadatak 9: Android: Firebase Messaging, registracija, kanal i dodir

**Datoteke:**
- Izrada:
  - `mobile/android/app/src/main/java/hr/iotelectric/dashboard/PushRegistrar.java`
  - `mobile/android/app/src/main/java/hr/iotelectric/dashboard/AlarmMessagingService.java`
- Izmjena:
  - `mobile/android/app/build.gradle` (`implementation platform("com.google.firebase:firebase-bom:<aktualna>")` i `implementation "com.google.firebase:firebase-messaging"`; uvjetni `google-services` blok već postoji)
  - `mobile/android/app/src/main/AndroidManifest.xml` (`POST_NOTIFICATIONS`, servis s `com.google.firebase.MESSAGING_EVENT`)
  - `MainActivity.java`
  - `mobile/android/.gitignore` (odkomentiraj `google-services.json`)
  - `.github/workflows/android-apk.yml` (secret `GOOGLE_SERVICES_JSON_BASE64` dekodira se u `app/google-services.json` prije builda; ako ga nema, build ide bez pusha)
  - `mobile/README.md`

**Sučelja:**
- Koristi `POST {origin}/api/push/devices` (Zadatak 7). Kolačić je `iot_dashboard_session`. Origin je Capacitor Preferences `serverOrigin` (SharedPreferences `CapacitorStorage`, ključ `serverOrigin`; provjeri u `www/serverAddress.js`).
- Daje:
  - `PushRegistrar.maybeRegister(Context ctx, String pageUrl)`: poziva se iz `onPageFinished` i `onResume`
  - `PushRegistrar.onNewToken(Context ctx, String token)`
  - `AlarmMessagingService.CHANNEL_ID = "alarms"`
- Bez Firebasea (nema `google-services.json`) `FirebaseApp.getApps(ctx).isEmpty()` znači da se ništa ne radi i ništa ne puca.

Ponašanje (spec §6):
- **Registracija** ide samo ako je `pageUrl` na spremljenom originu i put nije `/login` ni `/setup-password`. Postupak:
  1. uzme token i `CookieManager.getCookie(origin)`
  2. registrira ako se par (sha256 tokena, vrijednost kolačića) razlikuje od spremljenog ili je prošlo 24 h
  3. POST JSON `{ token, label: Build.MODEL, notificationsAllowed }` na pozadinskoj niti (`Executors.newSingleThreadExecutor`), s timeoutom od 10 s
  4. kod 2xx spremi par, a kod 401 i ostalog ne radi ništa
- **Dozvola:** `POST_NOTIFICATIONS` se traži jednom (zastavica u SharedPreferences) pri prvom `maybeRegister` koji prolazi uvjete, na API ≥ 33.
- **Kanal** „Alarmi” (`IMPORTANCE_HIGH`) stvara se u `MainActivity.onCreate`.
- **`onMessageReceived`** (aplikacija u prvom planu) prikazuje obavijest s istim naslovom i tijelom. `PendingIntent` otvara `MainActivity` s extra `path`.
- **Dodir:** `MainActivity` u `onCreate` / `onNewIntent` čita `path` iz extra (za pozadinske obavijesti FCM stavlja `data` u extras). Ako `path` počinje s `/` i ne s `//`, učitava `origin + path`.
- **Promjena ili zaboravljanje servera:** `www/settings.js` već sprema `serverOrigin`. Spremljeni par se briše kad se origin promijeni: `maybeRegister` uspoređuje i origin.

- [ ] **Korak 1:** `cd mobile && npm test && npx cap sync android && cd android && ./gradlew assembleDebug`, **bez** `google-services.json`. Očekivano: build PROLAZI.
- [ ] **Korak 2:** implementiraj.
- [ ] **Korak 3:** ponovi build bez `google-services.json`, pokreni aplikaciju na emulatoru i otvori dashboard. Očekivano: nema pada aplikacije ni greške u logcatu osim informativne.
- [ ] **Korak 4: Ručni test s Firebaseom** (treba `google-services.json` i ključ od korisnika, na Galaxyju A54 ili emulatoru s Google Play servisima):
  - prijava, a zatim se telefon pojavljuje u dijalogu „Obavijesti”
  - „Pošalji probnu obavijest” stiže
  - aplikacija prevučena iz nedavnih, a probna obavijest i dalje stiže
  - dodir otvara `/trends.html#alarmi`
  - odjava, a zatim probna obavijest od drugog korisnika ne stiže na ovaj telefon
  Rezultate zapiši u `mobile/README.md`.
- [ ] **Korak 5: Commit** `feat(mobile): FCM registration, alarm channel and tap-through`

### Zadatak 10: Dokumentacija i završna provjera

**Datoteke:**
- Izmjena:
  - `dashboard/README.md`: odjeljak „Push obavijesti alarma” s postavljanjem Firebase projekta i servisnog računa (`DASHBOARD_FCM_CREDENTIALS_FILE`), ponašanjem (početno stanje, restart, pauza, ograničenja), napomenom o privatnosti (tekst alarma prolazi kroz Google) i odlukom o jednom projektu za sve instalacije
  - `dashboard/SETTINGS.md`: nadzor alarma radi i dok je polling pauziran
  - `README.md`: kratka poveznica

- [ ] **Korak 1:** napiši dokumentaciju.
- [ ] **Korak 2:** pokreni `npm test` iz korijena. Očekivano: sve PROLAZI.
- [ ] **Korak 3:** pokreni `docker compose config -q`. Očekivano: nema greške.
- [ ] **Korak 4:** ako lokalni stack radi s pravim kontrolerom i postavljenim ključem, pasivno potvrdi kodove stanja: u logu watchera (bez slanja naredbi) pričekaj prirodni prijelaz alarma ili usporedi `query` prije i poslije. Ako `3` ne znači „vraćen u normalu”, ispravi tablicu prijelaza u Zadatku 4 i spec.
- [ ] **Korak 5: Commit** `docs: alarm push notifications setup and behaviour`
