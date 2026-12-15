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
- otvoriti povijest i probleme pojedine konekcije.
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

Stan u kojem još nema uređaja prikazuje se kao **BEZ UREĐAJA** (sivo), a ne
OFFLINE: 1Home server tada vrati grešku `byIntegration ... "null"` ili javi
nula uređaja. Odgovor bez broja uređaja bilježi se kao OFFLINE s porukom
„Nepotpun odgovor servera”.

URL i ključ se nakon spremanja više ne mogu pročitati, ni na stranici ni kroz
API. U bazi su šifrirani, a iz poruka grešaka se maskiraju (`***`). Kod
promjene URL-a treba upisati i ključ, da se spremljeni ključ ne može poslati
na drugi server. Servis
poziva samo `system_overview` i nikad ne šalje naredbe uređajima. Povijest se
čuva 30 dana. Stvarna promjena URL-a ili ključa (ne ponovni unos istog) briše povijest tog stana (pripadala je
starom serveru) i odmah pokreće novu provjeru, i kad je stara još u tijeku.

### Ključ za šifriranje

Kopiraj `.env.example` u `.env` i upiši `MONITOR_SECRET_KEY`. Ključ se
generira ovom naredbom:

```
.venv\Scripts\python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

**Ako se ključ izgubi ili promijeni, spremljene konekcije se više ne mogu
dešifrirati: na stranici su OFFLINE s porukom o ključu i treba ih obrisati i
dodati ponovno.** `.env` je ignoriran u gitu.

### Pokretanje u Dockeru

Iz mape `tools/1home-monitor`:

```
docker compose up --build -d
```

Baza je na Docker volumenu `monitor-data`. Servis je odvojen od dashboarda i
middlewarea i ima vlastiti compose.

### Pokretanje bez Dockera

```
$env:MONITOR_SECRET_KEY="<ključ>"; $env:MONITOR_DB_FILE="monitor.sqlite"; .venv\Scripts\python app.py
```

### Prebacivanje na drugo računalo

Sve konekcije i povijest su u jednoj datoteci, `monitor.sqlite`. Na novom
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
| `MONITOR_INTERVAL_S` | `3600` | Razmak automatskih provjera; `0` ih gasi (npr. kad provjere okida Cloud Scheduler preko `POST /api/check`). |
| `MONITOR_CONCURRENCY` | `10` | Najviše istovremenih provjera. |
| `MONITOR_PORT` | `3010` | Port servisa; Compose ga koristi i za objavljeni port. |
| `MONITOR_BIND` | `127.0.0.1` | Adresa na kojoj servis sluša; Docker slika postavlja `0.0.0.0`, a compose port veže samo na `127.0.0.1`. |
| `MONITOR_ALLOWED_HOSTS` | `127.0.0.1:<port>,localhost:<port>` | Dopuštene vrijednosti zaglavlja `Host` (i `Origin` za izmjene). |
| `MONITOR_DB_FILE` | `/data/monitor.sqlite` | SQLite baza. |

### Sigurnost

Servis još nema prijavu. Zato je u composeu vezan samo na `127.0.0.1` i
odbija zahtjeve sa stranim `Host` ili `Origin` zaglavljem. Prije izlaganja na
internet treba dodati login.

## Testovi

Offline, bez servera i ključeva:

```
.venv\Scripts\python -m unittest discover -s tests -t . -v
```

## Ograničenja

- Pretpostavlja da 1Home MCP prima ključ kao Bearer token. Ako koristi OAuth
  ili drugo zaglavlje, spajanje vraća 401 i to treba prilagoditi.
- `status.py` je isproban na stvarnim 1Home serverima. Servis koristi istu
  provjeru, ali je dosad isproban samo na lokalnom testnom MCP serveru.
