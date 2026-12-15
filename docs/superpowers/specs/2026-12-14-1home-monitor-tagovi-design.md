# 1Home monitor: tagovi na stanovima (kratki dizajn)

## Zašto
Šef želi pratiti stanje posla po stanovima, npr. „ima naš router” i „program
ažuriran”. Uz ime stana stoji mali obojeni tag; po tagovima se filtrira, i to
i obrnuto (koji stan tag **nema** = gdje još treba ići).

## Ciljevi
- Tag ima naziv (1–30 znakova, jedinstven bez obzira na velika/mala slova) i
  jednu od 6 boja: zelena, plava, ljubičasta, narančasta, crvena, siva.
- Tag se upiše jednom, spremi se i dalje se samo odabire.
- Filter u zaglavlju: klik na tag = samo stanovi koji ga imaju (✓), drugi
  klik = koji ga nemaju (✗), treći = isključeno. Više tagova: svi uvjeti
  moraju vrijediti (I). Filter se ne pamti nakon osvježavanja.
- Spremljeni tag se može preimenovati, mijenjati boju i obrisati (s potvrdom;
  briše se sa svih stanova).
- Tagovi su u istoj bazi pa se prebacuju zajedno s njom.

## Ne-ciljevi
Tag s vrijednošću (npr. „verzija 2.3”), skupno dodavanje na više stanova
odjednom, pamćenje filtera, sortiranje po tagovima.

## Pristupi
- **Tablice `tags` + `connection_tags` u postojećoj SQLite bazi (odabrano).**
  Čisto brisanje (cascade), preimenovanje na jednom mjestu.
- Tagovi kao JSON lista na konekciji: manje koda, ali preimenovanje i brisanje
  moraju prolaziti kroz sve stanove.
- Filtriranje na serveru: nepotrebno za ~70 stanova, filtrira se u pregledniku.

## Dizajn
- Store: `list_tags`, `add_tag`, `update_tag`, `delete_tag`,
  `tag_connection(cid, tid, on)`; `list_connections` vraća i `tags` (id-evi).
  Dupli naziv → `ValueError`.
- API: `GET/POST /api/tags`, `PATCH/DELETE /api/tags/{id}`,
  `PUT/DELETE /api/connections/{id}/tags/{tag_id}`. Zaštita Host/Origin vrijedi
  i za PUT.
- Stranica:
  - tagovi kao obojene oznake uz ime (samo prikaz, jer je cijeli redak gumb za
    detalje),
  - gumb „Tagovi” u retku otvara prozor s kvačicama za sve spremljene tagove
    i poljem „novi tag” + boja (nova boja = prva neiskorištena),
  - gumb „Tagovi” u zaglavlju otvara uređivanje spremljenih tagova,
  - traka filtera ispod zaglavlja kad postoji barem jedan tag, s „Očisti” i
    brojem prikazanih stanova.

## Prepušteno izvođaču (moje odluke)
Uklanjanje taga je odznačavanje kvačice u prozoru „Tagovi”, a ne klik na sam
tag (gumb u gumbu nije ispravan HTML). Boje su parovi svijetla pozadina +
tamni tekst iz paleta stila; naziv je uvijek ispisan, boja nije jedini nosilac
informacije.
