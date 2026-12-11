# 1Home monitor: servis s web sučeljem

Datum: 2026-12-11. Nadograđuje alat `tools/1home-monitor` (commit `3361275`, grana `feat/1home-monitor`).

## Zašto

Cilj je proizvod koji kontinuirano prati mnogo stanova s 1Home KNX serverima (primjer: 70). Skripta `status.py` već provjerava jesu li serveri i njihovi uređaji online. Vlasnik ju je pokrenuo na pravim serverima i radi. Sljedeći korak je mali samostalni servis:
- sam svakih sat vremena provjeri sve konekcije,
- rezultate pregledno pokazuje na web stranici,
- iz stranice se može ručno pokrenuti provjera svih konekcija ili jedne,
- iz stranice se dodaju i uređuju konekcije.

Za sad radi lokalno. Kasnije ide na Google Cloud, a tada dobiva i login.

## Ciljevi

- Jedan Docker kontejner, potpuno odvojen od dashboarda, middlewarea i ostatka repoa: vlastiti Dockerfile i vlastiti compose.
- Automatska provjera svih konekcija svakih `MONITOR_INTERVAL_S` sekundi (zadano 3600).
- Ručno: „Provjeri sve” i „Provjeri” za jednu konekciju.
- Konekcije se dodaju, preimenuju i brišu, a URL ili ključ zamjenjuju, sve iz sučelja.
- Prikaz po konekciji:
  - status: ONLINE/OK, DEGRADED ili OFFLINE,
  - uređaji online/ukupno,
  - KNX gatewayi,
  - imena offline uređaja,
  - vrijeme zadnje provjere,
  - zadnjih 24 rezultata kao obojeni kvadratići.
- Detalji konekcije: povijest rezultata i cijeli `system_overview` zadnje uspješne provjere, s listom `problems`.
- Povijest se čuva 30 dana.

## Ne-ciljevi (prva verzija)

- Login i korisnici. Dolazi prije izlaganja na internet.
- Obavijesti (mail, push, webhook).
- Grafovi i statistika.
- Deploy na Google Cloud. Dizajn ga samo ne smije otežati (vidi Ograničenja).
- Bilo kakvo upravljanje uređajima.
- Prepoznavanje duplih konekcija (isti URL dvaput).
- Uvoz konekcija iz `servers.json` ili druge datoteke. Konekcije se za sad upisuju ručno kroz sučelje (odluka vlasnika). Uvoz se dodaje kad broj stanova to zatraži.

## Anti-ciljevi (neuspjeh i kad tehnički radi)

- URL ili API ključ spremljene konekcije može se pročitati na bilo koji način:
  - u sučelju,
  - u odgovoru API-ja,
  - u logu,
  - u poruci greške,
  - u bazi kao čitljiv tekst.

  Ovo je strogi zahtjev vlasnika. Vrijedi i za URL, ne samo za ključ.
- Servis pošalje naredbu u stan. Ključ za A403 može upravljati uređajima (`device_control`).
- Jedan spori ili mrtvi server zaustavi ili znatno uspori provjeru ostalih.
- Servis bez logina je dostupan s mreže.

## Ograničenja i činjenice

- Logika provjere postoji u `tools/1home-monitor/status.py`:
  - `fetch_overview` spaja se MCP-om (streamable HTTP), šalje `Authorization: Bearer <token>` ako je token zadan i zove `system_overview`,
  - `summarize` iz odgovora vadi ono što treba za izvještaj,
  - `check` hvata sve greške kao offline i raspakirava ExceptionGroup,
  - timeout je 20 s.

  Servis ih koristi, ne prepisuje.
- Paket `mcp` (≥2.3, <3) već sa sobom donosi `starlette`, `uvicorn` i `cryptography` (preko `pyjwt[crypto]`). Ne trebaju nove ovisnosti. Ako se neka ipak doda, upisuje se izričito u `requirements.txt`.
- Oblik `system_overview` vidi se u `test_status.py`. Uzorak je napravljen prema pravom odgovoru za B503.
- Na Cloud Runu kontejner se gasi kad nema prometa, a lokalni disk nije trajan. Zato:
  - automatska provjera se svodi na isti API poziv kao „Provjeri sve”, pa ga kasnije može okidati Cloud Scheduler,
  - pristup bazi je u jednom modulu, da se kasnije može zamijeniti (Cloud SQL) ili servis ide na VM s diskom.

## Pristupi

- **A) Python servis oko postojećeg `status.py`.** Starlette, SQLite, petlja unutar procesa, jedna HTML stranica s malo JavaScripta. **Izabrano.** Provjerena logika ostaje, a ovisnosti su već tu.
- **B) Node/Express kao dashboard.** Logiku bi trebalo prepisati u JS. Odbačeno: baca se skripta koja upravo radi na pravim serverima.
- **C) Gotov alat za nadzor (npr. Uptime Kuma).** Odbačeno: ne govori MCP i ne zna broj offline uređaja, a dodavanje konekcija svejedno bismo radili sami.

## Dizajn

### Smještaj

Sve ostaje u `tools/1home-monitor/`:
- `status.py` ostaje CLI alat i izvor funkcija za provjeru,
- novi kod u nekoliko modula: web/API, pohrana, raspored provjera,
- statična stranica,
- `Dockerfile`,
- `docker-compose.yml`, samo za ovaj servis.

### Pohrana (SQLite na volumenu, put iz `MONITOR_DB_FILE`)

- **connections:**
  - `id`,
  - `name`,
  - `secret` (šifrirani JSON `{url, token}`),
  - `created_at`, `updated_at`.
- **checks:**
  - `id`, `connection_id`,
  - `started_at`, `finished_at`,
  - `status` (`ok` | `degraded` | `offline`),
  - `online`, `total`,
  - `knx` (JSON),
  - `offline_devices` (JSON),
  - `error` (tekst),
  - `overview` (JSON, samo za uspješne).

Brisanje konekcije briše i njene rezultate. Rezultate starije od 30 dana briše servis nakon svake pune provjere.

### Tajne

- URL i token šifriraju se zajedno (Fernet iz `cryptography`). Ključ je u env varijabli `MONITOR_SECRET_KEY`.
- Bez te varijable servis se odbija pokrenuti i ispiše kako generirati ključ.
- Gubitak ključa znači da se konekcije moraju ponovno upisati. Ovo ide u README.
- Dešifrira se samo u trenutku provjere. Rezultat dešifriranja ne prolazi kroz nijedan API odgovor ni log.
- Poruka greške sprema se kao `ImeIznimke: poruka`, kao u `check`. Prije spremanja iz nje se izbacuju podaci konekcije i zamjenjuju s `***`: cijeli URL, host (i `host:port`), put i token. Razlog: httpx i DNS greške znaju sadržavati samo host ili normaliziran URL. (Odluka graditelja nakon recenzije.)
- Isto maskiranje prolazi i kroz cijeli `system_overview` JSON prije spremanja. Ne znamo sigurno da odgovor nikad ne sadrži host. (Odluka graditelja nakon recenzije.)
- Zaštita od drugih web stranica u istom pregledniku: API odbija zahtjeve kojima `Host` nije adresa servisa (zaštita od DNS rebindinga) i one koji mijenjaju stanje (POST, PATCH, DELETE), a imaju strani `Origin`. Bez logina, inače bi bilo koja otvorena stranica mogla slati zahtjeve na `localhost`. Dopušteni hostovi zadaju se kroz `MONITOR_ALLOWED_HOSTS` (zadano `127.0.0.1:<port>,localhost:<port>`). (Odluka graditelja nakon recenzije.)

### Samo čitanje

- Jedini alat koji servis smije pozvati je `system_overview`.
- Ime alata je konstanta u kodu, ne dolazi iz zahtjeva ni konfiguracije.
- Test potvrđuje da nijedan put kroz servis ne poziva drugi alat.

### Provjere

- Jedna funkcija „provjeri konekcije X” koristi `check` iz `status.py`.
  - Paralelno je najviše `MONITOR_CONCURRENCY` (zadano 10) provjera.
  - Ista konekcija se ne provjerava dvaput istovremeno. Ako je provjera već u tijeku, novi zahtjev za nju se preskače.
- Petlja unutar procesa okida punu provjeru:
  - pri startu,
  - zatim svakih `MONITOR_INTERVAL_S`.
  - `MONITOR_INTERVAL_S=0` gasi petlju, za kasniji Cloud Scheduler.
- Ručne provjere odmah vraćaju odgovor („pokrenuto”). Stranica osvježava stanje dok provjera ne završi.

### API (JSON)

| Metoda i put | Što radi |
| --- | --- |
| `GET /api/connections` | Lista konekcija sa zadnjim rezultatom i zadnjih 24 statusa. Bez URL-a i tokena. |
| `POST /api/connections` | Nova konekcija `{name, url, token?}`. `url` mora biti `http(s)`. Vraća samo `id` i `name`. |
| `PATCH /api/connections/{id}` | `{name?, url?, token?}`. Mijenja se samo poslano. Polje koje nedostaje ili je prazno znači „ne mijenjaj”. Promjena URL-a traži i novi ključ (ako konekcija ima ključ), inače bi se spremljeni ključ mogao poslati na tuđi server. Brisanje tokena nije podržano u prvoj verziji. |
| `DELETE /api/connections/{id}` | Briše konekciju i njenu povijest. |
| `GET /api/connections/{id}/checks` | Povijest rezultata, najnovije prvo. |
| `POST /api/check` | Provjeri sve. |
| `POST /api/connections/{id}/check` | Provjeri jednu. |
| `GET /api/status` | Je li provjera u tijeku, zadnja puna provjera, sljedeća po rasporedu. |

Nijedan odgovor nema polja `url`, `token` ni `secret`. Test to provjerava za svaku rutu.

### Sučelje

Jedna stranica:
- **Zaglavlje:** vrijeme zadnje i sljedeće pune provjere, gumbi „Provjeri sve” i „+ Dodaj”.
- **Red po konekciji:**
  - obojena točka i status,
  - uređaji online/ukupno,
  - KNX,
  - vrijeme,
  - kvadratići zadnjih 24 rezultata,
  - „Provjeri” i izbornik `⋯` (Uredi, Obriši).
- **Offline uređaji:** ispod reda.
- **Greška offline konekcije:** u redu.
- **Klik na red:** otvara detalje (povijest i `problems` iz zadnjeg overviewa).
- **Dodaj i Uredi:**
  - polja za URL i ključ uvijek su prazna,
  - kod uređivanja prazno polje znači „ne mijenjaj”,
  - ključ se ne može izbrisati s ovog obrasca (shortcut, dovoljno za prvu verziju).
- **Brisanje:** traži potvrdu.
- **Tekst:** hrvatski.

Skica:

```
1Home Monitor     zadnja puna provjera 14:00 · sljedeća 15:00   [Provjeri sve] [+ Dodaj]
● A403  ONLINE    37/37 uređaja  KNX TP=connected  14:00  ▪▪▪▪▪▪▪▪  [Provjeri] [⋯]
● B503  DEGRADED  37/39 uređaja  KNX TP=connected  14:00  ▪▪▪▪▪▪▪▪  [Provjeri] [⋯]
        offline: 18a Move 1, 18b Move 1
● C101  OFFLINE   ConnectError: All connection attempts failed  14:00  ▪▪▪▪  [Provjeri] [⋯]
```

### Docker

- Slika na `python:3.12-slim` (ili novijem), instalira `requirements.txt`.
- Radi kao korisnik bez roota.
- Baza je na imenovanom volumenu.
- Compose mapira port samo na `127.0.0.1`, jer nema logina.
- `MONITOR_SECRET_KEY` dolazi iz `.env` (ignoriran), a primjer je u `.env.example`.

### Testovi

Postojeći `unittest` stil i postojeći testovi `summarize` ostaju. Novi pokrivaju:
- šifriranje: u bazi nema URL-a ni tokena kao teksta,
- da nijedan API odgovor nema URL ni token,
- maskiranje URL-a, hosta i tokena u porukama greške i u spremljenom overviewu,
- odbijanje stranog `Host` i `Origin`,
- da se poziva samo `system_overview`,
- dodavanje, uređivanje i brisanje konekcije,
- spremanje rezultata i čišćenje starijih od 30 dana,
- preskakanje provjere koja je već u tijeku.

Provjere se testiraju s lažnim MCP serverom ili zamjenom `fetch_overview`, nikad s pravim stanovima.

## Prepušteno graditelju

- `check()` u `status.py` danas vraća samo sažetak, ne cijeli overview, a kao oznaku koristi `url` ako nema imena. Treba ga malo izmijeniti da vraća i overview, a da oznaka ne bude URL. CLI se pritom ne smije ponašati drukčije.

- Podjela na module i imena datoteka.
- Izgled stranice, prema duhu `docs/ui-style-guide.md`. Stil se ne dijeli s dashboardom.
- Točan port. Prijedlog: 3010.
- Način osvježavanja stranice (polling svakih nekoliko sekundi dok traje provjera je dovoljan).
- Dopuna README-a (pokretanje servisa, generiranje ključa, upozorenje o gubitku ključa).
