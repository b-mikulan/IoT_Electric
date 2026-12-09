# Bočna navigacija i čišćenje glavne stranice

Datum: 2026-12-09. Mockup: https://claude.ai/artifact/8NpqdXcJmYbnLohqsTJze6 (artboard "Desktop – bočna navigacija").

## Zašto

Glavna stranica je pretrpana: zaglavlje ima do devet gumba (Admin, Odjava, Trendovi i alarmi, Pauziraj, Postavke, Uredi prikaz, Pronađi nove objekte, izbornik aplikacije), a iznad kartica stoje pretraga, vrsta uređaja, Kartice/Pločice, Prostorije, Odaberi uređaje, panel "Kat i prostorija" i osvježavanje kata/prostorije. Cilj je bolji pregled: kretanje između stranica i po zgradi ide u bočni izbornik, a glavna stranica pokazuje uređaje.

Korisnik (vlasnik projekta) najčešće koristi kat i prostoriju za snalaženje među uređajima te ulaz u administraciju. "Postavke" danas nisu postavke korisnika nego globalno osvježavanje i prečaci na admin alate; postavke trebaju biti korisnikove.

## Ciljevi

- Bočni izbornik na svim prijavljenim stranicama: glavna (`/`), tehnički prikaz, trendovi, prijenos postavki, administracija.
- Na glavnoj stranici svi uređaji ostaju na jednoj stranici, redom po katu i prostoriji. Katovi u izborniku su prečaci koji skaču na naslov kata, a ne filteri.
- Iznad kartica ostaje samo pretraga.
- "Moje postavke" po pregledniku: tema, Kartice/Pločice, obavijesti (faza 2).
- Globalne postavke osvježavanja i admin alati odlaze s glavne stranice u administraciju (faza 2).

## Ne-ciljevi

- Spremanje korisničkih postavki uz račun na serveru (prva verzija pamti po pregledniku, `localStorage`).
- Prepisivanje u aplikaciju s jednom stranicom, framework ili build korak.
- Razdvajanje admin stranice na više stranica: admin stavke vode na postojeća sidra.
- Isticanje kata dok se skrola (scroll spy).
- Promjene u nativnom kodu mobilne aplikacije (Android): web stranice u njoj dobivaju istu ladicu kao mobilni preglednik.

## Anti-ciljevi (neuspjeh i kad tehnički radi)

- Uređaji koji nestaju ili su "zaključani" iza odabira kata ili prostorije.
- Gubitak postojećih provjera: dozvole po prostoriji, `readOnly`, provjere naredbi, demo oznake, osvježavanje po opsegu.
- Izbornik koji se pojavi tek nakon učitavanja skripte pa sadržaj poskoči.
- Admin stavke vidljive običnom korisniku.

## Ograničenja

- Stil prema `docs/ui-style-guide.md`: samo tokeni, plava samo za radnju, rečenični stil, bez velikih slova u oznakama, fokus vidljiv, 375 px bez horizontalnog pomicanja, `prefers-reduced-motion`.
- CSP `default-src 'self'`: bez inline skripti i vanjskih fontova.
- Kartice se učitavaju progresivno po 24 (`CARD_BATCH_SIZE` u `deviceCards.js`); naslov kata ne mora postojati u DOM-u kad se klikne prečac.
- Naslovi kata postoje samo kad prikazani skup obuhvaća više od jednog kata (`headingLayout`).
- Običan korisnik koristi trendove, alarme i tehnički prikaz; `/admin` mu je zabranjen, a stranica prijenosa se učita, ali njeni API pozivi vraćaju 403. Faza 1 samo skriva poveznice; pristup na serveru se ne mijenja.
- Brojač alarma danas se dohvaća samo za admina i samo na glavnoj stranici (`startAlarmChecks`).
- Unutar mobilne aplikacije `theme.js` postavlja `data-app="mobile"` i strelicu natrag na početni ekran aplikacije.

## Pristupi

1. **Zajednički dio stranice koji umeće server (odabrano).** Novi `public/partials/sidebar.html` umeće se mehanizmom `{{> ...}}` iz `lib/http/pageTemplates.js`; `composedPages` u `staticAssets.js` proširuje se na `trends.html` i `transfer.html`, a `adminPage.js` umeće isti partial. Mala skripta `shared/sidebar.js` vodi sklapanje, aktivnu stavku, skrivanje admin grupe i lampicu alarma. Izbornik je u HTML-u od prvog iscrtavanja. Cijena: diraju se zaglavlja i CSS pet stranica.
2. **Izbornik koji slaže JavaScript** (kao prekidač teme iz `theme.js`). Bez promjena na serveru, ali sadržaj poskoči pri svakom učitavanju i nema navigacije bez JavaScripta. Odbačeno.
3. **Jedna stranica s klijentskim usmjeravanjem.** Najglađi prijelazi, ali prepisivanje svega i protivno pravilu "bez frameworka". Odbačeno.

Vlasnik je odabrao pristup 1 i podjelu u dvije faze, svaku u svom PR-u.

## Dizajn: faza 1 (izbornik i čišćenje glavne stranice)

### Raspored

- Stranica postaje red: izbornik lijevo (264 px, sklopljen 72 px), sadržaj desno. Izbornik nije `position: sticky` ni `100vh` po mockupu; *poziv graditelja*: smije biti sticky na desktopu ako ostaje upotrebljiv kad je viši od prozora (vlastiti scroll).
- Brand (`.brand`) seli iz zaglavlja na vrh izbornika.
- Gornja traka ostaje na svakoj stranici: naslov, opis, statusni redak i radnje stranice, s donjim rubom veze od 3 px kao danas.
- *Moj prijedlog, odobren mockupom*: izbornik je antracitni (`--anthracite`), gornja traka svijetla (`--surface`). Iznimke za tekst i lampice na tamnom zaglavlju prelaze na izbornik. Dark tema dolazi iz postojećih tokena.

### Sadržaj izbornika

| Grupa | Stavka | Cilj | Tko vidi |
| --- | --- | --- | --- |
| Zgrada | Uređaji | `/` | svi |
| | (katovi, samo na glavnoj stranici) | skok na naslov kata | svi |
| | Tehnički prikaz | `/technical.html` | svi |
| Uvid | Trendovi | `/trends.html` | svi |
| | Alarmi | `/trends.html#alarmi` | svi |
| Administracija | Korisnici i prava | `/admin#users` | admin |
| | Obavijesti | `/admin#push` | admin |
| | Sustav | `/admin#system` | admin |
| | Organizacija zgrade | `/admin#organization` | admin |
| | Skeniranje zgrade | `/admin#catalog` | admin |
| | Prijenos postavki | `/transfer.html` | admin |

- Nazivi grupa: rečenični stil, `--fs-xs`, težina 600, `--muted` (na antracitu sporedna bijela iz iznimki).
- Aktivna stavka: `aria-current="page"`, pozadina odabira i traka od 3 px u boji radnje.
- Admin grupa je u HTML-u skrivena (`hidden`) i otkriva se kad `/api/config` vrati `isAdmin: true`, kao danas `#admin-link`. Na admin stranici je uvijek vidljiva (stranica je već samo za admina).
- Alarmi: lampica i broj samo na glavnoj stranici i samo za admina, iz postojećeg `startAlarmChecks` (isti broj i isto značenje kao današnji `#alarm-indicator`, bez riječi "aktivna", jer upit ne jamči samo aktivne alarme). Ostale stranice, uključujući admin, ne dobivaju novi upit prema kontroleru. Običan korisnik nema brojač, kao danas. Postojeći `#alarm-indicator` u zaglavlju se uklanja jer ga zamjenjuje stavka. *Moj poziv.*
- Podnožje: korisnik i uloga, Odjava (POST forma na `/logout`), prekidač teme. `theme.js` stavlja prekidač u podnožje izbornika umjesto u `.page-header-actions`; na prijavi ostaje kao danas. *Poziv graditelja*: ako `/api/config` ne daje korisničko ime, prikaži samo ulogu; ne dodaj novi API samo zbog toga u fazi 1.
- Sklapanje: gumb uz brand, `aria-expanded`, `aria-label` "Sakrij izbornik"/"Prikaži izbornik". Stanje u `localStorage` (`iotElectric.dashboard.sidebar`), s radom i kad pohrana nije dostupna. Sklopljene stavke imaju `aria-label` i `title` s nazivom.

### Katovi kao prečaci

- Popis katova puni `deviceCards.js` (već zna katove, redoslijed i "Bez prostorije" / "Kat nije određen") preko malog sučelja prema izborniku; izbornik ga ne računa sam.
- Prikazuje se samo kad postoji više od jednog kata. Uz kat stoji broj uređaja. U sklopljenom izborniku se ne prikazuje.
- Klik: ako je pretraga aktivna, briše se (uz poruku u postojećem `aria-live` području) da kat sigurno bude u popisu; podiže se `displayLimit` tako da je prvi uređaj tog kata prikazan; zatim se naslov kata skrola u pogled (`scroll-margin-top`, bez animacije uz smanjeno kretanje) i dobiva fokus (`tabindex="-1"`).
- Sklopljene prostorije ostaju sklopljene; skok vodi na naslov kata, koji je uvijek prikazan.
- Prostorije kao prečaci nisu u fazi 1 (vlasnik će usporediti; mockup ima tweak za oboje).

### Glavna stranica

Uklanja se iz zaglavlja: Admin, Odjava (sele u izbornik), Trendovi i alarmi (stavke u izborniku), `#alarm-indicator`, prečaci `#visibility-open` i `#discovery-open` (isti su prečaci u dijalogu Postavke). Ostaju: Pauziraj i Postavke (za korisnike s upravljanjem, kao danas, do faze 2). `.app-menu` se uklanja (vidi Mobitel i mobilna aplikacija).

Iznad kartica:

- ostaje pretraga;
- uklanja se filter "Vrsta uređaja" (pretraga pokriva naziv, prostoriju i putanju);
- uklanja se panel "Kat i prostorija" i gumbi filtera kata i prostorije (zamjenjuju ih prečaci i naslovi);
- Kartice/Pločice ostaje do faze 2;
- Prostorije i Odaberi uređaje ostaju za admina do faze 2.

Osvježavanje po opsegu: gumbi "Osvježi kat"/"Osvježi prostoriju" ovise o odabranom filteru, pa se zamjenjuju malim gumbom s ikonom ↻ uz naslov kata i uz naslov prostorije (`aria-label` "Osvježi kat Prizemlje" i sl.). Da gumb uvijek ima gdje stajati, naslovi kata i prostorije prikazuju se uvijek kad uređaji imaju kat ili prostoriju, i kad je u prikazu samo jedan kat ili jedna prostorija (promjena u `headingLayout`). Opsezi ostaju kao danas: "Bez prostorije" osvježava `{scope: "room", id: null}`, "Kat nije određen" `{scope: "floor", id: null}`. *Moj poziv.* Ponašanje i ograničenja ostaju (`onRefresh` može biti nedefiniran za `readOnly` u demo načinu, status ide u postojeći `dc-scope-status`). Zajednički raspored provjera (polling, scoped refresh, readback) se ne mijenja.

### Mobitel i mobilna aplikacija

- Ispod 760 px (postojeća granica) izbornik je ladica: gumb s ikonom izbornika u gornjoj traci (`aria-label` "Otvori izbornik", `aria-expanded`), ladica preko sadržaja s `--backdrop`, zatvara se na Esc, klik na pozadinu i odabir stavke; fokus ide u ladicu i vraća se na gumb.
- Unutar mobilne aplikacije (`data-app="mobile"`) radi ista ladica (odluka vlasnika), na svih pet stranica, pa aplikacija ne gubi poveznice koje faza 1 miče sa zaglavlja (i stranica alarma otvorena iz obavijesti ima put natrag na uređaje). Strelica natrag na početni ekran aplikacije ostaje na početku gornje trake; `theme.js` je danas stavlja u `.page-header .brand`, pa se prilagođava jer brand seli u izbornik. `.app-menu` u `index.html` postaje suvišan: Odjava je u podnožju izbornika, a `#push-open` ("Obavijesti") seli u podnožje izbornika i prikazuje se samo gdje radi i danas (glavna stranica u aplikaciji).

### Ostale stranice

Tehnički prikaz, trendovi, prijenos i admin dobivaju izbornik; gumbi "Natrag na uređaje", "Vrijednosti uživo", "Natrag na dashboard" i admin `admin-section-nav` postaju suvišni i uklanjaju se. Admin "Odjava" seli u podnožje izbornika.

### Dokumentacija i testovi

- `docs/ui-style-guide.md`: odjeljak "Zaglavlje stranice" prepisati (brand u izborniku, svijetla gornja traka, izbornik, ladica na mobitelu); novi odjeljak "Bočni izbornik". Ako se dodaju tokeni (npr. širine izbornika), dodati ih u `:root` i oba tamna bloka i, za nove parove boja, u `theme.test.js`.
- `dashboard/README.md`: opis navigacije i uklonjenih filtera.
- Testovi: postojeći koji traže uklonjene elemente (`dc-type-filter`, `dc-room-panel`, `dc-refresh-floor`, gumbi u zaglavlju) mijenjaju se; novi pokrivaju umetanje partiala na svih pet stranica, skrivanje admin grupe za korisnika, skok na kat izvan prvih 24 kartice i osvježavanje kata iz naslova. Prije promjene natpisa pretražiti `dashboard/public/` i `dashboard/test/`.
- Provjera prema "Provjera prije commita" iz style guidea: `DEMO_MODE=true`, privremena baza, 1440 i 375 px, obje teme, tipkovnica.

## Dizajn: faza 2 (moje postavke i admin postavke)

Kratko; detalji se potvrđuju na početku faze 2.

- **Moje postavke** (stavka u podnožju izbornika, otvara dijalog): tema, Kartice/Pločice, obavijesti na mobitelu (postojeći dijalog `#push-open`). Sve po pregledniku, postojeći ključevi `localStorage`.
- **Postavke stranice** nestaju s glavne stranice zajedno s Pauziraj: admin ih već otvara iz `/admin#system` ("Postavke osvježavanja"). Status pauze ostaje vidljiv kao jantarni rub gornje trake. Prečaci u tom dijalogu ("Organizacija i prikaz") se uklanjaju ili preusmjeravaju.
- **Prostorije, Odaberi uređaje, Vidljivost pointova, Dodaj pointove**: odlaze s vrha glavne stranice. Kako ih admin otvara (npr. jedan gumb "Uredi raspored" koji uključuje način uređivanja na glavnoj stranici) odlučuje se na početku faze 2.

## Ostavljeno graditelju

- Točni CSS i struktura partiala; tokeni za širine i boje izbornika.
- Kako `deviceCards.js` izlaže katove izborniku (događaj ili povratni poziv) i kako se `displayLimit` podiže za skok.
- Sticky izbornik na desktopu (vidi Raspored).
- Prikaz korisničkog imena ako je već dostupno.
