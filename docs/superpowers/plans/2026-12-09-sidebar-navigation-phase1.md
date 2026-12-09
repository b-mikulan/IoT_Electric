# Bočna navigacija, faza 1: plan implementacije

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Zajednički bočni izbornik na svih pet prijavljenih stranica i mirnija glavna stranica: iznad kartica samo pretraga, katovi kao prečaci u izborniku, osvježavanje kata i prostorije uz njihove naslove.

**Architecture:** Partial `public/partials/sidebar.html` umeće server (postojeći `composePage`), a zastavice uloge (`admin`, `signedIn`) dodaje iz sesije, pa je izbornik u HTML-u od prvog iscrtavanja i admin grupa se ne šalje korisniku. Ponašanje (sklapanje, ladica, katovi, alarm) je u novom `public/shared/sidebar.js` s globalnim `window.IoTSidebar`. `deviceCards.js` gubi filtere kata/prostorije i vrste, a izbornik hrani popisom katova i skokom na kat.

**Tech Stack:** Node.js 24, Express 5, CommonJS, obični browser JS i CSS, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-09-sidebar-navigation-design.md`

## Global Constraints

- Stil: `docs/ui-style-guide.md`. Samo tokeni (`var(--…)`), nikakav hex u novom CSS-u osim u postojećim iznimkama koje se sele na izbornik; plava samo za radnju; rečenični stil; bez `text-transform: uppercase` i razmaknutih slova.
- CSP `default-src 'self'`: bez inline skripti i inline `on*` atributa; nova skripta je datoteka u `assetsByFolder.shared`.
- Sav tekst sučelja na hrvatskom, uključujući `aria-label` i `title`.
- Fokus vidljiv (`:focus-visible`), kontrole ≥ 40 px (gusti popisi 34 px), 375 px bez horizontalnog pomicanja, `prefers-reduced-motion` gasi prijelaze.
- `localStorage` može nedostajati ili bacati: kod radi i tada.
- Ne mijenjati ID-jeve, `data-*` i klase koje koristi JavaScript radi stila; nova klasa umjesto preimenovanja.
- Grana `feat/sidebar-navigation`; testovi `npm run test:dashboard` iz korijena (ili `npm test` u `dashboard/`).
- Ne slati stvarne naredbe uređajima; ručna provjera uz `DEMO_MODE=true` i privremeni `DASHBOARD_DB_FILE`.

## Review Focus

1. Stranice sada ovise o ulozi: dijeljeni cache ne smije admin HTML poslužiti korisniku → `Cache-Control: private, max-age=0` (test u Tasku 1).
2. Skok na kat koji je iza prve 24 kartice, i dok je pretraga uključena: kat se prikaže i dobije fokus (test u Tasku 4).
3. Skok kad su prostorije na tom katu sklopljene: naslov kata postoji, prostorije ostaju sklopljene (test u Tasku 4).
4. Instalacija bez katova (sve "Kat nije određen") ili bez prostorija: nema naslova "Kat nije određen" iznad svega i nema prečaca (test u Tasku 4).
5. `localStorage` baca iznimku (privatni način): sklapanje izbornika i dalje radi u sesiji (test u Tasku 3).

---

### Task 1: Zastavice uloge u sastavljanju stranica

**Files:**
- Modify: `dashboard/lib/http/pageTemplates.js`
- Modify: `dashboard/lib/http/staticAssets.js` (`composedPages`, middleware koji sastavlja, `module.exports`)
- Test: `dashboard/test/pageTemplates.test.js`

**Interfaces:**
- Produces: `composePage(source: string, readPartial: (name) => string|undefined, pageFlags?: Set<string>) => string`. `pageFlags` se dodaju zastavicama svakog `{{> …}}` uključivanja.
- Produces: `readPartial(name: string) => string|undefined` izvezen iz `staticAssets.js` (koristi ga Task 2 za admin stranicu).
- Produces: zastavice iz sesije: `signedIn` kad postoji `response.locals.dashboardSession`, `admin` kad je `role === "admin"`.

- [ ] **Step 1: Write the failing tests** u `pageTemplates.test.js`:

```js
test("page flags reach every included partial alongside the include's own flags", () => {
  const read = () => "{{#admin}}A{{/admin}}{{#devices}}D{{/devices}}\n";
  assert.equal(composePage("{{> sidebar devices}}\n", read, new Set(["admin"])), "AD\n");
  assert.equal(composePage("{{> sidebar devices}}\n", read), "D\n");
});

test("composed pages are private to the session that asked for them", async (t) => {
  const base = await serve(t);
  for (const url of ["/", "/technical.html", "/trends.html", "/transfer.html"]) {
    const response = await fetch(base + url);
    assert.equal(response.status, 200, url);
    assert.equal(response.headers.get("cache-control"), "private, max-age=0", url);
    assert.equal((await response.text()).includes("{{"), false, url);
  }
});
```

U postojećem testu "both dashboard pages are served…" promijeni očekivani `cache-control` u `"private, max-age=0"`.

- [ ] **Step 2: Run** `node --test test/pageTemplates.test.js` (u `dashboard/`). Expected: FAIL (treći argument se ignorira; trends/transfer nisu sastavljeni; header je `public`).
- [ ] **Step 3: Implement.** `composePage` spaja `pageFlags` sa zastavicama uključivanja. U `composedPages` dodaj `/trends.html` i `/transfer.html`. Middleware računa zastavice iz `response.locals.dashboardSession` i šalje `Cache-Control: private, max-age=0`. Izvezi `readPartial`.
- [ ] **Step 4: Run** `node --test test/pageTemplates.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): compose pages with role flags and keep them private`.

---

### Task 2: Partial izbornika, raspored i svijetla gornja traka na svih pet stranica

**Files:**
- Create: `dashboard/public/partials/sidebar.html`
- Create: `dashboard/public/partials/sidebar-toggle.html`
- Modify: `dashboard/public/pages/index.html`, `technical.html`, `trends.html`, `transfer.html`
- Modify: `dashboard/lib/http/adminPage.js`
- Modify: `dashboard/public/shared/styles.css` (zaglavlje, novi odjeljak izbornika), `dashboard/public/dashboard/dashboard.css` (pravila `data-app="mobile"` za zaglavlje i `.app-menu`), `dashboard/public/admin/admin.css` (ako stilizira `.admin-section-nav` ili admin zaglavlje)
- Modify: `dashboard/public/shared/theme.js` (mjesto prekidača teme, rano postavljanje sklopljenosti)
- Test: `dashboard/test/pageTemplates.test.js`, `dashboard/test/theme.test.js`, `dashboard/test/dashboardAuth.test.js`, `dashboard/test/deviceCardSettings.test.js` (redak 389)

**Interfaces:**
- Consumes: Task 1 (`composePage` s `pageFlags`, `readPartial`, zastavice `admin`, `signedIn`).
- Produces (markup koji Taskovi 3–5 koriste; ID-jevi i klase su ugovor):
  - `<div class="app-layout">` omata cijelu stranicu: `<nav class="app-sidebar" id="app-sidebar" aria-label="Glavna navigacija">` pa `<div class="app-main">` (zaglavlje, `main`, podnožje).
  - Zastavice stranice u uključivanju: `devices`, `technical`, `trends`, `transfer`, `adminPage`, npr. `{{> sidebar devices}}`.
  - U izborniku: brand poveznica na `/`; gumb `#sidebar-collapse` (`aria-controls="app-sidebar"`); grupe s naslovima "Zgrada", "Uvid", "Administracija" (`{{#admin}}`); poveznice prema tablici iz speca, aktivna s `aria-current="page"` preko zastavice stranice (Trendovi označeni na `trends`, Alarmi nikad, jer dijele stranicu); `<ul id="sidebar-floors" class="sidebar-floors" aria-label="Brzi skok na kat" hidden>` samo pod `{{#devices}}`; u poveznici Alarmi `<span id="sidebar-alarm" class="sidebar-alarm" hidden><span class="sidebar-lamp" aria-hidden="true"></span><span id="sidebar-alarm-text"></span></span>`; podnožje `.sidebar-footer` s `.sidebar-theme` (prazno mjesto za prekidač), ulogom (`{{#admin}}Administrator{{/admin}}{{^admin}}Korisnik{{/admin}}` unutar `{{#signedIn}}`), `{{#devices}}<button id="push-open" class="sidebar-link" type="button" aria-haspopup="dialog" hidden>Obavijesti</button>{{/devices}}` i `{{#signedIn}}` formom `POST /logout` s gumbom "Odjava"; `<div class="sidebar-backdrop" hidden></div>` za ladicu.
  - `sidebar-toggle.html`: `<button id="sidebar-open" class="sidebar-open" type="button" aria-controls="app-sidebar" aria-expanded="false" aria-label="Otvori izbornik">` s linijskom ikonom; uključuje se kao prvo dijete `.page-header-copy` na svih pet stranica.
  - Korijen: `html[data-sidebar="collapsed"]` (sklopljeno, samo desktop) i `html[data-sidebar-open]` (ladica otvorena).
  - `theme.js` stavlja prekidač teme u `.sidebar-theme` kad postoji, inače u `.page-header-actions` kao dosad; prije prvog iscrtavanja čita `localStorage["iotElectric.dashboard.sidebar"]` i za vrijednost `"collapsed"` postavlja `data-sidebar="collapsed"`.

- [ ] **Step 1: Write the failing tests.**
  - `pageTemplates.test.js` → `"every signed-in page carries one sidebar with its own page marked current"`: za `/`, `/technical.html`, `/trends.html`, `/transfer.html` HTML sadrži `id="app-sidebar"` točno jednom, `id="sidebar-open"` točno jednom, `aria-current="page"` točno jednom i to na poveznici prema `/`, `/technical.html`, `/trends.html`, `/transfer.html`; `id="sidebar-floors"` samo na `/`.
  - `dashboardAuth.test.js` → `"the admin group is sent only to admins, and the admin page has the sidebar"` (postojeći `startDashboard` i `login`): prijavljeni admin na `/` dobiva `href="/admin#users"` i `href="/transfer.html"`; prijavljeni korisnik ne dobiva nijedno; oba imaju formu `action="/logout"` u izborniku; `/admin` za admina sadrži `id="app-sidebar"` jednom i `aria-current="page"` na poveznici `/admin#users` (zastavica `adminPage` označava "Korisnici i prava").
  - `theme.test.js` → `"the theme switch sits in the sidebar footer when the page has one"` (loadTheme s elementima `.sidebar-theme` i `.page-header-actions`: switch ide u `.sidebar-theme`) i `"a collapsed sidebar is restored before the page renders"` (stored `"collapsed"` pod ključem `iotElectric.dashboard.sidebar` → `documentElement.dataset.sidebar === "collapsed"`; storage koji baca → bez iznimke, atribut nije postavljen).
  - `theme.test.js` → zamijeni test `"search fields and the app menu exist only in the mobile app"` tako da više ne traži `.app-menu` nego da `index.html` nema `class="app-menu"`; test `"the mobile app shows the brand and last check in one line…"` prilagodi tome da brand više nije u zaglavlju (provjerava strelicu natrag i zadnju provjeru u jednom retku).
  - `deviceCardSettings.test.js:389`: tehnička stranica više nema "Natrag na uređaje"; umjesto toga ima poveznicu izbornika `href="/"`.
- [ ] **Step 2: Run** `node --test test/pageTemplates.test.js test/dashboardAuth.test.js test/theme.test.js test/deviceCardSettings.test.js`. Expected: FAIL na novim i izmijenjenim provjerama.
- [ ] **Step 3: Implement the markup.**
  - Napiši oba partiala po ugovoru gore. Ikone: linijski SVG 20 px, `stroke="currentColor"`, `aria-hidden="true"`; putanje ikona mogu se preuzeti iz mockupa.
  - Na svakoj od četiri stranice: `app-layout`/`app-main` omot, `{{> sidebar <zastavica>}}`, `{{> sidebar-toggle}}`; ukloni `.brand` iz zaglavlja. Uklanja se i: na `index.html` `#admin-link`, `.logout-form`, `.trends-open`, `#alarm-indicator`, cijeli `<details class="app-menu">`; na `technical.html` poveznica "Natrag na uređaje"; na `trends.html` `.telemetry-back`; na `transfer.html` `.transfer-back`. `#visibility-open` i `#discovery-open` ostaju u HTML-u kao trajno skriveni okidači (Task 5 ih prestaje otkrivati).
  - `adminPage.js`: isti omot; izbornik iz `renderSections(readPartial("sidebar"), new Set(["adminPage", "admin", "signedIn"]))` i `readPartial("sidebar-toggle")`; ukloni brand, "Natrag na dashboard", admin formu Odjava i `.admin-section-nav`. Preskoči-poveznica `.admin-skip` ostaje.
- [ ] **Step 4: Implement the CSS.**
  - Gornja traka (`.app-header`) postaje `--surface` s `--ink` tekstom; donji rub veze od 3 px ostaje s istim pravilima stanja. Bijele iznimke tamnog zaglavlja (`.app-header :focus-visible`, bijeli obrubi gumba, `#fff` naslovi, svijetle lampice `#5FBF7A`/`#F06A5E`, jantarna `#F2B33D` pauze) zamjenjuju se tokenima: lampice `--ok`/`--alarm`, pauzirano `--warn-tint`/`--warn-ink`/`--warn-line`, sekundarni gumbi standardni.
  - `.app-layout { display: flex }`; `.app-main { flex: 1; min-width: 0 }`. `.app-sidebar` antracit, 264 px, na desktopu `position: sticky; top: 0; height: 100dvh; overflow-y: auto`; sklopljeno 72 px: oznake vizualno skrivene (klasa koja čuva pristupačni naziv, ne `display: none`), naslovi grupa zamijenjeni crtom, `#sidebar-floors` skriven. Bijele iznimke iz zaglavlja sada vrijede ovdje.
  - Aktivna stavka: `--action-tint`-ekvivalent na antracitu po mockupu (`rgba(255,255,255,.11)` pozadina, traka 3 px; na tamnom za traku vrijednost `--action` tamne teme). Dodaj tokene `--sidebar-w: 264px` i `--sidebar-w-collapsed: 72px` u `:root`.
  - `#sidebar-open` vidljiv samo ispod 760 px i u `:root[data-app="mobile"]`. Tada je `.app-sidebar` `position: fixed; inset: 0 auto 0 0; width: min(304px, 85vw)`, skriven pomakom dok `html` nema `data-sidebar-open`; `.sidebar-backdrop` koristi `--backdrop`. `#sidebar-collapse` se tada ne prikazuje.
  - `dashboard.css`: ukloni pravila `.app-menu*`, `.logout-form` za aplikaciju i treći stupac (`var(--control-h)`) u mrežnom zaglavlju aplikacije koji je bio za izbornik; ukloni pravila `.page-header .brand*` za aplikaciju.
- [ ] **Step 5: Implement `theme.js`** prema ugovoru (prekidač u `.sidebar-theme`; rano `data-sidebar`). Strelica natrag u aplikaciji pada na `.page-header-copy` (postojeći rezervni put) i staje prije `#sidebar-open`.
- [ ] **Step 6: Run** `node --test` u `dashboard/`. Expected: PASS, uključujući postojeće testove kontrasta u `theme.test.js`; ako se doda novi par boja (tekst izbornika na `--anthracite`), dodaj ga u test kontrasta.
- [ ] **Step 7: Commit** `feat(dashboard): shared sidebar and a light page header on every page`.

---

### Task 3: Ponašanje izbornika (`sidebar.js`)

**Files:**
- Create: `dashboard/public/shared/sidebar.js`
- Modify: `dashboard/lib/http/staticAssets.js` (`assetsByFolder.shared` dobiva `sidebar.js`)
- Modify: četiri stranice i `adminPage.js`: `<script src="/sidebar.js" defer></script>`
- Test: `dashboard/test/sidebar.test.js` (novi; učitava skriptu kroz `vm` kao `theme.test.js`)

**Interfaces:**
- Consumes: markup iz Taska 2.
- Produces: `window.IoTSidebar = Object.freeze({ setFloors(floors: Array<{key: string, label: string, count: number}>, onPick: (key: string) => void): void, setAlarm(text: string | null): void })`.
  - `setFloors`: prazni i puni `#sidebar-floors` s `<li><button type="button" class="sidebar-floor" data-floor="<key>">label <span class="sidebar-floor-count">count</span></button></li>`; skriva popis kad je `floors.length < 2`; klik zove `onPick(key)` i zatvara ladicu ako je otvorena. Isti potpis se smije zvati više puta.
  - `setAlarm(text)`: `null` skriva `#sidebar-alarm`; inače postavlja `#sidebar-alarm-text` i otkriva ga.
- Sklapanje: klik na `#sidebar-collapse` mijenja `data-sidebar` (`collapsed` ↔ bez atributa), sprema u `localStorage["iotElectric.dashboard.sidebar"]` (`"collapsed"` ili brisanje), osvježava `aria-expanded` i `aria-label` ("Sakrij izbornik" / "Prikaži izbornik").
- Ladica: `#sidebar-open` postavlja `data-sidebar-open`, `aria-expanded="true"`, `inert` na `.app-main`, otkriva `.sidebar-backdrop` i fokusira prvu poveznicu izbornika. Zatvaranje (Esc, klik na pozadinu, klik na poveznicu ili kat) radi obrnuto i vraća fokus na `#sidebar-open`.

- [ ] **Step 1: Write the failing tests** u `sidebar.test.js`:
  - `"collapsing the sidebar is remembered and announced"`: klik na `#sidebar-collapse` → `dataset.sidebar === "collapsed"`, storage `"collapsed"`, `aria-expanded === "false"`, `aria-label === "Prikaži izbornik"`; drugi klik vraća sve.
  - `"collapsing still works when storage is blocked"`: storage baca → klik ne baca, `dataset.sidebar === "collapsed"`.
  - `"the drawer opens over the page and Escape closes it"`: klik na `#sidebar-open` → `"sidebarOpen" in dataset`, `.app-main.inert === true`, fokus na prvoj poveznici; Esc → oboje vraćeno, fokus na `#sidebar-open`.
  - `"floor shortcuts appear only for two or more floors and call back with the key"`: `setFloors([{key:"p",label:"Prizemlje",count:6}], fn)` → popis `hidden`; s dva kata → dva gumba, tekst sadrži naziv i broj; klik na drugi zove `fn("k1")`.
  - `"the alarm lamp shows a known count and hides otherwise"`: `setAlarm("3")` → `#sidebar-alarm` vidljiv s tekstom `3`; `setAlarm(null)` → skriven.
- [ ] **Step 2: Run** `node --test test/sidebar.test.js`. Expected: FAIL (datoteka ne postoji).
- [ ] **Step 3: Implement `sidebar.js`** kao IIFE bez ovisnosti, sve pristupe `localStorage` u `try/catch`; ako `#app-sidebar` ne postoji, `IoTSidebar` i dalje postoji s metodama koje ništa ne rade.
- [ ] **Step 4: Run** `node --test test/sidebar.test.js`, zatim cijeli `node --test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): collapse, drawer, floor shortcuts and alarm lamp in the sidebar`.

---

### Task 4: Kartice uređaja: samo pretraga, uvijek naslovi, osvježavanje uz naslov, skok na kat

**Files:**
- Modify: `dashboard/public/devices/deviceCards.js` (`create`, `headingLayout`, `heading`, `roomHeading`, `withHeadings`, `applyFilter`, `renderScopeActions`, `updateFilters`; uklanjanje `chooseLocation`, `renderRoomFilters`, `roomPanel` i animacija panela, `typeFilter`)
- Modify: `dashboard/public/devices/deviceCards.css` (stilovi uklonjenih elemenata van; gumb ↻ u naslovu; fallback vrijednosti tokena prema pravilu style guidea)
- Test: `dashboard/test/deviceCardsControls.test.js` (i druge koje `node --test` pokaže da traže uklonjene klase)

**Interfaces:**
- Produces: nova opcija `create({ …, onFloors })`, gdje je `onFloors(floors: Array<{key: string, label: string, count: number}>)` pozvan kad se popis katova promijeni (usporedba potpisa, ne pri svakom osvježavanju vrijednosti). `key` je ID kata, `"unknown"` za "Kat nije određen", `"unassigned"` za "Bez prostorije"; redoslijed je redoslijed prikaza; `count` broji uređaje tog kata bez obzira na pretragu.
- Produces: vraćeni objekt dobiva `jumpToFloor(key: string): boolean` (vraća `false` ako kat nema uređaja).
- Pravila naslova (zamjena za `headingLayout`): naslovi katova prikazuju se kad prikazani uređaji imaju barem jedan kat različit od `"unknown"` ili više od jednog ključa kata; naslovi prostorija kad postoji barem jedna prostorija (ključ različit od `"unassigned"`) ili više od jednog ključa. Ostatak `withHeadings` (uključujući "Bez prostorije" na razini kata) ostaje.
- Gumb ↻ u naslovu: `<button type="button" class="dc-heading-refresh">` s ikonom `refresh`, `aria-label` i `title` "Osvježi kat: <naziv>" / "Osvježi prostoriju: <naziv>"; cilj `{scope:"floor", id}` (`id: null` za `"unknown"`), `{scope:"room", id}` za prostoriju, `{scope:"room", id:null}` za "Bez prostorije" (na razini kata ili prostorije). Nema gumba kad `onRefresh` nije funkcija. Poruke idu u postojeći `p.dc-scope-status`, koji ostaje ispred mreže; `renderScopeActions` prikazuje zadnje stanje bilo kojeg opsega.
- U aplikaciji `dc-search-toggle` pri zatvaranju briše samo pretragu.

- [ ] **Step 1: Update and write the failing tests** u `deviceCardsControls.test.js`:
  - Obriši ili prepiši testove koji klikaju `dc-floor-filter`, `dc-room-filter`, `dc-type-filter`, `dc-refresh-floor`, `dc-refresh-room` tako da isto ponašanje (osvježavanje opsega, prikaz po prostoriji) provjeravaju kroz naslove i `dc-heading-refresh`.
  - `"the section offers search only"`: nema elemenata klasa `dc-type-filter`, `dc-room-panel`, `dc-floor-filters`, `dc-room-filters`, `dc-scope-actions`; postoji `dc-search`.
  - `"one floor with rooms still shows its heading and a refresh for it"`: uređaji u dvije prostorije istog kata `k1` → postoje naslovi `dc-grid-heading-floor` (1) i `dc-grid-heading-room` (2), svaki s `dc-heading-refresh`; klik na onaj uz kat zove `onRefresh({scope:"floor", id:"k1"})`.
  - `"an installation without floors or rooms gets no headings and no floor list"`: svi uređaji bez prostorije → nema `dc-grid-heading`; `onFloors` dobije popis duljine ≤ 1.
  - `"read-only demo cards have no heading refresh"`: `onRefresh` nedefiniran → nema `dc-heading-refresh`.
  - `"the floor list follows display order and counts every device"`: dva kata → `onFloors` dobije `[{key:"p",label:"Prizemlje",count:N1},{key:"k1",label:"1. kat",count:N2}]` (točni brojevi iz fixtura testa).
  - `"jumping to a floor beyond the first batch shows it and focuses its heading"`: 30 uređaja na `p`, 3 na `k1` → `jumpToFloor("k1") === true`, naslov `floor:k1` je u mreži, ima `tabIndex === -1` i primio je `focus` i `scrollIntoView` (lažni DOM bilježi pozive).
  - `"jumping clears an active search first"`: `search.value = "xyz"` (ništa ne odgovara) → `jumpToFloor("k1")` → `search.value === ""`, naslov `k1` u mreži, `dc-sr-only` sadrži "Pretraga je obrisana.".
  - `"jumping keeps collapsed rooms collapsed"`: prostorija na `k1` sklopljena → poslije skoka naslov kata u mreži, prostorija i dalje `dc-room-collapsed`, njene kartice nisu u mreži.
- [ ] **Step 2: Run** `node --test test/deviceCardsControls.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** prema sučeljima. Za skok: ako pretraga nije prazna, isprazni je, javi "Pretraga je obrisana." u `announce` i pozovi `applyFilter()`; nađi indeks prvog unosa kata u zadnjem nizu `entries` koji je izgradio `applyFilter` (spremi ga u varijablu modula); podigni `displayLimit` na najmanji višekratnik `CARD_BATCH_SIZE` koji ga uključuje; ponovno `applyFilter()`; naslov dobiva `tabIndex = -1`, `scrollIntoView({ block: "start", behavior })` (`"auto"` uz smanjeno kretanje, inače `"smooth"`) i `focus({ preventScroll: true })`. `scroll-margin-top` za naslov kata u CSS-u.
- [ ] **Step 4: Run** `node --test` u `dashboard/`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): device list without location filters, with refresh beside each heading`.

---

### Task 5: Spajanje glavne i tehničke stranice s izbornikom

**Files:**
- Modify: `dashboard/public/dashboard/app.js` (`checkAlarms`, `startAlarmChecks` poziv, inicijalizacija u `try` bloku oko retka 2464, okidači `discoveryOpen`/`visibilityOpen`, povrat fokusa na retcima ~1299, 1339, 1347)
- Modify: `dashboard/public/shared/pushSettings.js` samo ako ovisi o `.app-menu` (inače ništa)
- Test: postojeći `node --test`; ručna provjera u Tasku 6

**Interfaces:**
- Consumes: `IoTSidebar.setFloors`, `IoTSidebar.setAlarm` (Task 3), `onFloors` i `jumpToFloor` (Task 4).

- [ ] **Step 1: Wire floors.** `IoTDeviceCards.create({ …, onFloors: (floors) => globalThis.IoTSidebar?.setFloors(floors, (key) => deviceCardView?.jumpToFloor(key)) })`.
- [ ] **Step 2: Move the alarm count.** `checkAlarms` piše u izbornik: `IoTSidebar.setAlarm(count ? \`${count}${more ? "+" : ""}\` : null)`; greška → `setAlarm(null)`. `startAlarmChecks()` se zove samo kad je `config.isAdmin === true` **i** `document.body.classList.contains("dashboard-page")` (tehnička stranica dijeli `app.js`, a spec traži brojač samo na glavnoj). Uz `checkAlarms` ostaje postojeći `shortcut:` komentar.
- [ ] **Step 3: Remove the header shortcuts' visibility.** Obriši retke koji otkrivaju `#discovery-open` i `#visibility-open` (`discoveryOpen.hidden = …`, `visibilityOpen.hidden = …`); gumbi ostaju skriveni okidači za radnje iz dijaloga Postavke. Povrat fokusa koji je išao na `visibilityOpen` ide na `#general-settings-open` ako je vidljiv, inače na `#device-search`. Dodaj komentar `// shortcut: hidden buttons act as triggers for the settings dialog's actions; replace with direct calls when phase 2 moves those tools to the admin area.`
- [ ] **Step 4: Run** `node --test` u `dashboard/`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): feed floors and alarms to the sidebar`.

---

### Task 6: Dokumentacija i provjera u pregledniku

**Files:**
- Modify: `docs/ui-style-guide.md` (odjeljak "Zaglavlje stranice" prepisan: brand i Odjava u izborniku, svijetla traka s rubom veze, gumb ladice; novi odjeljak "Bočni izbornik": grupe, aktivna stavka, sklapanje, ladica ispod 760 px i u aplikaciji, prečaci katova, lampica alarma; iznimke tamnog zaglavlja premještene na izbornik; tokeni `--sidebar-w*`; mjesto prekidača teme)
- Modify: `dashboard/README.md` (navigacija; uklonjeni filteri kata, prostorije i vrste; osvježavanje uz naslove)
- Modify: `dashboard/SETTINGS.md` ako spominje gumbe "Osvježi kat"/"Osvježi prostoriju" ili panel "Kat i prostorija"
- Modify: `docs/dashboard-user-guide*` ili `tools/user-guide/` samo ako opisuju uklonjene kontrole; ako se mijenjao `deviceCards.css`, `node tools/user-guide/buildDemo.cjs`

- [ ] **Step 1: Update the docs** prema popisu; prije promjene natpisa pretraži `dashboard/public/` i `dashboard/test/`.
- [ ] **Step 2: Run** `npm test` iz korijena repozitorija. Expected: PASS svih paketa.
- [ ] **Step 3: Browser check** (`DEMO_MODE=true`, privremeni `DASHBOARD_DB_FILE`, nikad produkcijska baza): `/`, `/technical.html`, `/trends.html`, `/transfer.html`, `/admin` na 1440 px i 375 px, svijetla i tamna tema: nema horizontalnog pomicanja; izbornik sticky na desktopu; sklapanje preživi reload bez poskoka; ladica se otvara, Esc i pozadina je zatvaraju, Tab ne izlazi iz nje; skok na zadnji kat radi; ↻ uz naslov pokazuje poruku; način aplikacije simuliran s `document.documentElement.dataset.app = "mobile"` prikazuje gumb ladice i strelicu natrag. Bilješke o onome što se nije moglo provjeriti idu u opis PR-a.
- [ ] **Step 4: Commit** `docs: sidebar navigation in the style guide and dashboard README`.
