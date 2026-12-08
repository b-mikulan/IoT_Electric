# Push obavijesti alarma u Android aplikaciji (FCM): dizajn

Datum: 2026-12-04. Status: nacrt za odobrenje.

## Namjera

Šef želi push obavijest kad na kontroleru nastane alarm, uz „filter koji
želiš: znam da postoje prioriteti i sustavi”. Korisnik koji nema otvoren
dashboard treba saznati za alarm na telefonu. Pritom sam bira koje alarme želi,
po sustavu i prioritetu.

Isporuka ide preko Firebase Cloud Messaginga (FCM) u postojeću Capacitor
Android aplikaciju (`mobile/`). Web Push ne radi u Android WebViewu, a ljudi
dashboard koriste kroz aplikaciju. FCM se ne naplaćuje i treba samo besplatni
Spark plan. Firestore ni Cloud Functions se ne koriste.

## Ciljevi

- Server sam prati alarme na kontroleru, i kad nitko nema otvoren dashboard.
- Svaki korisnik postavlja svoj filtar: sustave (EWS tip alarma), prioritet
  „do N” i želi li obavijest kad se alarm vrati u normalu.
- Obavijest stiže na sve telefone na kojima je korisnik prijavljen u aplikaciji.
  Dodir otvara popis alarma u dashboardu.
- Ako ključ za FCM nije postavljen, push je isključen i ništa drugo se ne mijenja.

## Ne-ciljevi (ova verzija)

- Potvrda (acknowledge) alarma s telefona. To je pisanje na kontroler.
- iOS/APNs, Web Push, push za „Treba pažnju” (CO₂, greške očitanja).
- Filtar po sobi ili katu. Alarme danas vide svi korisnici za cijelu zgradu
  (`docs/known-issues.md` #1), pa i pretplata vrijedi za cijelu zgradu.
- Tihi sati, eskalacija, pretplate koje admin postavlja drugima.
- Centralni relay. Svaka instalacija šalje izravno na FCM.

## Anti-ciljevi (neuspjeh i ako tehnički radi)

- **Poplava obavijesti:** 25 starih alarma (neki aktivni od travnja) pri prvom
  pokretanju ili nakon restarta, ili stotine poruka kad padne cijela sabirnica.
- **Obavijesti nakon odjave** ili nakon brisanja korisnika.
- **Otvaranje nativnog bridgea dashboardu.** Spike je pokazao da je
  `androidBridge` izložen (procjena, nalaz 4a). Ovaj posao ga ne smije koristiti
  ni širiti.
- **Čitanja kontrolera mimo zajedničkog rasporeda.** Ne smiju zaobići
  `controllerWork` ni skeniranje kataloga.
- **Tajne u repou ili pregledniku:** ključ servisnog računa ni `google-services.json`.

## Što postoji (nalazi)

- **EWS alarmi** (pročitano s kontrolera 2026-12-04, samo čitanje). Polja
  `AlarmEvent` su `ID, SourceID, SourceName, Acknowledgeable,
  TimeStampOccurrence, TimeStampTransition, Priority, State, Type, Message`.
  - `Type` je „sustav”. `GetAlarmEventTypes` vraća 25 tipova, standardnih i
    vlastitih (npr. „System alarm”, „Lighting”, „Dizalica topline”,
    „Rekuperator”).
  - Prioriteti u upotrebi: 2, 4, 9, 100. Stanja u upotrebi: 1 (aktivan) i 3.
  - Odgovor nosi `LastUpdate` (npr. `…|1181868`) i `NeedsRefresh`.
- `middleware/ewsClient.js` već ima `getUpdatedAlarmEvents({ lastUpdate,
  priorityFrom, priorityTo, types })`, ali bez rute (`known-issues.md` ga navodi
  kao nekorišteni kod). Ruta `/api/alarm-event-types` postoji.
- Dashboard čita alarme preko `telemetry.query("alarms")` i rute
  `/api/alarms/query`, zamotano u `controllerWork`. Adminova lampica alarma
  čita popis svakih 5 min (`public/dashboard/app.js`, `ALARM_CHECK_MS`).
- **Sesije su samo u memoriji** (`dashboardAuth.js`) i nestaju pri restartu.
  Zapamćena sesija traje do `DASHBOARD_REMEMBER_DAYS`.
- Zahtjev bez zaglavlja `Sec-Fetch-Site` (nativni HTTP) prolazi CSRF provjeru.
  Korisnik bez admin uloge smije POST samo na rute iz `userPostEndpoints`.
- `saveUsers` u `dashboardDatabase.js` briše i ponovno upisuje sve korisnike.
  **Strani ključ s `ON DELETE CASCADE` prema `dashboard_users` bi zato obrisao
  sve registracije pri svakom spremanju korisnika.** Nove tablice ne smiju imati
  FK prema korisnicima. Čišćenje ide izričito pri brisanju i preimenovanju.
- Ljuska: `MainActivity` zna lokalni URL i flusha kolačiće. Spremljeni server
  je u Capacitor Preferences (`serverOrigin`). Dashboard nema `window.Capacitor`.

## Razmotreni pristupi (predaja tokena serveru)

| | Opis | Odluka |
| --- | --- | --- |
| **A. Nativni kod sam registrira** | Java uzme FCM token i kolačić sesije iz `CookieManager`a za spremljeni server i pošalje token na `/api/push/devices`. | **Odabrano.** Ne dira bridge, a korisnik se samo prijavi. |
| B. Nativni API za dashboard | Dashboard zove `IoTPush.register()`, a bridge je dopušten samo spremljenom originu. | Odbijeno. Prvo treba riješiti izloženost bridgea, a to je veći i rizičniji posao. |
| C. Kod za uparivanje | Ljuska pokaže kod, korisnik ga upiše u dashboard. | Odbijeno. Nespretno za korisnika. |

Odluke korisnika: FCM (ne Web Push), pristup A, filtar po broju prioriteta.

**Jedan Firebase projekt za sve instalacije** (odluka 2026-12-04). Aplikacija
služi samo instalacijama kojima upravlja IoT Electric. Svaki server zato drži
isti ključ servisnog računa kao tajnu. Taj ključ može slati na sve telefone
svih instalacija, a to je prihvatljivo jer su svi serveri naši. Ako aplikacija
počne služiti instalacijama kod kupaca koje ne smiju imati ključ, dodaje se
centralni relay koji jedini drži ključ, ili se rade zasebni buildovi po kupcu.
To ide u dokumentaciju za postavljanje.

## Dizajn

### 1. Middleware: ruta za promjene alarma

`POST /api/alarms/updates` s tijelom `{ lastUpdate, moreDataRef?, metadata? }`
poziva postojeći `getUpdatedAlarmEvents`. Validacija i oblik su kao kod
`/api/alarms/query`. Ruta se dokumentira u `swaggerDocument.js`, a
`known-issues.md` se ažurira jer funkcija više nije mrtvi kod.

### 2. Dashboard: nadzor alarma (`lib/telemetry/alarmWatcher.js`)

- Radi samo kad je FCM konfiguriran **i** postoji barem jedan registriran uređaj
  s uključenim filtrom. Inače ne opterećuje kontroler.
- **Početno stanje:** `telemetry.query("alarms")` dohvaća sve stranice
  (`moreDataRef`), pamti `ID → State` i `LastUpdate`, i **ne šalje ništa**.
- **Ciklus** (zadano 15 s, `DASHBOARD_PUSH_ALARM_INTERVAL_MS`): `updates` s
  `LastUpdate`, uz čitanje svih stranica. Za svaki događaj se uspoređuje novo
  stanje s poznatim:
  - prijelaz u stanje 1 (aktivan), novi ili ponovni → događaj „nastao”
  - prijelaz u stanje 3 (vraćen u normalu) → događaj „normaliziran”
  - ostali prijelazi (npr. potvrđen) se samo zapamte
- `NeedsRefresh = true`, greška ili nevažeći `LastUpdate` → novo početno stanje
  bez slanja. Stanje se drži u memoriji. Nakon restarta dashboarda opet se kreće
  od početnog stanja, pa se alarmi nastali dok je server bio ugašen ne javljaju.
  *Moja odluka:* jednostavno je i sprječava poplavu. Bilježi se u
  dokumentaciji.
- Svaki poziv ide kroz `controllerWork`. Za vrijeme skeniranja kataloga ciklus
  se preskače. **Pauza pollinga ne zaustavlja nadzor alarma** (*moja odluka:*
  pauza je za čitanje vrijednosti, a propušten alarm je gora posljedica).
- Kodove stanja treba potvrditi na stvarnim podacima prije završetka. Na
  kontroleru su viđeni samo 1 i 3. Ako je značenje drugačije, mijenja se samo
  tablica prijelaza.

### 3. Pretplate i uređaji (SQLite)

Migracija `user_version` 4 → 5 (i `dashboardSchema.sql`), bez FK prema
korisnicima:

- `dashboard_push_devices(token TEXT PRIMARY KEY, username TEXT NOT NULL,
  session_hash TEXT, label TEXT, notifications_allowed INTEGER,
  registered_at TEXT, last_seen_at TEXT)`
- `dashboard_push_filters(username TEXT PRIMARY KEY, enabled INTEGER,
  types TEXT /* JSON niz; prazan = svi */, max_priority INTEGER /* null = svi */,
  notify_normal INTEGER)`

Pravila:
- Filtar vrijedi po korisniku, za sve njegove telefone. Novi korisnik ima
  `enabled = 0` dok sam ne uključi obavijesti.
- Alarm odgovara filtru kad vrijedi `enabled`, `types` je prazan ili sadrži
  `Type`, te je `max_priority` null ili `Priority ≤ max_priority`.
  `notify_normal` dodaje događaje „normaliziran”.
- **Odjava** (`POST /logout`) briše uređaje čiji je `session_hash` hash te
  sesije. Restart servera briše sesije, ali ne i registracije, pa obavijesti
  stižu dalje dok se korisnik izričito ne odjavi.
- **Ostali načini završetka sesije** (*moja odluka*):
  - Adminova radnja „Odjavi” (`/api/admin/users/revoke`) briše **sve** telefone
    tog korisnika. Tako se zaustavlja izgubljen ili predan telefon.
  - Spremanje korisnika u adminu interno zove `revoke(previous)` (`app.js`).
    To **ne** briše telefone, jer bi inače svaka promjena soba tiho isključila
    obavijesti. Treba odvojiti `revoke` sesija od brisanja telefona.
  - Završetak postavljanja privremene lozinke ne briše telefone. Nova sesija
    samo osvježi `session_hash` pri sljedećoj registraciji.
  - Istek zapamćene sesije ne briše telefone i nema posla za čišćenje.
    Korisnik koji aplikaciju ne otvara i dalje treba dobivati alarme. Admin vidi
    „zadnje javljanje” po telefonu i može ga ukloniti.
- Brisanje korisnika briše njegove retke. Preimenovanje ih prebacuje na novo
  ime. Admin u postojećem popisu sesija i računa vidi broj telefona po korisniku
  i može ih ukloniti.
- FCM odgovor `UNREGISTERED`/`NOT_FOUND`, ili `INVALID_ARGUMENT` za token, briše
  taj token.

### 4. Dashboard API

| Ruta | Tko | Svrha |
| --- | --- | --- |
| `POST /api/push/devices` | prijavljeni korisnik (nativni klijent) | `{ token, label, notificationsAllowed }`. Upsert po tokenu, s korisnikom i hashom sesije. |
| `GET /api/push/settings` | prijavljeni | Dohvaća filtar, popis njegovih telefona, tipove alarma (keš `alarm-event-types`, osvježava se najviše jednom na sat) i je li push konfiguriran. |
| `POST /api/push/settings` | prijavljeni | Sprema filtar. Validira se tipovima s kontrolera, cijelim brojem 0–1000 i booleanima. |
| `POST /api/push/devices/remove` | prijavljeni (svoje), admin (sve) | Uklanja telefon. |
| `POST /api/push/test` | prijavljeni | Šalje probnu obavijest na korisnikove telefone. |

Rute se dodaju u `viewerEndpoints` i `userPostEndpoints`. Nativni poziv nema
`Sec-Fetch-Site` pa prolazi postojeću provjeru. `requireJson` ostaje.

### 5. Slanje (`lib/push/fcmSender.js`)

- Ključ servisnog računa je JSON datoteka na putu
  `DASHBOARD_FCM_CREDENTIALS_FILE`, montirana kao secret. Iz nje se čita
  `project_id`. Ključ nikad ne ide u bazu, odgovor API-ja ni log.
- **Bez nove ovisnosti:** JWT (RS256) se potpisuje s `node:crypto`, mijenja za
  OAuth token na `oauth2.googleapis.com/token` (keš do isteka) i šalje na
  `fcm.googleapis.com/v1/projects/{id}/messages:send`, jedan poziv po tokenu.
  *Moja odluka:* `firebase-admin` donosi velik stablo ovisnosti za ~60 redaka koda.
- Poruka:
  - `notification.title`: „Alarm: {Type} (P{Priority})”, ili
    „Normalizirano: {Type}”
  - `body`: `Message` i `SourceName`, skraćeno da cijela poruka ostane ispod 4 KB
  - `android.notification.channel_id = "alarms"`, `priority = HIGH`
  - `data.path = "/trends.html#alarmi"` (`trends.js` automatski otvara popis
    alarma samo za `#alarmi`)
- **Protiv poplave** (*moja odluka*), tri pravila:
  1. **Po alarmu:** isti `ID` ne šalje ponovno „nastao” ni „normaliziran”
     unutar 10 minuta. Alarm koji titra javlja se jednom.
  2. **Po korisniku:** najviše jedna poruka u minuti. Događaji koji pristignu u
     međuvremenu skupljaju se i šalju kao jedna poruka čim minuta istekne.
  3. **Zbirna poruka:** ako je za korisnika spremno više od 3 događaja, šalje se
     „N novih alarma” s najhitnijim (najmanji prioritet) u tekstu.
  Stanje ovih ograničenja drži se u memoriji.
- 429 ili 5xx: jedan ponovni pokušaj u sljedećem ciklusu, zatim se poruka
  odbacuje uz zapis u log. Greška slanja ne zaustavlja nadzor.
- Bilješka o privatnosti za dokumentaciju: tekst alarma prolazi kroz Googleove
  servere.

### 6. Android (`mobile/android`)

- Ovisnost je `com.google.firebase:firebase-messaging` (BoM). Plugin
  `google-services` primjenjuje se **samo ako postoji**
  `app/google-services.json`. Lokalni build bez te datoteke radi, samo bez pusha.
  Datoteka se ne commita. CI je dobiva iz GitHub secreta (base64) u workflowu
  za APK. Capacitor push plugin se ne koristi.
- `PushRegistrar` (Java):
  - **Okidač:** `onPageFinished` za stranicu na spremljenom originu koja nije
    `/login`, plus `onResume`, plus `FirebaseMessagingService.onNewToken`.
  - **Postupak:** uzme token (`FirebaseMessaging.getToken()`) i kolačić
    `iot_dashboard_session` iz `CookieManager.getCookie(origin)`. Zatim šalje
    `POST {origin}/api/push/devices` (JSON, zaglavlje `Cookie`) s oznakom
    uređaja (`Build.MODEL`) i stanjem dozvole.
  - **Ponavljanje:** šalje samo ako se par (token, kolačić) promijenio od zadnjeg
    uspjeha (`SharedPreferences`) ili je prošlo 24 h, da se osvježi
    `last_seen_at`. Na 401 ne radi ništa jer korisnik nije prijavljen.
  - Mreža ide u pozadinskoj niti, nikad na UI niti.
- **Dozvola `POST_NOTIFICATIONS`** (Android 13+): traži se pri prvom učitavanju
  dashboarda nakon prijave. Ako je odbijena, registracija se ipak šalje s
  `notificationsAllowed: false`, a dashboard to prikaže uz telefon.
- Kanal obavijesti „Alarmi” s visokom važnošću stvara se pri pokretanju.
- **Dodir na obavijest** otvara aplikaciju na `serverOrigin + data.path`, i to
  samo ako je `path` relativan (počinje s `/`, bez `//`). Dok je aplikacija u
  prvom planu, `onMessageReceived` prikaže istu obavijest.
- Promjena ili zaboravljanje servera u Postavkama briše spremljeni par. Na
  starom serveru telefon ostaje registriran dok ga korisnik ili admin ne
  ukloni, ili dok FCM ne vrati da token više ne vrijedi.
  *Moja odluka:* ljuska nema kolačić starog servera za odjavu.

### 7. Dashboard UI

- Stavka „Obavijesti” u izborniku korisnika (zaglavlje) **prikazuje se samo u
  mobilnoj aplikaciji**, tj. kad user agent sadrži `IoTElectricApp/` (isti test
  kao `shared/theme.js` i `dashboardAuth.js`). U pregledniku na računalu se ne
  vidi (odluka 2026-12-04). Kad push nije konfiguriran, piše „Push obavijesti
  nisu postavljene na serveru”.
- Razmotrena je i zasebna stranica u ljusci (`mobile/www`). Odbijena je jer je
  na drugom originu: trebao bi nativni plugin koji šalje zahtjeve s kolačićem
  sesije, a bridge je dostupan svakoj stranici (procjena, nalaz 4a). Uz to bi
  postojala dva UI stila, a svaka promjena tražila bi novi APK.
- Provjera user agenta služi samo za prikaz. API rute ne provjeravaju user
  agent: filtar je postavka korisnika, a ne tajna.
- Adminov pregled telefona po korisniku (broj, zadnje javljanje, „Ukloni”) je
  u web adminu, uz postojeći popis sesija.
- Dijalog u `public/partials/dialogs.html` (dijeli se između `index.html` i
  `technical.html`), prema `docs/ui-style-guide.md`:

```
Obavijesti o alarmima                         [ Uključeno ◉ ]
Sustavi        [✓] Svi   [ ] System alarm  [ ] Lighting  [ ] Dizalica topline …
Prioritet      javi alarme s prioritetom do [ 100 ]  (manji broj = hitnije)
               [ ] javi i kad se alarm vrati u normalu
Moji telefoni  SM-A546B · zadnje javljanje prije 2 h   [Ukloni]
               (nema telefona: „Prijavi se u Android aplikaciji IoT Electric”)
[Pošalji probnu obavijest]                            [Spremi]
```

### 8. Konfiguracija i dokumentacija

- `.env.example`: `DASHBOARD_FCM_CREDENTIALS_FILE`,
  `DASHBOARD_PUSH_ALARM_INTERVAL_MS`.
- `docker-compose*.yml`: primjer montiranja secreta (zakomentirano).
- Opisi postavljanja u `dashboard/README.md` i `mobile/README.md`: Firebase
  projekt, Android app `hr.iotelectric.dashboard`, `google-services.json`,
  servisni račun i GitHub secret.
- Ažuriraju se `known-issues.md` i swagger.
- Firebase projekt i servisni račun izrađuje korisnik. Za to treba Google račun.

## Provjera

- **Unit testovi** (`npm test`): ruta middlewarea; alarmWatcher (početno stanje
  bez slanja, prijelazi 1 i 3, `NeedsRefresh`, više stranica, preskok za vrijeme
  skeniranja); usklađivanje s filtrom; ograničenja protiv poplave (10 min po
  alarmu, 1/min po korisniku, zbirna poruka); spremište (odjava, adminova
  odjava briše telefone, spremanje korisnika ih ne briše, brisanje,
  preimenovanje, migracija 4→5 na kopiji baze); fcmSender s lažnim
  `fetch`om (oblik JWT-a, keš tokena, brisanje tokena na `UNREGISTERED`);
  ovlasti ruta za ulogu `user`.
- **Ručni test** na Galaxyju A54: registracija nakon prijave, probna
  obavijest, obavijest dok je aplikacija ugašena (prevučena iz nedavnih), dodir
  otvara alarme, odjava zaustavlja obavijesti.
- **Stvarni alarm:** samo pasivno, kad se pojavi sam. Ne izaziva se alarm na
  opremi radi testa.

## Ostavljeno graditelju

Imena modula i funkcija, točno mjesto stavke u izborniku, tekstovi poruka,
raspored testova i način keširanja OAuth tokena.
