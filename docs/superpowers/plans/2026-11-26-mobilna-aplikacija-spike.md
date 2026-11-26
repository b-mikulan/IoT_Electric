# Mobilna aplikacija: spike tanke Capacitor ljuske (Android) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Napraviti Android Capacitor aplikaciju koja spaja korisnika na dashboard instalacije po njegovom izboru. Rezultat je odluka da/ne za opciju 1 iz procjene, potkrijepljena mjerenjima.

**Architecture:** Novi, samostalni projekt `mobile/` (Capacitor 8, vlastiti `package.json`). U aplikaciji je zapakiran samo ekran za unos adrese servera. On provjeri `/health` nativnim HTTP-om, spremi adresu i preusmjeri WebView na dashboard. Dashboard se mijenja minimalno: dodaje se safe-area CSS i `viewport-fit=cover`.

**Tech Stack:** Capacitor 8 (`@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, `@capacitor/app`, `@capacitor/preferences`), vanilla JS, `node --test`, Android Studio 2025.2.1+ i emulator.

**Spec:** `docs/superpowers/specs/2026-11-26-mobilna-aplikacija-procjena.md`

## Global Constraints

- Node.js 24+ i CommonJS, kao ostatak repozitorija. Capacitor 8 traži Node 22+.
- Android minSdk 24, compile i target 36 (zadano u Capacitor 8 predlošku). Ne snižavati.
- appId `hr.iotelectric.dashboard`, appName `IoT Electric`. To je privremeno, dok šef ne potvrdi (otvoreno pitanje 5).
- Tekstovi u sučelju su na hrvatskom, prema `docs/ui-style-guide.md`.
- U `mobile/` ne ide nikakav backend kod ni kredencijali. Middleware kredencijali ostaju samo na serveru.
- Za testiranje se koristi dashboard u demo modu (`DASHBOARD_DEMO_MODE=true`) ili testna instalacija. **Ne slati naredbe na stvarnu opremu** samo radi provjere.
- Ne commitati `mobile/android/app/build/`, `mobile/node_modules/`, `local.properties` ni keystore datoteke.
- Radno stablo `main` ima nepovezane izmjene. Spike se radi na grani `spike/mobile-capacitor` i te izmjene ostaju netaknute.

## Review Focus

1. **Adresa s putanjom, portom ili bez sheme** (`192.168.1.20:3001`, `https://bms.firma.hr/dashboard/`): korisnik očekuje da se spoji na origin. Pokriva Task 2.
2. **Server nedostupan pri pokretanju sa spremljenom adresom**: treba se pojaviti ekran s porukom i gumbom "Promijeni server", a ne bijeli ekran ili petlja. Pokrivaju Task 3 i Task 4.
3. **Povratak iz pozadine nakon nekoliko sati**: SSE se ponovno spaja. Ako je sesija istekla ili je server restartan, korisnik završi na `/login`, a ne na zamrznutim vrijednostima. Pokriva Task 4, ručni test 4d.
4. **Hardverska tipka "natrag" na Androidu**: najprije zatvara otvoreni dijalog ili sheet, zatim ide natrag u povijesti, a na korijenu minimizira aplikaciju. Pokriva Task 4.
5. **HTTP instalacija bez TLS-a**: treba biti jasno ponašanje (radi ili jasna poruka) i zapisano u nalazima. Pokrivaju Task 2 (upozorenje) i Task 4 (mjerenje).

---

### Task 1: Kostur Capacitor projekta

**Files:**
- Create: `mobile/package.json`, `mobile/capacitor.config.json`, `mobile/www/index.html`, `mobile/.gitignore`, `mobile/README.md`
- Generated: `mobile/android/` (`npx cap add android`)

**Interfaces:**
- Produces: `webDir` je `www`. Kasniji taskovi dodaju datoteke u `mobile/www/`. Skripte `npm test --prefix mobile` (`node --test test/`) i `npm run sync --prefix mobile` (`cap sync android`).

- [ ] **Step 1:** Napraviti grane i projekt. U `mobile/package.json` staviti `"private": true` i `engines.node >=24`, a ovisnosti dodati preko `npm install` (stvarne verzije). U `capacitor.config.json` staviti `appId`, `appName`, `webDir: "www"`, `plugins.CapacitorHttp.enabled: false` (koristi se eksplicitno, bez krpanja fetcha) i `android.appendUserAgent: "IoTElectricApp/0.1"`.
- [ ] **Step 2:** `npx cap add android`, pa `npx cap doctor`. Očekivano: nema grešaka za android.
- [ ] **Step 3:** `cd mobile/android && ./gradlew assembleDebug`. Očekivano: `BUILD SUCCESSFUL` i postoji `app/build/outputs/apk/debug/app-debug.apk`.
- [ ] **Step 3b (smoke):** U privremeni `www/index.html` staviti skriptu koja na ekran ispisuje `typeof Capacitor.Plugins.Preferences` i `typeof Capacitor.Plugins.CapacitorHttp`. Zatim `npx cap run android`. Očekivano: oba su `object` bez bundlera. Ako nisu, Task 3 koristi minimalni esbuild korak, što treba zapisati u README.
- [ ] **Step 4:** U `mobile/README.md` opisati preduvjete (Android Studio, JDK iz Android Studija, emulator), naredbe i napomenu da iOS traži macOS. U tablicu u `AGENTS.md` dodati redak `mobile/`.
- [ ] **Step 5: Commit** `feat(mobile): scaffold Capacitor Android shell`

### Task 2: Normalizacija adrese servera

**Files:**
- Create: `mobile/www/serverAddress.js`
- Test: `mobile/test/serverAddress.test.js`

**Interfaces:**
- Produces: `normalizeServerAddress(input: string) -> { ok: true, origin: string, insecure: boolean } | { ok: false, error: string }`. Izvoz ide po uzoru na `dashboard/public/devices/deviceModel.js:533`: `module.exports` u Nodeu, `globalThis.IoTServerAddress` u pregledniku.

- [ ] **Step 1: Napisati test koji pada**

```js
const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeServerAddress: n } = require("../www/serverAddress");

test("bez sheme dodaje https i vraća origin", () => {
  assert.deepEqual(n(" bms.firma.hr "), { ok: true, origin: "https://bms.firma.hr", insecure: false });
});
test("zadržava port i odbacuje putanju, upit i hash", () => {
  assert.deepEqual(n("https://bms.firma.hr:8443/dashboard/?x=1#a"), { ok: true, origin: "https://bms.firma.hr:8443", insecure: false });
});
test("http je dopušten ali označen", () => {
  assert.deepEqual(n("http://192.168.1.20:3001"), { ok: true, origin: "http://192.168.1.20:3001", insecure: true });
});
test("IP bez sheme dobiva https", () => {
  assert.equal(n("192.168.1.20:3001").origin, "https://192.168.1.20:3001");
});
test("odbija prazno, druge sheme i korisnika u adresi", () => {
  for (const bad of ["", "   ", "ftp://x.hr", "javascript:alert(1)", "https://admin:tajna@x.hr"]) {
    assert.equal(n(bad).ok, false, bad);
  }
});
```

- [ ] **Step 2:** `npm test --prefix mobile`. Očekivano: FAIL (`Cannot find module '../www/serverAddress'`).
- [ ] **Step 3:** Implementirati preko `new URL()`. Ako ulaz nema `://`, ispred se dodaje `https://`. Dopuštene su samo sheme `http:` i `https:`, a `username`/`password` moraju biti prazni. Vraća se `url.origin`. Poruke grešaka su na hrvatskom: `"Upiši adresu servera."`, `"Adresa mora počinjati s http:// ili https://."`, `"Adresa ne smije sadržavati korisničko ime ili lozinku."`, `"Adresa nije ispravna."`.
- [ ] **Step 4:** `npm test --prefix mobile`. Očekivano: PASS, 5 testova.
- [ ] **Step 5: Commit** `feat(mobile): normalize dashboard server address`

### Task 3: Ekran "Spoji se na server"

**Files:**
- Modify: `mobile/www/index.html`
- Create: `mobile/www/connect.js`, `mobile/www/connect.css`

**Interfaces:**
- Consumes: `globalThis.IoTServerAddress.normalizeServerAddress` (Task 2) te `Capacitor.Plugins.Preferences` i `Capacitor.Plugins.CapacitorHttp` (globalni bridge, bez bundlera).
- Produces: spremljeni ključ `serverOrigin` u Preferences. Ruta `index.html#change` prikazuje formu bez automatskog preusmjeravanja.

- [ ] **Step 1:** Forma: polje "Adresa servera", gumb "Spoji se", područje za poruku s `role="alert"`. Kad je `insecure: true`, ispod piše upozorenje "Veza nije šifrirana (HTTP). Koristi samo unutar lokalne mreže." Stil (boje, tipografija) preuzeti iz `dashboard/public/shared/styles.css` tokena, prema style guideu.
- [ ] **Step 2:** Spajanje: `CapacitorHttp.get({ url: origin + "/health", connectTimeout: 5000, readTimeout: 5000 })`. Kad je `status === 200`, sprema se `serverOrigin` i poziva `location.replace(origin + "/")`. Za bilo što drugo prikazuje se "Server nije dostupan na toj adresi." i dodaje stvarni status ili poruka greške.
- [ ] **Step 3:** Pri pokretanju bez `#change`: ako postoji `serverOrigin`, radi se ista provjera `/health` i preusmjeravanje. Ako provjera ne uspije, prikazuje se forma s porukom i popunjenom adresom (Review Focus 2).
- [ ] **Step 4:** `npm run sync --prefix mobile`, zatim pokrenuti na emulatoru. Lokalni dashboard je u demo modu, a adresa iz emulatora je `http://10.0.2.2:3001`. Očekivano: provjera `/health` prolazi. Je li navigacija uspjela, bilježi se u Tasku 4.
- [ ] **Step 5: Commit** `feat(mobile): add server connect screen`

### Task 4: Mjerenja izvedivosti i ponašanje unutar dashboarda

Ovo je jezgra spike-a. Svaki korak je eksperiment, a ishod (radi / ne radi / uz uvjet) upisuje se u odjeljak "Nalazi spike-a" u specu.

**Files:**
- Modify: `mobile/capacitor.config.json`, `mobile/android/app/src/main/AndroidManifest.xml` i `res/xml/network_security_config.xml` (po potrebi)
- Create: `mobile/www/offline.html` (ako `server.errorPath` postoji)
- Modify: `docs/superpowers/specs/2026-11-26-mobilna-aplikacija-procjena.md` (novi odjeljak "Nalazi spike-a")

- [ ] **4a Navigacija na adresu koju bira korisnik:** isprobati redom `allowNavigation: []`, točan host, `"*.iot-electric.hr"`, `"*"`. Za svaku varijantu zapisati:
  - otvara li se dashboard u WebViewu ili u vanjskom pregledniku
  - je li `window.Capacitor` dostupan na stranici dashboarda (`Capacitor.isNativePlatform()` u Chrome DevTools, `chrome://inspect`)
  - je li bridge dostupan i na `/login`, koji šalje CSP `default-src 'self'`
- [ ] **4b HTTP i HTTPS:** HTTP instalacija s `server.cleartext` i bez njega, odnosno uz `network_security_config` ograničen na privatne raspone. HTTPS preko testne instalacije iza reverse proxyja s `DASHBOARD_SECURE_COOKIES=true`.
- [ ] **4c Funkcije dashboarda:** provjeriti redom:
  - prijavu i postavljanje lozinke
  - stižu li SSE vrijednosti
  - demo naredbu (svjetlo ili roletu) i readback
  - trendove
  - odjavu
  - **SameSite pokus:** prijava, zatim zatvaranje i ponovno otvaranje aplikacije (ljuska `https://localhost` → `location.replace` na dashboard). Šalje li se `iot_dashboard_session` na prvom zahtjevu ili korisnik dobiva 303 na `/login`? Mjeriti na HTTP i HTTPS instalaciji. Ako se ne šalje, isprobati ulazni skok s istog origina (ljuska otvara `/`, a server sam preusmjerava). Promjenu u `Lax` ne raditi u spike-u, nego je zapisati kao sigurnosnu odluku za šefa.
- [ ] **4d Životni ciklus:** aplikacija ide u pozadinu na 10+ minuta, zatim se vraća. Restart dashboard kontejnera dok je aplikacija otvorena. Isključiti mrežu. Za svaki slučaj zapisati završno stanje (Review Focus 3). Ako `server.errorPath` postoji u Capacitor 8 configu, staviti `offline.html` s gumbom "Pokušaj ponovno" i poveznicom `index.html#change`.
- [ ] **4e Tipka natrag:** najprije zapisati zadano ponašanje Capacitora bez ikakvog koda. Ako ne zatvara otvoren dijalog ili bottom sheet, treba skripta. Nakon navigacije skripta ljuske više ne postoji, pa ona mora biti dio dashboarda: `dashboard/public/shared/nativeShell.js`. Treba je dodati u `assetsByFolder.shared` u `dashboard/lib/http/staticAssets.js:18` i kao `<script src="/nativeShell.js" defer>` u četiri `public/pages/*.html`. Skripta ne radi ništa ako `globalThis.Capacitor?.isNativePlatform?.()` nije `true`. Ide samo ako 4a pokaže da bridge postoji na stranici dashboarda. Ponašanje redom:
  - ako je otvoren dijalog ili sheet, zatvara ga
  - inače, ako je `canGoBack`, poziva `history.back()`
  - inače poziva `App.minimizeApp()`

  Ručno provjeriti otvoren dijalog, bottom sheet i korijen (Review Focus 4).
- [ ] **4f Zapisati nalaze i odluku da/ne** u spec, s tablicom: eksperiment → ishod → posljedica za produkciju.
- [ ] **Commit** `docs(mobile): record Capacitor shell spike findings`

### Task 5: Safe-area i `viewport-fit` u dashboardu

**Files:**
- Modify: `dashboard/public/pages/index.html:5`, `technical.html:5`, `transfer.html:5`, `trends.html:5`, viewport u `dashboard/lib/auth/dashboardAuth.js` `sendPage`, `dashboard/lib/http/adminPage.js` (ako ima vlastiti `<head>`)
- Modify: `dashboard/public/shared/styles.css` (page header, bottom sheet, fiksni elementi)
- Test: `dashboard/test/theme.test.js` (uz postojeći test "every page applies the theme before its stylesheets", red ~192)

**Interfaces:**
- Produces: viewport `width=device-width, initial-scale=1, viewport-fit=cover` na svim stranicama. Padding preko `env(safe-area-inset-top|bottom|left|right, 0px)` na zaglavlju i bottom sheetu.

- [ ] **Step 1:** U `theme.test.js` dodati test `"every page lets content reach the device safe areas"`. Test koristi isti `startDashboard(t)` i istu prijavu kao test u redu ~192. Za `/login`, `/`, `/technical.html`, `/trends.html`, `/transfer.html` i `/admin` provjerava `assert.match(html, /<meta name="viewport" content="[^"]*viewport-fit=cover/, page)`. Zatim `npm run test:dashboard`. Očekivano: FAIL na `/login`.
- [ ] **Step 2:** Promijeniti viewport i CSS. Bottom sheet koji se zatvara povlačenjem (`deviceCards.css`) dobiva `padding-bottom: calc(<postojeće> + env(safe-area-inset-bottom, 0px))`. **Napomena:** `deviceCards.css`, `styles.css` i `dashboardTheme.css` imaju necommitane izmjene na `main`. Granu napraviti tek nakon što ih vlasnik commita, ili izmjene spojiti ručno.
- [ ] **Step 3:** `npm run test:dashboard`. Očekivano: PASS.
- [ ] **Step 4:** Provjeriti u desktop pregledniku i u mobilnom viewportu built-in preglednika (375×812) da se ništa ne pomiče. Na emulatoru s izrezom zaslona (npr. Pixel 8) provjeriti da zaglavlje nije ispod statusne trake.
- [ ] **Step 5: Commit** `feat(dashboard): respect device safe areas`

---

**Izvan spike-a (produkcijska faza, posebni planovi):**
- trajne sesije za uređaj (SQLite, opoziv u adminu)
- ikone i splash
- potpisivanje i distribucija za Android
- iOS (Mac, Apple račun, ATS i dozvola lokalne mreže)
- push alarmi (pozadinski nadzor alarma, registracija tokena, FCM/APNs)
