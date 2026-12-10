# Bočna navigacija, faza 2: Moje postavke i način uređivanja

Datum: 2026-12-09. Nastavlja [fazu 1](2026-12-09-sidebar-navigation-design.md) (PR #6, grana `feat/sidebar-navigation`). Faza 2 se radi na grani `feat/sidebar-settings`, koja kreće od faze 1. Njen PR ide nakon mergea PR-a #6.

## Zašto

Nakon faze 1 vrh glavne stranice još nije miran:
- U zaglavlju su Pauziraj, Postavke, Uredi prikaz i Pronađi nove objekte.
- Uz pretragu su Kartice/Pločice, Prostorije i Odaberi uređaje.

„Postavke” zapravo nisu korisnikove. To su globalno osvježavanje i prečaci na admin alate. Vlasnik projekta želi da postavke budu osobne, a da admin alati budu na jednom mjestu i ne stoje stalno na stranici.

## Ciljevi

- **Moje postavke:** jedna stavka u podnožju bočnog izbornika. Otvara dijalog s temom, prikazom uređaja (Kartice/Pločice) i Mojim obavijestima. Sve se pamti po pregledniku.
- **Uredi raspored:** jedan gumb u zaglavlju, samo za one koji mogu uređivati. Uključuje način uređivanja: ispod zaglavlja se pojavi traka s alatima, a „Gotovo” je zatvara.
- **Postavke stranice i Pauziraj** nestaju sa svih stranica osim administracije. Tamo već postoje u `/admin#system`.
- Dok je osvježavanje pauzirano, admin ispod zaglavlja na stranicama s bočnim izbornikom vidi jantarnu traku.

## Ne-ciljevi

- Spremanje osobnih postavki uz račun na serveru: ostaju u `localStorage`, kao u fazi 1.
- Promjene ovlasti na serveru. Ne mijenjaju se API rute ni provjere; mijenja se samo gdje su ulazi u sučelju.
- Nove postavke izvan ove tri (npr. jezik, gustoća).
- Pamćenje uključenog načina uređivanja nakon ponovnog učitavanja.
- Promjene u nativnom kodu Android aplikacije.

## Anti-ciljevi (neuspjeh i kad tehnički radi)

- Obični korisnik vidi Uredi raspored ili bilo koji admin alat.
- Korisnik izgubi dosad spremljenu temu ili izbor Kartice/Pločice.
- Admin ne može pronaći kako nastaviti pauzirano osvježavanje.
- Neki alat (Prostorije, Odaberi uređaje, Vidljivost pointova, Dodaj pointove) više nema ulaz ni na jednoj stranici.
- Duboke poveznice `/#rooms`, `/#visibility` i `/#discovery` (npr. iz administracije) prestanu raditi.

## Kako je danas (činjenice iz koda)

**Postavke i Pauziraj**
- Gumbi `#general-settings-open` i `#refresh-pause` stoje u zaglavlju svih četiriju stranica (`index.html`, `technical.html`, `trends.html`, `transfer.html`). Na Trendovima i Prijenosu su statički `hidden`, a `shared/dashboardSettings.js` (`data-standalone`) ih otkriva samo kad `/api/dashboard/settings` ne vrati 401 ili 403.
- Vidljivi su samo kad pogled nije `readOnly`, a obični korisnik je uvijek `readOnly`. Dakle vide ih samo admin i rad bez prijave.
- Administracija u `/admin#system` već ima Pauziraj i „Postavke osvježavanja” (`admin/adminSystem.js`, isti `IoTDashboardSettings.create`).

**Prečaci i skriveni gumbi**
- Dijalog postavki ima blok „Organizacija i prikaz” (`.general-shortcuts`) sa šest stavki. Tri gumba preko `onAction` otvaraju Prostorije, Vidljivost i Dodaj pointove. Tri obične poveznice vode na Prijenos postavki, Trendove i alarme te Tehnički prikaz.
- U `dashboard/public/dashboard/app.js` postoji `shortcut:` komentar: skriveni `#visibility-open` i `#discovery-open` služe kao okidači. Fokus se nakon dijaloga vraća na Postavke ili na pretragu (`focusSettingsEntry`).

**Prekidač pogleda i alati uz pretragu**
- Kartice/Pločice je `.dc-view-switch` u `deviceCards.js`, uz pretragu. Pamti se u `iotElectric.dashboard.cardView`.
- Prostorije (`.dc-manage-rooms`) i Odaberi uređaje (`.dc-select-devices`) su u `.dc-management`. Vidljivi su kad je `roomEditingEnabled`, a za premještanje treba i `onMove`.

**Tema i obavijesti**
- Tema: `shared/theme.js`, ključ `iotElectric.dashboard.theme` (bez ključa znači „sustav”). Prekidač se montira u `.sidebar-theme`. U mobilnoj aplikaciji (`data-app="mobile"`) prekidača teme nema.
- Moje obavijesti: `#push-open` u podnožju izbornika postoji samo na stranici Uređaji (`{{#devices}}`). Prikazuje se samo gdje su obavijesti podržane. Otvara `#push-dialog` iz `partials/dialogs.html`.

**Duboke poveznice**
- `app.js` na učitavanju otvara odgovarajući dijalog za `#rooms`, `#visibility` i `#discovery`.
- Administracija vodi na `/#rooms` (`lib/http/adminPage.js`).

## Pristupi koji su razmatrani

- **A. Način uređivanja na glavnoj stranici (odabrano).** Jedan gumb otvara traku s alatima uz kartice. Alati ostaju gdje trebaju, jer se uređaji za premještanje odabiru na karticama. Običan korisnik ne vidi ništa.
- **B. Alati kao stavke u bočnom izborniku.** Vrh stranice je prazan, ali je izbornik duži. Odaberi uređaje se ne uklapa jer treba kartice.
- **C. Sve u administraciju.** Najčišća glavna stranica, ali za premještanje više uređaja odjednom tamo nema kartica.

Vlasnik je odabrao A.

## Dizajn

### Moje postavke

**Ulaz**
- U podnožju izbornika, na svim stranicama s izbornikom, stoji gumb „Moje postavke” s ikonom zupčanika. Nalazi se iznad reda s računom.
- Zamjenjuje `.sidebar-theme` i `#push-open`. Ti elementi više nisu u podnožju.
- U sklopljenom izborniku vidi se samo ikona s `title` i `aria-label`.

**Dijalog `#my-settings-dialog`** ima tri odjeljka, svaki samo ako ima smisla:

1. **Tema:** svijetla, tamna ili sustav, preko postojećeg `IoTTheme.set` i ključa.
   - U mobilnoj aplikaciji tog odjeljka nema.
2. **Prikaz uređaja:** Kartice ili Pločice, ključ `iotElectric.dashboard.cardView`.
   - Prikazuje se na svim stranicama, jer se izbor pamti po pregledniku.
   - Na stranici Uređaji primjenjuje se odmah. Drugdje se primijeni kad se otvori stranica Uređaji.
   - `.dc-view-switch` se uklanja iz `deviceCards.js`. Kartice izlažu metodu za promjenu pogleda (npr. `setView`) da je dijalog može pozvati.
   - Graditelj bira kako se stranica Uređaji obavještava o promjeni.
3. **Moje obavijesti:** gumb koji otvara postojeći `#push-dialog`.
   - Prikazuje se samo gdje je `#push-dialog` dostupan, a obavijesti podržane (danas: stranica Uređaji u aplikaciji).

**Vidljivost ulaza:** Prikaz uređaja postoji na svim stranicama s izbornikom, pa dijalog nikad nije prazan i ulaz je uvijek vidljiv. U aplikaciji izvan stranice Uređaji dijalog ima samo taj odjeljak. *(Odluka graditelja.)*

**Zadani pogled:** bez spremljenog izbora aplikacija prikazuje Pločice, a web Kartice (`readCardView` u `deviceCards.js`). Dijalog izvan stranice Uređaji mora pokazati isti zadani izbor, pa to pravilo treba biti dostupno i bez `deviceCards.js`. *(Odluka graditelja.)*

**Ponašanje dijaloga:**
- Dijalog je izvan `.app-main`, kao i ostali dijalozi u fazi 1, pa radi i dok je ladica otvorena.
- Escape zatvara samo dijalog.
- Fokus se vraća na „Moje postavke”.

### Uredi raspored (način uređivanja)

**Tko ga vidi**
- Gumb „Uredi raspored” je u `.page-header-actions` na stranicama Uređaji i Tehnički prikaz.
- Vidljiv je samo kad pogled nije `readOnly` i kad je dostupan barem jedan alat te stranice.

**Što je u traci**
- Klik uključuje način uređivanja: ispod zaglavlja, iznad pretrage, pojavi se traka s alatima.
- Na stranici Uređaji traka sadrži (svaki alat samo kad je dostupan):
  - Prostorije (`roomEditingEnabled` i `onRooms`);
  - Odaberi uređaje (`roomEditingEnabled` i `onMove`);
  - Vidljivost pointova (`widgetEditingEnabled`);
  - Dodaj pointove (`discoveryEnabled`).
- Na Tehničkom prikazu traka ima samo Vidljivost pointova i Dodaj pointove.

**Stanje gumba i zatvaranje**
- Gumb ima `aria-pressed`. Dok je način uključen, natpis mu je „Gotovo”, kao što danas radi Odaberi uređaje.
- „Gotovo” ili ponovni klik gasi način uređivanja. Ako je odabir uređaja bio uključen, i on se gasi, a odabrani uređaji se poništavaju.
- Način uređivanja se ne pamti nakon ponovnog učitavanja.

**Odaberi uređaje u traci**
- Zadržava današnje ponašanje: checkboxovi na karticama, Odaberi sve rezultate, Poništi odabir, Premjesti u prostoriju.
- Dok je odabir uključen, njegov gumb glasi „Završi odabir” (s `aria-pressed`), a ne „Gotovo”. Tako u traci nema dva gumba „Gotovo”. *(Odluka graditelja.)*
- `.dc-management` se uklanja s vrha kartica. Njegovi gumbi idu u traku.

**Okidači i fokus**
- Skriveni `#visibility-open` i `#discovery-open` se uklanjaju. Alati u traci izravno pozivaju funkcije koje otvaraju dijaloge, čime se zatvara `shortcut:` iz `public/dashboard/app.js`.
- Nakon zatvaranja dijaloga fokus se vraća na alat u traci koji ga je otvorio. Ako traka nije otvorena, npr. kad je dijalog otvoren dubokom poveznicom, fokus ide na „Uredi raspored”, a ako ni tog gumba nema, na pretragu.

**Duboke poveznice**
- `/#rooms`, `/#visibility` i `/#discovery` rade kao i danas: izravno otvaraju dijalog, bez uključivanja trake.

### Postavke stranice i Pauziraj

**Što se uklanja**
- `#general-settings-open` i `#refresh-pause` se uklanjaju iz zaglavlja stranica `index.html` i `technical.html`.
- Uklanjaju se i statički gumbi iz `trends.html` i `transfer.html`, a `dashboardSettings.js` ih više ne otkriva.
- Dijalog postavki i dalje postoji, ali ga otvara samo administracija.

**Prečaci „Organizacija i prikaz”**
- Blok se briše iz dijaloga, zajedno s `onAction` i njegovim granama u `app.js`.
- Te poveznice sad imaju svoje mjesto: Prijenos, Trendovi i Tehnički prikaz su u izborniku, a ostalo je u Uredi raspored.

### Jantarna traka pauze

**Gdje se prikazuje**
- Na stranicama s bočnim izbornikom, kad je automatsko osvježavanje pauzirano.
- Stoji ispod zaglavlja: `role="status"`, jantarni token iz style guidea, tekst „Osvježavanje je pauzirano.”

**Sadržaj trake**
- Za admina sadrži poveznicu „Nastavi u administraciji” na `/admin#system`.
- Za rad bez prijave ista poveznica vodi na `/admin#system` ako je ta stranica dostupna. Inače traka nema poveznicu. Graditelj provjerava što `/admin` vraća bez prijave.
- Obični korisnik traku ne vidi. Server mu ne šalje stanje pauze, a ovo je faza bez promjena na serveru; vrijeme zadnje provjere u zaglavlju mu i dalje pokazuje da vrijednosti stoje. Odluka vlasnika; traka za korisnike može doći kasnije uz promjenu na serveru.

**Izvor stanja**
- Stanje dolazi iz postojećeg stanja osvježavanja: `config.polling` i SSE događaj `polling`.
- Na Trendovima i Prijenosu dolazi iz `/api/dashboard/events`, kao dosad u `dashboardSettings.js`.
- Skeniranje zgrade (`catalogScan`) ima svoj postojeći prikaz i ne dobiva jantarnu traku pauze.

## Ograničenja

- **Style guide** (`docs/ui-style-guide.md`):
  - samo tokeni; plava samo za radnju; rečenični stil;
  - vidljiv fokus;
  - 375 px bez horizontalnog pomicanja;
  - `prefers-reduced-motion`.
- **Bez inline skripti:** CSP `default-src 'self'`.
- **Partiali:** nove oznake idu u postojeće partiale (`sidebar.html`, `dialogs.html` ili novi partial) i preko `composePage` zastavica (`signedIn`, `admin`, `manage`, zastavica stranice).
- **Ključevi `localStorage`** ostaju isti: `iotElectric.dashboard.theme` i `iotElectric.dashboard.cardView`.
- **Prije promjene natpisa** pretražiti `dashboard/public/`, `dashboard/test/` i `tools/user-guide/`. Vodič se ponovno gradi s `node tools/user-guide/buildDemo.cjs`.
- **Dokumentacija:**
  - `dashboard/README.md` (Navigation, Dashboard settings, device cards);
  - `dashboard/SETTINGS.md` (gdje su pauza i postavke);
  - `docs/ui-style-guide.md` (zaglavlje, traka uređivanja, jantarna traka);
  - `docs/korisnicke-upute-dashboard.html`.
- **Testovi:**
  - postojeći testovi koji traže uklonjene elemente se mijenjaju;
  - novi testovi pokrivaju:
    - Moje postavke: odjeljci po stranici i u aplikaciji, zadržavanje spremljenih vrijednosti, promjena pogleda bez ponovnog učitavanja;
    - Uredi raspored: skriven za `readOnly`, alati po dostupnosti, Gotovo gasi odabir;
    - duboke poveznice;
    - jantarnu traku: pauzirano ili ne, s poveznicom za admina, a nema je za običnog korisnika;
    - da Postavke i Pauziraj više nisu na stranicama osim administracije.
- **Provjera u pregledniku** kao u fazi 1:
  - `DEMO_MODE=true` i privremena baza;
  - 1440 i 375 px, obje teme, tipkovnica;
  - ladica s otvorenim dijalogom Moje postavke.

## Ostavljeno graditelju

- Točna oznaka i CSS trake uređivanja i jantarne trake.
- Ikona zupčanika.
- Kako stranica Uređaji saznaje za promjenu pogleda iz dijaloga.
- Gdje živi JS za Moje postavke: novi `shared/mySettings.js` ili proširenje `sidebar.js`.
- Kako se `IoTDashboardSettings` pojednostavljuje kad otpadnu ulazi izvan administracije.
