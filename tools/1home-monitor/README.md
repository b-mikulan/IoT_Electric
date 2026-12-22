# 1Home monitor

Provjera statusa 1Home servera (KNX) preko njihovog MCP endpointa. Za svaki
server iz liste poziva `system_overview` i ispisuje:

- `ONLINE` / `OFFLINE`: je li server dostupan (offline = nedostupan, timeout
  od 20 s ili odbijen ključ),
- `OK` / `DEGRADED`: jesu li svi uređaji online,
- broj uređaja online, stanje KNX gatewaya i imena offline uređaja.

Serveri se provjeravaju paralelno. Izlazni kod je `1` ako je bilo što offline,
pa se skripta može pokretati iz crona ili Cloud Schedulera.

Skripta samo čita. Ne šalje naredbe uređajima.

## Instalacija

Iz mape `tools/1home-monitor`:

```
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
```

## Konfiguracija

Kopiraj `servers.example.json` u `servers.json` i upiši MCP URL i API ključ
svakog servera. Ključ se šalje kao `Authorization: Bearer <ključ>`.
`servers.json` sadrži ključeve i ignoriran je u gitu.

## Pokretanje

```
.venv\Scripts\python status.py servers.json
```

Primjer ispisa:

```
[ONLINE ] B503 (B503) - DEGRADED - devices 37/39 online, KNX TP=connected
            offline: 18a Move 1
            offline: 18b Move 1
[OFFLINE] A403: ConnectError: All connection attempts failed
```

## Servis s web stranicom

Isti pregled kao mali samostalni servis: svakih sat vremena provjeri sve
konekcije i rezultate prikazuje na stranici `http://127.0.0.1:3010`. Na
stranici se može:

- pokrenuti provjera svih konekcija ili samo jedne,
- dodati, preimenovati i obrisati konekciju,
- zamijeniti URL ili ključ konekcije,
- klikom na stan otvoriti njegove detalje iz zadnjeg uspješnog pregleda:
  verziju 1Home OS-a, model, od kada server radi, automatizacije i scene s
  brojem pokretanja i grešaka u 24 sata prije tog pregleda te probleme.
  Uz uređaje istog naziva prikazuje se početak njihova ID-a. Ako zadnja
  provjera nije uspjela, uz vrijeme spremljenog pregleda stoji upozorenje.
  Kad server prijavi da nema uređaja, stariji pregled više se ne prikazuje.
  Gumb „Povijest provjera” otvara do 100 zadnjih provjera.
- prebaciti stranicu u svijetlu ili tamnu temu ili pratiti sustav (izbor se pamti u pregledniku),
- označiti stan obojenim tagovima (npr. „naš router”, „program ažuriran”) i
  filtrirati po njima.

**Tagovi.** Gumb „Tagovi” u retku stana otvara popis spremljenih tagova s
kvačicama i polje za novi tag (naziv 1–30 znakova, bilo koja boja). Novi tag
se spremi i dalje se samo odabire. Gumb „Tagovi” u zaglavlju služi za
dodavanje, preimenovanje, promjenu boje i brisanje (briše se sa svih stanova). Klik na tag
u traci filtera prikazuje stanove koji ga imaju (✓), drugi klik one koji ga
nemaju (✗), treći ga isključuje; više tagova mora vrijediti istovremeno.
Filter se ne pamti nakon osvježavanja stranice.

Račun `pregled` uz to ima filter po statusu (ONLINE, DEGRADED, OFFLINE, BEZ
UREĐAJA) i gumb za redoslijed po nazivu (A–Z ili Z–A). Više odabranih statusa
prikazuje stanove s bilo kojim od njih, a filter tagova vrijedi uz to.

Stan u kojem još nema uređaja prikazuje se kao **BEZ UREĐAJA** (sivo), a ne
OFFLINE: 1Home server tada vrati grešku `byIntegration ... "null"` ili
`byType ... "null"`, ili javi nula uređaja. Naredbeni redak takav stan ispisuje
kao `[ONLINE ] A407 - BEZ UREĐAJA` i ne računa ga kao grešku. Stan je ONLINE samo
ako su svi uređaji online i nijedan nije prijavljen kao offline. Odgovor bez
broja ili stanja uređaja bilježi se kao OFFLINE s porukom
„Nepotpun ili proturječan odgovor servera”.

URL i ključ se nakon spremanja više ne mogu pročitati, ni na stranici ni kroz
API. U bazi su šifrirani, a iz poruka grešaka se maskiraju (`***`). Kod
promjene URL-a treba upisati i ključ, da se spremljeni ključ ne može poslati
na drugi server. Servis
poziva samo `system_overview` i nikad ne šalje naredbe uređajima. Povijest se
čuva 30 dana. Stvarna promjena URL-a ili ključa (ne ponovni unos istog) briše povijest tog stana (pripadala je
starom serveru) i odmah pokreće novu provjeru, i kad je stara još u tijeku.

### Ključ za šifriranje

Samo pri novoj instalaciji kopiraj `.env.example` u `.env` i upiši `MONITOR_SECRET_KEY`. Ključ se
generira ovom naredbom:

```
.venv\Scripts\python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

**Ako se ključ izgubi ili promijeni, spremljene konekcije se više ne mogu
dešifrirati: na stranici su OFFLINE s porukom o ključu i treba ih obrisati i
dodati ponovno.** `.env` je ignoriran u gitu.

### Pokretanje u Dockeru

Iz mape `tools/1home-monitor` pokreni jedan kontejner za monitor i prijavu.
Za javni pristup najprije uključi [HTTPS na VM-u](#javni-https-na-vm-u).

```bash
docker compose up -d --build
```

Otvori `http://localhost:3010` na računalu s Dockerom ili kroz SSH tunel do VM-a.
Prvi put postavi dvije različite lozinke od najmanje 15 znakova, pa se prijavi.
Obrazac za postavljanje računa dostupan je samo lokalno dok nema računa.
Za daljnje nadogradnje dovoljno je ponoviti istu Compose naredbu.

| Račun | Ovlasti |
| --- | --- |
| `status` | Vanjski pristup dostupnosti svih stanova, odabranim tagovima i dvama podacima o mreži. Može pokrenuti provjeru jednog ili svih stanova i filtrirati popis. |
| `pregled` | Vidi sve stanove, probleme, povijest i tagove, filtrira i pokreće provjeru jednog ili svih stanova. |
| Osobni administrator | Vidi detalje, pokreće provjere, upravlja konekcijama, mrežnim podacima, tagovima i računom `status`. |
| `admin` | Glavni administrator ima sve navedene ovlasti i jedini upravlja drugim administratorima. |

**Provjeri sve** uključuje i stanove skrivene filtrom. Rezultati se spremaju
u povijest. Svi uključeni računi mogu se prijaviti lokalno i preko javnog HTTPS-a.
Sesija istječe nakon 8 sati, pri odjavi ili pri restartu. Monitor u SQLite
sprema samo sol i scrypt sažetak lozinke. Prijava je obavezna i za API s
podacima i provjerama. Za izmjene se provjerava i zaglavlje `Origin`.

Pri nadogradnji ostavi isti direktorij, Compose projekt, volumen `monitor-data`
i ključ u `.env`. Monitor dodaje tablicu za račune u postojeću bazu.
Nemoj pokretati `docker compose down -v` jer se time briše i baza.

### Osobni administratori

1. Kao `admin` otvori **Računi → Dodaj administratora**. Upiši korisničko ime
   (3–32 znaka) i potvrdi radnju vlastitom lozinkom. Imena `admin`, `pregled`
   i `status` su rezervirana.
2. Kopiraj privremenu lozinku dok je prikazana i predaj je korisniku sigurnim
   kanalom. Vrijedi 24 sata. Monitor čuva samo sol, sažetak i rok valjanosti.
3. Korisnik se prijavljuje na istoj adresi i postavlja vlastitu lozinku od
   najmanje 15 znakova. Do tada može samo postaviti lozinku ili se odjaviti.
   Ako obrazac ostane otvoren dulje od 10 minuta, treba se ponovno prijaviti.
   Nakon spremanja privremena lozinka i prethodne sesije prestaju vrijediti.

Za zaboravljenu ili isteklu lozinku u **Računi** odaberi **Nova privremena
lozinka**. Ta radnja i **Ukloni** odmah odjavljuju korisnika sa svih uređaja.
Stanovi, tagovi i povijest ostaju spremljeni. Osobni administrator mijenja
svoju lozinku pod **Moja lozinka**, a glavni pod **Računi → Promijeni lozinku**.

Glavni račun koristi `/api/admins` za popis (GET), dodavanje (POST), izdavanje
nove privremene lozinke (PUT) i uklanjanje (DELETE). Za izmjene pošalji
`username` i `current` (lozinku glavnog računa). `POST /api/password` mijenja
lozinku prijavljenog administratora. Prima `password` i, osim pri obaveznoj
prvoj promjeni, `current`.

### Vanjski pristup za račun status

Račun je u početku isključen, uključujući nadogradnju postojeće baze.
Prijavi se kao administrator, otvori **Vanjski pristup** i provjeri koji se tagovi
dijele. Provjeri i nazive stanova jer su vidljivi u cijelosti. Unesi novu
lozinku od barem 15 znakova, različitu od ostalih lozinki, i odaberi **Uključi**.
Korisnik se prijavljuje na istoj adresi kao `status`. Promjena lozinke i
**Isključi** poništavaju njegove sesije bez restarta. Isključivanje ne briše
stanove, povijest ni oznake.

- ONLINE znači da je 1Home server odgovorio na zadnju provjeru, uključujući
  interne statuse `degraded` i `empty`. OFFLINE znači da provjera nije uspjela.
  Do prve provjere piše NIJE PROVJERENO. Pojedinačni uređaji, dijagnostika,
  povijest, verzije, automatizacije i KNX podaci ostaju dostupni internim računima.
- **Internet stanara** i **Naš router** upisuje admin na obrascu **Uredi**
  ili **+ Dodaj**. Vrijednosti su Da, Ne ili Nepoznato (—). Status servera
  i prisutnost drugih tagova ne određuju vrijednosti ovih polja.
- Uvoz iz XLS-a ne bilježi izvor taga. Monitor prepoznaje ove nazive bez
  razlikovanja velikih i malih slova: `in work`, `download issues`,
  `ready for download, offline`, `done`, `not contracted`, `occupied`,
  `expecting non-heat changes`, `FW updated (pushbuttons)` i `roller screens`.
  I ručno dodijeljeni tag istog naziva je vidljiv. Promjena naziva izvan
  popisa skriva ga pri idućem osvježavanju. Popis je u `store.py` (`XLS_TAGS`).
- Ograničeni račun dohvaća podatke samo preko `GET /api/availability`.
  Može pokrenuti `POST /api/check` ili `POST /api/connections/{id}/check`.
  Pristup izvornim podacima i izmjenama blokira poslužitelj. Samo admin
  može upravljati računom preko `GET`, `PUT` i `DELETE /api/status-account`.

### Pokretanje bez Dockera

```
$env:MONITOR_SECRET_KEY="<ključ>"; $env:MONITOR_DB_FILE="monitor.sqlite"; .venv\Scripts\python app.py
```

### Prebacivanje na drugo računalo

Svi računi, konekcije i povijest su u jednoj datoteci, `monitor.sqlite`. Na novom
mjestu treba ta datoteka i **isti `MONITOR_SECRET_KEY`** u `.env`, inače se
konekcije ne mogu dešifrirati.

Na starom mjestu, iz mape `tools/1home-monitor`:

```
docker compose stop
docker compose cp onehome-monitor:/data/monitor.sqlite monitor.sqlite
```

Na novom mjestu (s istim `.env`). Ovo zamjenjuje bazu koja je tamo:

```
docker compose up --no-start
docker compose cp monitor.sqlite onehome-monitor:/data/monitor.sqlite
docker compose run --rm -u root onehome-monitor chown monitor /data/monitor.sqlite
docker compose up -d
```

`chown` je potreban jer kopirana datoteka pripada rootu pa je servis ne bi
mogao mijenjati. Nakon prebacivanja obriši lokalnu kopiju `monitor.sqlite`.

### Postavke (env)

| Varijabla | Zadano | Značenje |
| --- | --- | --- |
| `MONITOR_SECRET_KEY` | (obavezno) | Ključ za šifriranje URL-ova i API ključeva. |
| `MONITOR_INTERVAL_S` | `3600` | Razmak automatskih provjera u sekundama. Vrijednost `0` isključuje automatske provjere. |
| `MONITOR_CONCURRENCY` | `10` | Najviše istovremenih provjera. |
| `MONITOR_PORT` | `3010` | Lokalni port. Portovi 8080 i 8443 rezervirani su za HTTPS servis. |
| `MONITOR_BIND` | `127.0.0.1` | Adresa na kojoj servis sluša; Docker slika postavlja `0.0.0.0`, a compose port veže samo na `127.0.0.1`. |
| `MONITOR_ALLOWED_HOSTS` | `127.0.0.1:<port>,localhost:<port>` | Dopuštene vrijednosti zaglavlja `Host` (i `Origin` za izmjene). |
| `MONITOR_DB_FILE` | `/data/monitor.sqlite` | SQLite baza. |
| `MONITOR_HTTPS_BIND` | (prazno) | Za javni pristup preko Composea postavi `0.0.0.0`. |
| `MONITOR_PUBLIC_IP` | `auto` uz HTTPS | Dohvati javni IPv4 iz metapodataka Google Compute Enginea ili upiši javni IPv4 ručno. |

### Javni HTTPS na VM-u

U postojeći `.env` u direktoriju monitora dodaj jedan redak:

```dotenv
MONITOR_HTTPS_BIND=0.0.0.0
```

Na vatrozidu omogući ulazni TCP 80 za izdavanje i obnovu certifikata i
TCP 8443 za preglednike. Port 8443 možeš ograničiti na IP adrese korisnika.
Port 3010 ostavi zatvoren prema internetu. Ako je stari zasebni viewer još
pokrenut, zaustavi ga u njegovom direktoriju kako bi oslobodio portove.

Pokreni `docker compose up -d --build` iz direktorija monitora. U istom
kontejneru Caddy preuzima i obnavlja kratkotrajni Let's Encrypt certifikat za
javni IP. Monitor sam obrađuje prijavu i ovlasti. Stara skripta `setup.py`
i njezina lozinka se ne koriste. Nakon lokalnog postavljanja računa otvori
`https://JAVNI_IP:8443`. Pričekaj valjani certifikat prije prijave.
Kad se javni IP promijeni, ponovo pokreni kontejner da osvježi adresu.
Kod ručno upisanog IP-a ažuriraj i `.env`, pa ponovi Compose naredbu.

Ako se stranica ne otvara, provjeri servis iz direktorija monitora na VM-u:

```bash
docker compose ps
docker compose logs --tail=80
curl -fsS http://127.0.0.1:3010/api/session
```

`/api/session` vraća stanje prijave i postavljanja računa. Lokalna provjera
ne provjerava javni certifikat ni pravila vatrozida. Ako nije moguće utvrditi
javni IP, lokalna prijava ostaje dostupna. Za gašenje javnog pristupa ukloni
`MONITOR_HTTPS_BIND`, ponovi Compose naredbu i zatvori nepotrebna pravila.

## Testovi

Offline, bez servera i ključeva:

```
.venv\Scripts\python -m unittest discover -s tests -t . -v
node --test tests/overview.test.js
```

Testovi prikaza detalja koriste Node.js 24 i pokreću se i kroz
`npm run test:tools` iz korijena repozitorija.

## Ograničenja

- Pretpostavlja da 1Home MCP prima ključ kao Bearer token. Ako koristi OAuth
  ili drugo zaglavlje, spajanje vraća 401 i to treba prilagoditi.
- `status.py` je isproban na stvarnim 1Home serverima. Servis koristi istu
  provjeru, ali je dosad isproban samo na lokalnom testnom MCP serveru.
