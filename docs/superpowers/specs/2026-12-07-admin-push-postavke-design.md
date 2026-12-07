# Admin: postavke obavijesti po korisniku (kratki dizajn)

Nadovezuje se na [FCM push alarmi](2026-12-04-fcm-push-alarmi-design.md).

## Namjera

Danas se filtar obavijesti (uključeno, sustavi, "prioritet do N", povrat u normalu)
postavlja samo u Android aplikaciji, za vlastiti račun. Admin na stranici **Admin →
Telefoni s obavijestima** vidi telefone i može ih samo ukloniti. Cilj je da admin s
weba za svakog korisnika može napraviti sve što korisnik može u mobilnom dijalogu,
bez da ima korisnikov telefon u ruci.

## Odluke korisnika

- Admin i korisnik mijenjaju **isti** filtar (jedan po korisniku, kao danas).
  Vrijedi zadnje spremanje; nema zaključavanja ni oznake "postavio admin".
- Pristup **A**: zasebne admin rute pod `/api/admin/push/…` i obrazac na admin
  stranici. Ruta koju koristi mobitel ostaje netaknuta.

## Pristupi koji su razmatrani

- **A. Admin API + obrazac na admin stranici (odabrano).** Ovlast provjerava
  postojeći `/api/admin` gate; korisničke rute se ne mijenjaju.
- **B. Parametar `username` na `/api/push/settings`.** Manje koda, ali provjera
  ovlasti ulazi u korisničku rutu i jedna greška otvara tuđe postavke.
- **C. Isti dijalog s mobitela na admin stranici.** Najviše prerade: dijalog je vezan
  uz glavnu stranicu i trenutnog korisnika.

## Dizajn

**API** (sve iza postojećeg admin gatea):

- `GET /api/admin/push/devices` vraća uz `devices` i `configured`, `types` (isti
  popis sustava s kontrolera kao mobilni dijalog) i `filters`: filtar za svakog
  korisnika koji ima barem jedan telefon.
- `POST /api/admin/push/settings` `{ username, enabled, types, maxPriority, notifyNormal }`
  sprema filtar tog korisnika. Nepostojeći korisnik → 404. Provjera polja je ista
  funkcija koju koristi `/api/push/settings` (izdvojena, ne kopirana), uključujući
  pravilo da sustavi koje je *taj* korisnik već spremio ostaju valjani.
- `POST /api/admin/push/test` `{ username }` šalje probnu obavijest tom korisniku
  (postojeći `dispatcher.sendTest(username)`), odgovor kao na mobitelu
  ("Poslano na X od Y telefona").
- Bez push pohrane (demo način) sve tri rute vraćaju 503 `PUSH_NOT_CONFIGURED`.
  Bez FCM ključa popis i postavke rade (`configured: false`), a samo ruta za
  probnu obavijest vraća 503, kao korisničke rute.

**Admin stranica** (`adminSystem.js`, sekcija `#push`): za svakog korisnika s
telefonom, kao danas, naslov i popis telefona s **Ukloni**, plus zatvoren
`<details>` "Postavke obavijesti" s istim poljima kao mobilni dijalog (Uključeno,
Svi sustavi / pojedini sustavi, prioritet do N, povrat u normalu), **Spremi** i
**Pošalji probnu obavijest**, te statusna poruka po korisniku. Isti tekstovi i
ponašanje "Svi sustavi" kao u `pushSettings.js`. Prati `docs/ui-style-guide.md`.

**Dokumentacija:** odlomak u `dashboard/README.md` (odjeljak o obavijestima) da admin
može mijenjati filtar svakog korisnika i da vrijedi zadnje spremanje.

## Izvan opsega

- Korisnici bez registriranog telefona (filtar bez telefona nema učinka).
- Zaključavanje postavki, povijest promjena, uživo osvježavanje otvorenog dijaloga na
  mobitelu kad admin spremi (dijalog učita stanje pri otvaranju).
- Postavke po telefonu.

## Prepušteno izvođaču

- Raspored obrasca unutar `<details>` i dijeljenje malih pomoćnih funkcija.
- Treba li admin push rute izuzeti iz brojanja "promjena konfiguracije" u admin gateu
  (kao `/system`): filtar nije konfiguracija dashboarda, pa je izuzimanje razumno.
