# HR/EN jezik dashboarda: dizajn

**Cilj.** Korisnik dashboarda prebacuje cijelo sučelje između hrvatskog i engleskog, kao na većini web-stranica. Hrvatski ostaje zadan.

## Ponašanje

- Prekidač `HR | EN` je na dnu bočnog izbornika svake stranice i ispod panela na prijavi i postavljanju lozinke. U sklopljenom izborniku oba gumba ostaju vidljiva.
- Klik sprema izbor i ponovno učitava stranicu. Nespremljene izmjene korisnika u administraciji i dalje traže potvrdu preglednika.
- Izbor je kolačić `iot_dashboard_lang` (godinu dana, po pregledniku), pa server odmah šalje stranicu na pravom jeziku, i prije prijave.
- Prevode se sve stranice, poruke o greškama, datumi i brojevi (`hr-HR` / `en-GB`).

## Izvan opsega

- Nazivi koje upisuje korisnik te opisi, opcije i alarmi kontrolera.
- Push obavijesti (server ne zna jezik telefona), zapisi u konzoli i logu servera.
- Vlastiti ekrani mobilne aplikacije i interaktivni vodič.

## Pristupi

1. **Rječnik u kodu (odabrano, potvrdio korisnik 16. 12. 2026.).** Hrvatski tekst u kodu je ključ, engleski je u jednoj datoteci. Dira većinu datoteka sučelja, ali je pouzdan i bez treptanja.
2. Skripta koja prevodi gotov DOM: manje izmjena, ali može prevesti i korisnikove nazive.
3. Zasebne engleske stranice: sve se održava dvaput.

## Kako radi

- `public/shared/i18n.js`: `t("tekst")` i `` t`Pronađeno: ${n}.` `` (ključ `Pronađeno: {0}.`), `plural(n, jedan, dva, pet)`, `html(markup)` i `locale`. Bez prijevoda ostaje hrvatski.
- `public/shared/en.js`: engleski rječnik. Preglednik ga dobiva samo na engleskoj stranici.
- HTML stranice i partiali ostaju na hrvatskom; server prevodi cijele tekstne čvorove i atribute (`html()`), prije nego što u njima ima podataka.
- Server u API-ju i dalje vraća hrvatske poruke (zajedničke su svim klijentima preko SSE-a). Preglednik ih prevodi s `t(payload.error)`; poruke s umetnutim vrijednostima prepoznaje prema predlošku.

# Plan

1. `i18n.js`, kolačić, serverski prijevod stranica, prekidač. Test: `test/i18n.test.js`.
2. Označiti tekstove u `public/**/*.js`; testovi učitavaju `i18n.js`.
3. Rječnik. Test pada ako tekst u kodu, HTML-u ili serverskoj poruci nema prijevod, ako se `{n}` ne poklapaju ili ako je prijevod suvišan.
4. Stilski vodič, README, vodič (`buildDemo.cjs`), provjera svih stranica u pregledniku na oba jezika.

**Na što paziti:** naziv korisnika jednak tekstu sučelja ne smije se prevesti; ime grupe koje se šalje serveru mora ostati izvorno; izmijenjen ili nepoznat kolačić znači hrvatski; poruka bez prijevoda prikazuje se izvorno; množina (1, 21, 5).
