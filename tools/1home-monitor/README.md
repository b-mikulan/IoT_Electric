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

## Testovi

Offline, bez servera i ključeva:

```
.venv\Scripts\python -m unittest discover -s . -p "test_*.py" -v
```

## Ograničenja

- Pretpostavlja da 1Home MCP prima ključ kao Bearer token. Ako koristi OAuth
  ili drugo zaglavlje, spajanje vraća 401 i to treba prilagoditi.
- Još nije isproban na stvarnom 1Home serveru, samo na lokalnom testnom MCP
  serveru s istim oblikom odgovora.
