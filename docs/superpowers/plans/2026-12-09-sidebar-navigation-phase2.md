# Bočna navigacija, faza 2: plan implementacije

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Faza 2 uvodi tri promjene u sučelju:
- **Moje postavke:** tema, Kartice/Pločice i Moje obavijesti u jednom dijalogu iz podnožja izbornika.
- **Uredi raspored:** jedan gumb u zaglavlju koji otvara traku s admin alatima.
- **Bez Postavki i Pauziraj izvan administracije:** dok je osvježavanje pauzirano, admin vidi jantarnu traku.

**Architecture:**
- **Oznake su u partialima koje sastavlja server.** Novi su `pause-bar`, `edit-toggle` i `edit-bar`, a dijalog Moje postavke ide u `sidebar.html`. Zastavice `admin` i `manage` odlučuju tko što dobiva.
- **Ponašanje je u dvije nove skripte:**
  - `shared/mySettings.js` (`window.IoTMySettings`);
  - `dashboard/editMode.js` (`window.IoTEditMode`), koju povezuje `dashboard/app.js`.
- **`dashboardSettings.js` ostaje jedini izvor stanja pauze.** Njegov `setPolling` sad pali i gasi `#pause-bar`. Gubi blok prečaca.
- **Promjena pogleda ide događajem.** `deviceCards.js` gubi prekidač pogleda i gumbe za upravljanje. Dobiva `setSelectionMode` i sluša događaj `iot-cardviewchange`.

**Tech Stack:** Node.js 24, Express 5, CommonJS, obični browser JS i CSS, `node --test`. Biblioteke za DOM nema: testovi koriste lažni DOM u `vm`, kao `test/sidebar.test.js` i `test/trendsPage.test.js`.

**Spec:** `docs/superpowers/specs/2026-12-09-sidebar-phase2-settings-design.md` (faza 1: `docs/superpowers/specs/2026-12-09-sidebar-navigation-design.md`)

## Global Constraints

**Stil i pristupačnost**
- Stil prema `docs/ui-style-guide.md`:
  - samo tokeni (`var(--…)`); jantarno je `--warn`, `--warn-tint` i `--warn-line`;
  - plava samo za radnju;
  - rečenični stil, bez velikih slova u oznakama.
- Fokus mora biti vidljiv, a kontrole velike barem 40 px.
- Na 375 px nema horizontalnog pomicanja.
- `prefers-reduced-motion` gasi prijelaze.

**Skripte, tekst i spremanje**
- CSP `default-src 'self'`: bez inline skripti i atributa `on*`. Nova skripta se registrira u `assetsByFolder` u `lib/http/staticAssets.js`.
- Sav tekst sučelja je na hrvatskom, uključujući `aria-label` i `title`.
- `localStorage` može nedostajati ili bacati iznimku, i kod tada mora raditi.
- Ključevi ostaju isti: `iotElectric.dashboard.theme` i `iotElectric.dashboard.cardView`.

**Ovlasti i server**
- Na serveru se ne mijenjaju API rute ni provjere ovlasti.
- Obični korisnik ne dobiva ni u HTML-u ni u JS-u: `#pause-bar`, `#layout-edit`, `#edit-bar`, Postavke ni Pauziraj.

**Rad i provjera**
- Prije promjene natpisa pretražiti `dashboard/public/`, `dashboard/test/` i `tools/user-guide/`.
- Radi se na grani `feat/sidebar-settings`. Testovi se pokreću s `npm run test:dashboard` iz korijena.
- Ne slati stvarne naredbe uređajima. Ručna provjera ide uz `DEMO_MODE=true` i privremeni `DASHBOARD_DB_FILE`.

## Odluke koje specifikacija nije pokrila

**Rad bez prijave nema `/admin`** (README, Navigation). Kad bi Postavke i Pauziraj nestali svugdje, takva instalacija ne bi imala način promijeniti osvježavanje ni nastaviti pauzu. Zato bez prijave (`manage` bez `admin`):
- traka uređivanja ima alat „Postavke osvježavanja” koji otvara postojeći dijalog;
- jantarna traka umjesto poveznice ima gumb „Postavke osvježavanja”.

Admin ih ne vidi (`{{^admin}}`). Cijena pogreške je jedan gumb više za instalacije bez prijave.

## Review Focus

1. **Administracija i dalje radi s istim dijalogom.** `/admin#system` koristi `IoTDashboardSettings.create` sa svojim `#general-settings-open` i `#refresh-pause`. Gumbi i dalje otvaraju dijalog i pauziraju, a admin stranica nema `#pause-bar` i ne puca (test u Tasku 1).
2. **Dostupnost alata se promijeni dok je traka otvorena** (npr. nova konfiguracija preko SSE-a ugasi uređivanje pointova). Alat se skriva. Ako ne ostane nijedan alat, način uređivanja se gasi i gumb se skriva (test u Tasku 3).
3. **Gašenje načina uređivanja dok je odabir uključen.** Odabir se gasi, a odabrani uređaji se poništavaju (test u Tasku 3).
4. **Spremljeni izbor na stranici bez kartica.** Na webu je spremljeno „Pločice” i otvoren je dijalog na Trendovima: pritisnuto je Pločice. U aplikaciji bez spremljenog izbora pritisnuto je također Pločice (test u Tasku 2).
5. **Skeniranje zgrade.** Dok traje (`catalogScan`), jantarna traka pauze se ne prikazuje. Nastavak osvježavanja je skriva (test u Tasku 1).

---

### Task 1: Jantarna traka pauze; Postavke i Pauziraj samo u administraciji

**Files:**
- Create: `dashboard/public/partials/pause-bar.html`
- Create: `dashboard/test/fixtures/domStub.js` (preseliti `stub()` iz `test/trendsPage.test.js`)
- Create: `dashboard/test/dashboardSettingsUi.test.js`
- Modify:
  - `dashboard/public/pages/index.html`, `technical.html`, `trends.html`, `transfer.html`: ukloniti `#refresh-pause` i `#general-settings-open`, a odmah iza `</header>` dodati `{{> pause-bar}}`;
  - `dashboard/public/shared/dashboardSettings.js`;
  - `dashboard/public/shared/styles.css` (pravilo jantarnog ruba oko retka 486, nova `.pause-bar`);
  - `dashboard/public/dashboard/app.js` (petlja `readOnly` koja skriva ta dva gumba, `onAction`, `setCapabilities`);
  - `dashboard/public/admin/adminSystem.js` (poziv `setCapabilities`);
  - `dashboard/test/trendsPage.test.js` (uvoz `stub` iz fixtures);
  - `dashboard/test/pageTemplates.test.js`;
  - `dashboard/test/pushSettingsUi.test.js:184` (stub bez `setCapabilities`).

**Interfaces:**
- Produces:
  - `IoTDashboardSettings.create({ onPolling })` vraća `{ setSettings, setPolling, open, showError }`.
    - `open()` otvara dijalog i učitava postavke, kao današnji klik na `#general-settings-open`.
    - `onAction` i `setCapabilities` više ne postoje.
  - Element `#pause-bar`: `setPolling(state)` ga postavlja na `hidden = !(state.paused && !state.catalogScan)`.
  - U radu bez prijave `#pause-bar-settings` poziva `open()` najnovijeg pogleda.
  - Na stranicama koje sastavlja server za admina `#pause-bar` sadrži `<a href="/admin#system">Nastavi u administraciji</a>`.

- [ ] **Step 1: Napisati padajuće testove**

`test/pageTemplates.test.js`:
- `test("no page outside the admin area carries the refresh settings or pause buttons", …)`:
  - za svaki od `"/"`, `"/technical.html"`, `"/trends.html"` i `"/transfer.html"` (poslužitelj iz `serve(t)`, bez prijave) vrijedi `!html.includes('id="general-settings-open"')` i `!html.includes('id="refresh-pause"')`;
  - `count(html, 'id="pause-bar"') === 1`;
  - nijedna stranica ne sadrži `.general-shortcuts`.
- `test("the pause bar links admins to the admin area and gives the unsigned dashboard its settings", …)`:
  - `renderSections(readPartial("pause-bar"), flags("manage", "admin", "signedIn"))` sadrži `href="/admin#system"`, a ne sadrži `pause-bar-settings`;
  - sa `flags("manage")` sadrži `id="pause-bar-settings"` i „Postavke osvježavanja”, a ne sadrži `/admin`;
  - sa `flags("signedIn")` (obični korisnik) vraća prazan niz nakon `trim()`.

`test/dashboardSettingsUi.test.js`:
- Učitava `public/shared/dashboardSettings.js` u `vm`:
  - `document.body.insertAdjacentHTML` je no-op;
  - `querySelector` za `#pause-bar`, `#general-settings-open` i `#refresh-pause` vraća praćene objekte iz harnessa (`{ hidden: true, … }` sa `addEventListener`), a ostalo `stub()`.
- Testovi:
  - `test("a paused dashboard shows the pause bar and resuming hides it", …)`: `setPolling({ paused: true })` daje `hidden === false`, a `setPolling({ paused: false })` daje `true`.
  - `test("the pause bar stays hidden while a building scan runs", …)`: `setPolling({ paused: true, catalogScan: true })` daje `hidden === true`.
  - `test("the admin page keeps its own settings and pause buttons", …)`: bez `#pause-bar` (vraća `null`) `setPolling({ paused: true })` ne baca. Klik na `#general-settings-open` zove `showModal` dijaloga. Gumb `#refresh-pause` dobiva `aria-pressed="true"`.
  - `test("open() shows the settings dialog", …)`: `view.open()` zove `showModal`.

- [ ] **Step 2: Pokrenuti, očekivano padaju**

Run: `node --test test/pageTemplates.test.js test/dashboardSettingsUi.test.js` (u `dashboard/`)
Expected: FAIL. Stranice još imaju `general-settings-open`. Partial `pause-bar` ne postoji. `open` nije funkcija.

- [ ] **Step 3: Implementirati**

**Partial `pause-bar.html`:**

```
{{#manage}}
<div id="pause-bar" class="pause-bar" role="status" hidden>
  <div class="container pause-bar-inner"><span>Osvježavanje je pauzirano.</span>
  {{#admin}}<a href="/admin#system">Nastavi u administraciji</a>{{/admin}}{{^admin}}<button id="pause-bar-settings" class="btn-small outlined" type="button">Postavke osvježavanja</button>{{/admin}}</div>
</div>
{{/manage}}
```

**`dashboardSettings.js`:**
- Ukloniti `<nav class="general-shortcuts">`, `onAction`, `setCapabilities` i petlju `[data-settings-action]`.
- `open` handler preimenovati u funkciju `openDialog()`. Vratiti je kao `open` i spojiti na `#general-settings-open`, ako postoji (admin stranica).
- `setPolling` uz postojeće postavlja `#pause-bar`.
- `#pause-bar-settings` se spaja na `openDialog` u `create()`.
- Samostalni način (`data-standalone`) više ne otkriva gumbe, ali i dalje stvara pogled i prati `/api/dashboard/events`. Korisniku `fetch` vrati 403 i ništa se ne događa.

**CSS:**
- `body:has(#refresh-pause.is-paused) .app-header` zamijeniti s `body:has(#pause-bar:not([hidden])) .app-header`.
- `.pause-bar`: pozadina `--warn-tint`, donji rub `--warn-line`, tekst `--text`; poveznica kao i ostale poveznice.

**`app.js` i `adminSystem.js`:**
- Ukloniti petlju `readOnly` za dva selektora i `onAction`.
- Ukloniti pozive `setCapabilities`. Duboke poveznice `#rooms`, `#visibility` i `#discovery` ostaju.
- `adminSystem.js` zadržava svoj `admin-rooms-link` iz `data.capabilities`, ali bez `settings.setCapabilities`.

- [ ] **Step 4: Pokrenuti, očekivano prolaze**

Run: `node --test test/pageTemplates.test.js test/dashboardSettingsUi.test.js test/trendsPage.test.js test/pushSettingsUi.test.js`
Expected: PASS

- [ ] **Step 5: Cijeli dashboard suite i commit**

Run: `npm run test:dashboard` (iz korijena). Expected: sve prolazi.

```bash
git add dashboard/public dashboard/test
git commit -m "feat(dashboard): refresh settings and pause only in the admin area, with an amber bar while paused"
```

### Task 2: Moje postavke

**Files:**
- Create: `dashboard/public/shared/mySettings.js` (registrirati u `assetsByFolder.shared`)
- Create: `dashboard/test/mySettings.test.js`
- Modify:
  - `dashboard/public/partials/sidebar.html`: podnožje i dijalog iza `</nav>`;
  - `dashboard/public/shared/theme.js` (`mount()`: ciljni element);
  - `dashboard/public/shared/styles.css`;
  - `dashboard/public/devices/deviceCards.js` (ukloniti `.dc-view-switch` i `viewButtons`, dodati slušanje događaja);
  - stranice `index.html`, `technical.html`, `trends.html` i `transfer.html` te `lib/http/adminPage.js`: `<script src="/mySettings.js" defer></script>`;
  - testovi: `test/theme.test.js:214`, `test/pushSettingsUi.test.js:165-190`, `test/deviceCardsControls.test.js` (testovi prekidača pogleda), `test/pageTemplates.test.js`.

**Interfaces:**
- Consumes: `window.IoTTheme.set`, postojeći `#push-open` i `pushSettings.js` (ne mijenja se).
- Produces:
  - `window.IoTMySettings = { readCardView(): "cards" | "tiles", setCardView(view) }`.
    - `readCardView` koristi isto pravilo kao `readCardView` u `deviceCards.js`: spremljena vrijednost, inače `"tiles"` u aplikaciji (`data-app="mobile"`), inače `"cards"`.
    - `setCardView` sprema vrijednost i šalje `document.dispatchEvent(new CustomEvent("iot-cardviewchange", { detail: { view } }))`.
  - `deviceCards.create` sluša `iot-cardviewchange` na `pageDocument` i poziva `setView(detail.view)`. U `destroy()` uklanja slušača.

**Oznake u `sidebar.html`:**
- **Podnožje:** `.sidebar-theme` i blok `{{#devices}}` sa `#push-open` izlaze iz podnožja. Umjesto njih je
  `<button id="my-settings-open" class="sidebar-link" type="button" aria-haspopup="dialog" title="Moje postavke">` + ikona zupčanika + `<span class="sidebar-label">Moje postavke</span>`.
- **Dijalog:** iza `</nav>` dolazi `<dialog id="my-settings-dialog" class="discovery-dialog settings-dialog" aria-labelledby="my-settings-title">` s naslovom „Moje postavke”, gumbom zatvaranja i tri odjeljka:
  - `#my-settings-theme-section` („Tema”, sadrži `<div class="my-settings-theme"></div>`);
  - `#my-settings-view-section` („Prikaz uređaja”, gumbi `data-card-view="cards"` „Kartice” i `data-card-view="tiles"` „Pločice”);
  - `{{#devices}}#my-settings-push-section` („Obavijesti”, sadrži premješteni `#push-open` s natpisom „Moje obavijesti”)`{{/devices}}`.

- [ ] **Step 1: Napisati padajuće testove**

`test/mySettings.test.js` učitava skriptu u `vm` s lažnim DOM-om (obrazac iz `sidebar.test.js`) i provjerava:
- `test("the entry opens the dialog and closing returns focus to it", …)`: klik na `#my-settings-open` zove `showModal`. Događaj `close` dijaloga fokusira `#my-settings-open`.
- `test("the view buttons show the stored choice and change it without reloading", …)`:
  - spremljeno je `"tiles"`: gumb Pločice ima `aria-pressed="true"`;
  - klik na Kartice sprema `"cards"`, šalje jedan `iot-cardviewchange` s `{ view: "cards" }` i prebacuje `aria-pressed`.
- `test("without a stored view the app defaults to tiles and the web to cards", …)`: oba slučaja preko `documentElement.dataset.app`.
- `test("the theme section is hidden in the app", …)`: uz `data-app="mobile"` vrijedi `#my-settings-theme-section.hidden === true`, a na webu `false`.
- `test("the notifications section follows the push entry", …)`:
  - bez `#push-open` sekcija je skrivena;
  - s `#push-open.hidden === true` također;
  - s vidljivim je prikazana.
- `test("blocked storage still switches the view for this page", …)`: `localStorage` baca, a klik i dalje šalje događaj.

`test/deviceCardsControls.test.js`:
- `test("a view change from Moje postavke switches cards and tiles", …)`: nakon `iot-cardviewchange` s `{ view: "tiles" }` kontejner ima klasu `dc-view-tiles`.
- `test("the card section has no view switch of its own", …)`: `byClass(container, "dc-view-switch").length === 0`.

`test/pageTemplates.test.js`:
- `test("every page offers Moje postavke once, outside the page area", …)`:
  - za četiri stranice: `count(html, 'id="my-settings-open"') === 1` i `count(html, 'id="my-settings-dialog"') === 1`;
  - dijalog je izvan `.app-main` (ista provjera dubine kao u testu „dialogs sit outside…”);
  - nema `class="sidebar-theme"`;
  - `id="push-open"` postoji samo na `/`.

Postojeći testovi koji se prilagođavaju:
- `theme.test.js:214`: cilj je `.my-settings-theme`.
- `pushSettingsUi.test.js:165-190`: `#push-open` je u `{{#devices}}` dijela dijaloga.

- [ ] **Step 2: Pokrenuti, očekivano padaju**

Run: `node --test test/mySettings.test.js test/deviceCardsControls.test.js test/pageTemplates.test.js test/theme.test.js test/pushSettingsUi.test.js`
Expected: FAIL. `mySettings.js` ne postoji, a `.dc-view-switch` je još prisutan.

- [ ] **Step 3: Implementirati**

- **`theme.js`, `mount()`:** traži `.my-settings-theme` umjesto `.sidebar-theme`. Fallback na `.page-header-actions` i panel prijave ostaje.
- **`mySettings.js`:** IIFE koja na `DOMContentLoaded` (ili odmah ako je DOM spreman):
  - povezuje ulaz i dijalog;
  - postavlja vidljivost odjeljaka i `aria-pressed`;
  - zatvara na gumb i na klik po pozadini, kao ostali dijalozi.

  Escape s otvorenom ladicom već rješava `sidebar.js` (`dialog[open]`).
- **`deviceCards.js`:** ukloniti `viewSwitch`, `viewButtons` i `syncViewSwitch`. `headerActions` zadržava gumb pretrage i oznake simulacije.
- **CSS:** odjeljci dijaloga u postojećem stilu `settings-dialog`. Prekidač pogleda ima isti izgled kao prekidač teme. `#my-settings-open` je u sklopljenom izborniku samo ikona, kao ostale `.sidebar-link`.

- [ ] **Step 4: Pokrenuti, očekivano prolaze**

Run: ista naredba kao u Step 2. Expected: PASS

- [ ] **Step 5: Cijeli dashboard suite i commit**

Run: `npm run test:dashboard`. Expected: sve prolazi.

```bash
git add dashboard/public dashboard/lib/http dashboard/test
git commit -m "feat(dashboard): Moje postavke with theme, card view and notifications in the sidebar"
```

### Task 3: Uredi raspored (način uređivanja)

**Files:**
- Create:
  - `dashboard/public/dashboard/editMode.js` (registrirati u `assetsByFolder.dashboard`);
  - `dashboard/public/partials/edit-toggle.html`;
  - `dashboard/public/partials/edit-bar.html`;
  - `dashboard/test/editMode.test.js`.
- Modify:
  - `index.html` i `technical.html`: `{{> edit-toggle}}` u `.page-header-actions`; iza `{{> pause-bar}}` dolazi `{{> edit-bar devices}}` na indexu, odnosno `{{> edit-bar}}` na tehničkom; skripta `<script src="/editMode.js" defer></script>` ide prije `/app.js`;
  - `dashboard/public/devices/deviceCards.js` (ukloniti `management`, `manageRooms` i `selectDevices`, dodati `setSelectionMode` i `onSelectionMode`);
  - `dashboard/public/dashboard/app.js` (povezivanje, otvarači dijaloga, fokus);
  - `dashboard/public/shared/styles.css`;
  - testovi: `test/deviceCardsControls.test.js` (linije koje klikaju `dc-manage-rooms` i `dc-select-devices`: 457, 459, 536, 714, 916, 927), `test/pageTemplates.test.js`.

**Oznake:**
- **`edit-toggle.html`:**
  `{{#manage}}<button id="layout-edit" class="btn outlined" type="button" aria-pressed="false" aria-controls="edit-bar" hidden>Uredi raspored</button>{{/manage}}`
- **`edit-bar.html`:**
  `{{#manage}}<div id="edit-bar" class="edit-bar" role="toolbar" aria-label="Uređivanje rasporeda" hidden><div class="container edit-bar-inner">`
  - `{{#devices}}` `#edit-rooms` „Prostorije” i `#edit-select` „Odaberi uređaje” (`aria-pressed="false"`) `{{/devices}}`;
  - `#edit-visibility` „Vidljivost pointova”;
  - `#edit-discovery` „Dodaj pointove”;
  - `{{^admin}}#edit-settings` „Postavke osvježavanja”`{{/admin}}`;
  - `</div></div>{{/manage}}`.

  Svi gumbi su `type="button" class="btn-small outlined" hidden`.

**Interfaces:**
- Consumes: `IoTDashboardSettings.create(...).open()` (Task 1).
- Produces:
  - `IoTEditMode.create({ toggle, bar, tools, onEnd })`. `tools` je niz `{ button, available: () => boolean, open: () => void }`. Vraća `{ refresh(), end(), active(), focusTarget() }`.
    - `refresh()`: `button.hidden = !available()` za svaki alat; `toggle.hidden = nijedan alat nije dostupan`. Ako je način uključen, a alata više nema, poziva `end()`.
    - Klik na toggle, kad je način ugašen: `bar.hidden = false`, `toggle.textContent = "Gotovo"`, `aria-pressed="true"`. Kad je upaljen: poziva `end()`.
    - `end()`: `bar.hidden = true`, natpis „Uredi raspored”, `aria-pressed="false"`, zatim `onEnd?.()`.
    - Klik na alat pamti ga kao zadnji, pa poziva `open()`.
    - `focusTarget()`: zadnji alat ako je način uključen i alat vidljiv; inače toggle ako nije skriven; inače `null`.
  - `deviceCards.create({ …, onSelectionMode(active: boolean) })` i nova metoda `setSelectionMode(on: boolean)`.
    - Gašenje briše odabir (`selectedKeys.clear()`).
    - `onSelectionMode` se zove pri svakoj promjeni: `setSelectionMode`, `clearSelection` i gubitak `roomEditingEnabled`.
    - Opcija `onRooms` i gumbi `.dc-manage-rooms` i `.dc-select-devices` se uklanjaju. `.dc-selection-actions` ostaje iznad kartica.

**Povezivanje u `app.js`:**
- **Otvarači dijaloga:**
  - Handler `discoveryOpen` postaje funkcija `openDiscoveryDialog()`, a handler `visibilityOpen` funkcija `openVisibilityDialog()`.
  - Konstante i skriveni gumbi `#discovery-open` i `#visibility-open` se brišu iz `app.js` i iz `index.html` i `technical.html`.
  - Duboke poveznice zovu nove funkcije.
- **Fokus:** `focusSettingsEntry` i komentar `shortcut:` zamijeniti s `focusEditEntry()`, koji fokusira `editMode?.focusTarget() || document.querySelector("#device-search")`.
- **Način uređivanja** se stvara nakon konfiguracije, kad nije `readOnly`. Alati i dostupnost:

  | Alat | `available()` | `open()` |
  | --- | --- | --- |
  | `#edit-rooms` | `deviceSettingsEnabled && !!deviceCardView` | `openRoomsDialog` |
  | `#edit-select` | `deviceSettingsEnabled && !!deviceCardView` | `deviceCardView.setSelectionMode(!selectionActive)` |
  | `#edit-visibility` | `widgetEditingEnabled` | `openVisibilityDialog` |
  | `#edit-discovery` | `config.discoveryEnabled === true` | `openDiscoveryDialog` |
  | `#edit-settings` | `!!generalSettingsView` | `generalSettingsView.open()` |

  - `onSelectionMode(active)` sprema `selectionActive = active` (varijabla modula u `app.js`, početno `false`) i postavlja natpis `#edit-select`: „Završi odabir” ili „Odaberi uređaje”, uz `aria-pressed`.
  - `onEnd` poziva `deviceCardView?.setSelectionMode(false)`.
  - `refresh()` se poziva svaki put kad se primijeni konfiguracija.

- [ ] **Step 1: Napisati padajuće testove**

`test/editMode.test.js` (lažni elementi kao u `sidebar.test.js`):
- `test("the toggle is hidden when no tool is available and shown otherwise", …)`
- `test("turning edit mode on shows the bar and turns the toggle into Gotovo", …)`: `bar.hidden === false`, `toggle.textContent === "Gotovo"`, `aria-pressed === "true"`. Drugi klik vraća „Uredi raspored” i skriva traku.
- `test("ending edit mode calls onEnd once", …)`
- `test("a tool that becomes unavailable hides, and losing the last tool ends edit mode", …)` (Review Focus 2)
- `test("focus goes back to the tool that opened a dialog, else to the toggle", …)`

`test/deviceCardsControls.test.js`:
- `test("ending selection clears the selected devices and reports it", …)` (Review Focus 3): `setSelectionMode(true)`, odabir dvije kartice, `setSelectionMode(false)`. Checkboxovi su skriveni, a ponovni `setSelectionMode(true)` pokazuje 0 odabranih. `onSelectionMode` je primio `[true, false, true]`.
- `test("the card section has no room or selection buttons of its own", …)`: nema `dc-manage-rooms`, `dc-select-devices` ni `dc-management`.
- Postojeće testove s klikom na `dc-select-devices` i `dc-manage-rooms` prepisati na `view.setSelectionMode(true)`. Test za `dc-manage-rooms` (457) se briše, jer otvaranje prostorija više nije posao kartica.

`test/pageTemplates.test.js`:
- `test("edit mode markup reaches only those who manage, with page-specific tools", …)` preko `renderSections(readPartial(…), flags(…))`:
  - `edit-bar` s `devices, manage, admin` ima `edit-rooms`, `edit-select`, `edit-visibility` i `edit-discovery`, a nema `edit-settings`;
  - bez `devices` nema `edit-rooms` ni `edit-select`;
  - s `manage` bez `admin` ima `edit-settings`;
  - sa `signedIn` (korisnik) oba partiala su prazna;
  - `/` i `/technical.html` (poslužitelj bez prijave) imaju po jedan `id="layout-edit"` i `id="edit-bar"`, a nemaju `id="visibility-open"` ni `id="discovery-open"`.

- [ ] **Step 2: Pokrenuti, očekivano padaju**

Run: `node --test test/editMode.test.js test/deviceCardsControls.test.js test/pageTemplates.test.js`
Expected: FAIL. `editMode.js` i partiali ne postoje, a `setSelectionMode` nije funkcija.

- [ ] **Step 3: Implementirati** prema gornjim sučeljima i tablici.

CSS za `.edit-bar` je traka ispod zaglavlja (`--surface-2` ili postojeći token za sekundarnu površinu). Gumbi se na 375 px prelamaju, ne pomiču horizontalno. Pravilo `#layout-edit[aria-pressed="true"]` slijedi stil pritisnutog sekundarnog gumba.

- [ ] **Step 4: Pokrenuti, očekivano prolaze**

Run: ista naredba kao u Step 2, plus `node --test test/discoveryControls.test.js test/widgetSettings.test.js test/deviceCardSettings.test.js` (učitavaju `app.js`). Expected: PASS

- [ ] **Step 5: Cijeli dashboard suite i commit**

Run: `npm run test:dashboard`. Expected: sve prolazi.

```bash
git add dashboard/public dashboard/lib/http dashboard/test
git commit -m "feat(dashboard): Uredi raspored gathers the admin tools in an edit bar"
```

### Task 4: Dokumentacija, vodič i provjera u pregledniku

**Files:**
- Modify:
  - `dashboard/README.md`: Navigation, Dashboard settings, device cards, Moje postavke, Uredi raspored i rad bez prijave;
  - `dashboard/SETTINGS.md`: gdje su pauza i postavke osvježavanja;
  - `docs/ui-style-guide.md`: zaglavlje i „Gumbi na traci”, rub veze (`#pause-bar` umjesto `#refresh-pause`), traka uređivanja, jantarna traka, dijalog Moje postavke, prekidač teme sad u dijalogu;
  - `docs/device-cards.md`: nema prekidača pogleda ni gumba upravljanja iznad kartica;
  - `docs/korisnicke-upute-dashboard.html` (proza) i `tools/user-guide/*` ako referenciraju uklonjene klase; zatim `node tools/user-guide/buildDemo.cjs`.

- [ ] **Step 1: Pretražiti preostale reference**

Run: `git grep -n -E "general-settings-open|refresh-pause|visibility-open|discovery-open|dc-view-switch|dc-manage-rooms|dc-select-devices|sidebar-theme|general-shortcuts|setCapabilities"`
Expected: pogodaka nema, osim u `lib/http/adminPage.js`, `admin/adminSystem.js` (`#general-settings-open` i `#refresh-pause` u administraciji), `shared/dashboardSettings.js` (njihovo povezivanje), `dashboardSettings.css` i povijesnim planovima/specifikacijama.

- [ ] **Step 2: Ažurirati dokumente i ponovno izgraditi vodič**

Run: `node tools/user-guide/buildDemo.cjs`
Expected: `Updated docs\korisnicke-upute-dashboard.html … all assets embedded.`

- [ ] **Step 3: Provjera u pregledniku**

- **Pokretanje:** dashboard uz `DEMO_MODE=true` i privremeni `DASHBOARD_DB_FILE`, prema `.claude/launch.json` iz faze 1.
- **Što se provjerava:**
  - 1440 i 375 px, obje teme i tipkovnica;
  - Moje postavke otvorene s desktopa i iz ladice: Escape zatvara samo dijalog, a promjena Kartice/Pločice odmah mijenja prikaz;
  - Uredi raspored: alati, Završi odabir, Gotovo;
  - jantarna traka: pauza i nastavak iz `/admin#system`;
  - nijedna stranica nema horizontalno pomicanje.

- [ ] **Step 4: Cijeli suite i commit**

Run: `npm test` (iz korijena). Expected: sve prolazi.

```bash
git add dashboard/README.md dashboard/SETTINGS.md docs tools/user-guide
git commit -m "docs: Moje postavke, edit mode and the pause bar in the guides"
```
