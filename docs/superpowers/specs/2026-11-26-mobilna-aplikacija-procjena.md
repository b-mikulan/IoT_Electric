# Mobilna aplikacija IoT Electric: procjena Capacitor/Ionic

Datum: 2026-11-26 · Status: prijedlog za odluku, prije spike-a

## Sažetak

Capacitor je za ovaj servis **izvediv**. Je li to mali ili veliki posao ovisi o tome
kako aplikacija dolazi do dashboarda. Na postojećem kodu preporučujem ovaj redoslijed:

1. **Tanka ljuska (preporuka za početak).** Capacitor aplikacija u sebi nosi samo
   ekran "Spoji se na server". Nakon toga WebView otvara postojeći dashboard s
   adrese te instalacije. Frontend i backend gotovo se ne mijenjaju. Stranice se
   učitavaju s vlastitog origina, pa bi prijava kolačićem, SSE, prava po sobama i
   provjere naredbi trebale raditi kao u pregledniku. Spike to mora potvrditi.
   Poseban rizik je `SameSite=strict` kolačić pri skoku s ljuske na dashboard
   (vidi niže).
2. **Zapakiran frontend.** `dashboard/public/` ide u aplikaciju, a API se zove
   preko mreže. To je velik zahvat u autentikaciju i serviranje stranica (vidi
   tablicu niže), a dugoročno traži usklađivanje verzija aplikacije i servera.
3. **PWA** (manifest, bez trgovine) je najjeftinija osnova. Service worker i
   instalacija traže HTTPS.

Uz sve tri opcije vrijedi isto za **Ionic Framework (UI komponente)**: on znači
prepisati sučelje. Capacitor ga ne traži, a postojeći vanilla JS + Materialize
frontend radi u WebViewu bez njega. Ne preporučujem ga, barem ne u prvoj fazi.

Najveći rizici nisu tehnički. Prvi je **Appleova smjernica 4.2** (aplikacija koja
je "samo web stranica" često bude odbijena). Drugi su **push obavijesti za
alarme**, koje traže novi backend posao. Treći su **iOS buildovi**, koji traže
Mac i Apple Developer račun.

## Kako je servis danas postavljen (iz koda)

| Činjenica | Gdje | Posljedica za mobilnu |
| --- | --- | --- |
| Jedan Docker/Portainer stack po instalaciji, dashboard na `:3001`. Zadano je HTTP, a HTTPS ide preko reverse proxyja. | `docker-compose.portainer.yml`, `README.md` (Security status) | Adresa servera nije poznata pri buildu, nego je bira korisnik. |
| Sesija je kolačić `iot_dashboard_session`, `httpOnly`, `SameSite=strict`, 12 h. Sesije se drže u memoriji (`Map`). | `dashboard/lib/auth/dashboardAuth.js` | Na mobitelu se korisnik ponovno prijavljuje svakih 12 h i nakon svakog restarta servera. |
| POST koji ima `Sec-Fetch-Site: cross-site/same-site` dobiva 403. CORS ne postoji. | `dashboardAuth.js` | Zapakiran frontend (opcija 2) ne može pisati bez izmjena backenda. |
| Prijava je server-renderirana forma s 303 preusmjeravanjima. | `dashboardAuth.js` `sendLogin` | Opcija 2 traži JSON prijavu i token. |
| Stranice se slažu na serveru (partiali), assetovi se serviraju na ravnim apsolutnim putanjama (`/app.js`, `/styles.css`). | `lib/http/staticAssets.js`, `pageTemplates.js` | Opcija 2 traži build korak koji to replicira. |
| 26 `fetch(…)` poziva i 3 `EventSource` (`/events`, dvaput `/api/dashboard/events`) koriste apsolutne putanje. | `public/**` | Opcija 2 traži baznu adresu svugdje. `EventSource` ne može slati Authorization zaglavlje. |
| Alarmi se čitaju s kontrolera tek na zahtjev (`GetAlarmEvents` preko `/api/alarms/query`). Nema pozadinskog nadzora. | `lib/telemetry/telemetry.js` | Push alarmi su novi backend posao, ne samo plugin. |
| Kolačić `SameSite=strict`. | `dashboardAuth.js` | Ljuska (`https://localhost`) i dashboard su različita sitea. Kolačić se možda neće poslati na prvom učitavanju nakon skoka s ljuske, pa bi korisnik bio odjavljen pri svakom pokretanju. Moguća rješenja su ulazni skok s istog origina ili `Lax`, što je sigurnosna odluka. Spike to mjeri. |
| Nema `safe-area` CSS-a, `viewport-fit=cover`, manifesta ni service workera. | `public/pages/*.html`, `styles.css` | Mali CSS posao za notch/statusnu traku. |

## Što kaže Capacitor (provjereno na službenim stranicama, verzija 8)

- **Okruženje:** Node 22+ (repo ima 24, u redu). iOS se može buildati **samo na
  macOS-u** (Xcode 26+). Android traži Android Studio 2025.2.1+ i SDK API 24+.
  Compile i target API 36 navode vodiči trećih strana, ne službena stranica.
- **`server.url`, `server.allowNavigation`, `server.cleartext`:** dokumentacija
  ih opisuje kao opcije za live-reload i za svaku piše da nije namijenjena
  produkciji. Sintaksa uzoraka za `allowNavigation` (wildcard) nije dokumentirana.
  Konfiguracija je statična, ne bira se u radu aplikacije. **Zato je spike nužan:**
  treba utvrditi može li ljuska otvoriti adresu koju korisnik upiše i pritom
  zadržati Capacitor bridge.
- **CapacitorHttp** krpa `fetch` i `XMLHttpRequest` nativnim HTTP-om (bez CORS-a).
  `EventSource` i streaming nisu spomenuti, pa za SSE ne pomaže.
- **CapacitorCookies:** na iOS-u od verzije 14 kolačići trećih strana su po zadanom
  isključeni. Rješenje je do 10 domena u `WKAppBoundDomains`, a to opet ograničava
  navigaciju. Opcija 2 s kolačićima bi zato na iOS-u bila krhka.
- **Push:** Android ide preko Firebase Cloud Messaginga (`google-services.json`),
  iOS preko APNs-a. Stranica ne opisuje serversku stranu. Iz opće prakse (nije
  provjereno) server mora slati preko FCM/APNs-a, što znači izlazni internet sa
  svake instalacije ili centralni relay.
- **Ionic (tvrtka):** 11. 2. 2025. objavljeno je da Ionic Framework i Capacitor
  ostaju besplatni i open source. Komercijalni proizvodi (Appflow, Identity Vault,
  Portals) više se ne prodaju novim korisnicima, a Appflow radi postojećim
  korisnicima do 31. 12. 2027. **Ne planiramo cloud buildove preko Appflowa.**

Nije provjereno iz službenih izvora, pa spike to treba potvrditi:
- iOS ATS za čisti HTTP (`NSAllowsLocalNetworking`)
- iOS dozvola za lokalnu mrežu (`NSLocalNetworkUsageDescription`)
- Android cleartext preko `network_security_config`
- opcija `server.errorPath` za lokalnu stranicu greške
- `appendUserAgent`

## Usporedba opcija

| | 1. Tanka ljuska | 2. Zapakiran frontend | 3. PWA (bez trgovine) |
| --- | --- | --- | --- |
| Izmjene frontenda | safe-area CSS, `viewport-fit` | bazna adresa u ~30 fetch + 4 SSE, prijava, build za partiale/assete | manifest, ikone |
| Izmjene backenda | za spike možda nijedna (ovisi o SameSite nalazu); trajne sesije za produkciju | token auth, CORS, izmjena `Sec-Fetch-Site` pravila, JSON login, SSE auth (token u upitu ili fetch-stream) | nijedna |
| Usklađenost verzija | uvijek ista kao server | aplikacija X ↔ server Y, treba API ugovor | uvijek ista |
| Rad offline / UI bez mreže | samo ekran greške | moguće prikazati zadnje stanje | ograničeno |
| App Store 4.2 rizik | visok bez nativnih funkcija | srednji | n/a |
| HTTP (bez TLS) instalacije | spike treba utvrditi | isto | ne radi (service worker traži HTTPS) |
| Gruba procjena* | spike 3–5 dana (Android); produkcija 3–6 tjedana | 6–10 tjedana + trajno održavanje ugovora | 2–4 dana |

\* Za jednog developera koji poznaje ovaj kod. iOS dodaje 2–4 dana nakon što postoje
Mac i Apple račun. Push alarmi su dodatnih 3–6 tjedana u bilo kojoj opciji.

## Preporuka

1. **Spike opcije 1 na Androidu** (plan: `docs/superpowers/plans/2026-11-26-mobilna-aplikacija-spike.md`).
   Ishod je odluka da/ne s dokazima:
   - može li se otvoriti adresa koju korisnik bira
   - rade li prijava, SSE, naredbe i povratak iz pozadine
   - kako se ponašaju HTTP i HTTPS
2. Ako spike prođe, **produkcijska faza 1**:
   - trajne sesije za uređaj ("zapamti ovaj uređaj", spremljene u SQLite, s opozivom u adminu)
   - ekran greške i ponovno spajanje
   - ikone i splash
   - Android distribucija
3. **Faza 2: push alarmi.** To je glavna nativna vrijednost i obrana od 4.2. Traži:
   - pozadinski nadzor alarma na serveru
   - registraciju tokena uređaja po korisniku i sobi
   - FCM/APNs ključeve
   - odluku o relayu
4. Opciju 2 razmatramo samo ako ljuska tehnički ne može otvoriti adresu koju korisnik bira.

## Nalazi spike-a (2026-11-26, Android)

Uređaj je bio Samsung Galaxy A54 (SM-A546B) s Androidom 16 i WebViewom Chrome 158.
Dashboard je radio u demo modu na laptopu, a telefon mu je pristupao preko lokalne
Wi-Fi mreže (`http://192.168.1.60:3001`). Capacitor je bio 8.6.3.

**Odluka: DA, uz uvjete.** Ljuska tehnički radi. Otvara dashboard s adrese koju
upiše korisnik, a prijava, SSE vrijednosti i kratki povratak iz pozadine (130 s)
rade. Povratak nakon više sati nije testiran. Za produkciju treba riješiti točke
označene s "Treba" u tablici, a **prije svega sigurnosni nalaz o `androidBridge`**.

| # | Pokus | Ishod | Posljedica |
| --- | --- | --- | --- |
| 4a | `allowNavigation: []` | Dashboard se otvara u vanjskom pregledniku (Firefox). | Treba unos u `allowNavigation`. |
| 4a | `allowNavigation: ["localhost"]`, `["*"]` | Dashboard se otvara u aplikaciji. `"*"` prihvaća bilo koji host. | Adresa koju bira korisnik radi. Opcije su službeno "not intended for production", ali rade. Rizik je promjena u budućim verzijama Capacitora. |
| 4a | Capacitor bridge na `/login` i `/` | JS omotač `window.Capacitor` se ne ubacuje. **Nativni kanal `androidBridge` je ipak izložen** (`typeof androidBridge === "object"` na `http://192.168.1.60:3001/`). Ručna poruka `Preferences.keys` vratila je `["serverOrigin"]`. Uzrok je u Capacitor kodu: `"*"` postaje pravilo `https://*`, pa se za HTTP origin koristi `addJavascriptInterface`, koji vrijedi za svaki origin. | **Sigurnost:** svaka stranica otvorena u aplikaciji (uz `"*"` i stranice trećih strana preko poveznice) može zvati nativne pluginove. Primjeri su `CapacitorHttp` prema LAN-u bez CORS-a i `Preferences.set serverOrigin` na lažni server. **Treba:** u produkciji dopustiti navigaciju samo na spremljeni origin (nativni `shouldOverrideUrlLoading`) i namjerno odlučiti hoće li bridge biti izložen dashboardu. HTTPS stranice nisu testirane. |
| 4b | HTTP na LAN adresu bez `cleartext` | Blokirano: "Cleartext HTTP traffic … not permitted". `localhost` je iznimka. | HTTP instalacije trebaju `server.cleartext: true` ili `network_security_config`. Preporuka je HTTPS. |
| 4b | `cleartext: true` | Prijava, SSE (3 događaja u 8 s) i kartice rade. | — |
| 4b | HTTPS instalacija | **Nije testirano**, u ovoj sesiji nije bilo HTTPS testne instance. | Treba testirati prije produkcije. |
| 4c | Kolačić nakon zatvaranja aplikacije | WebView ga zapisuje na disk tek periodički (~30 s). Zatvaranje odmah nakon prijave ga briše. | **Riješeno u spike-u:** `CookieManager.flush()` u `MainActivity.onPause`. |
| 4c | `SameSite=strict` pri pokretanju | S važećim kolačićem aplikacija ipak završi na `/login`. Jedna navigacija s istog origina (`location.replace('/')`) zatim otvara dashboard bez prijave. | **Treba:** mala ulazna stranica na serveru bez prijave (vanjska skripta koja radi `location.replace('/')`, zbog CSP-a), ili `SameSite=Lax` kao sigurnosna odluka. |
| 4d | Restart servera dok je aplikacija otvorena | Sesije nestanu (401), a UI ostaje na starim vrijednostima s porukom "Pokušavam ponovno" i ne vodi na prijavu. | Postojeći problem i u pregledniku. **Treba:** na 401 iz `/api/config` ili zatvoren SSE preusmjeriti na `/login`. Uz trajne sesije bit će rjeđe. |
| 4d | 130 s u pozadini, zatim povratak | Vrijednosti se nastavljaju osvježavati. | Povratak nakon više sati **nije testiran**. Tada je vjerojatno da je Android ugasio proces, pa slijedi hladni start sa SameSite `/login` slučajem (4c) i mogućim 401 slučajem (4d, restart servera). |
| 4d | Bez mreže, `server.errorPath` | Bez errorPatha se prikazuje sirova engleska Chromium greška. Capacitor errorPath otvara se i za **svaki HTTP ≥400**, pa kriva lozinka (401) prikaže "Server nije dostupan". | **Riješeno u spike-u:** vlastiti `BridgeWebViewClient` bez errorPatha za HTTP greške. Offline stranica ostaje samo za mrežne greške. **Ostaje:** sada se i 5xx (npr. 502 iz reverse proxyja dok se kontejner restarta) prikazuje kao sirova stranica proxyja, bez puta na ponovni pokušaj. Za produkciju treba prigušiti samo 4xx, a za 5xx glavne stranice zadržati offline stranicu. |
| — | Promjena servera | Poveznica "Promijeni server" postoji samo na offline stranici. Kad je spremljeni server dostupan, ljuska se uvijek automatski spaja, a tipka natrag vodi na `index.html` bez `#change`. | **Treba:** nativni put do promjene servera (npr. izbornik ili dugi pritisak), jer dashboard nema bridge omotač. |
| 4e | Tipka natrag | S otvorenim dijalogom ne radi ništa (Escape ga zatvara). Na korijenu ne izlazi iz aplikacije. Povijest čuva i stranice ljuske i offline stranicu. | **Treba:** nativni `onBackPressed` (zatvori dijalog ili sheet preko `evaluateJavascript`, zatim `goBack`, zatim `moveTaskToBack`) i čišćenje povijesti pri ulasku na dashboard. |

**Popravak sigurnosnog nalaza 4a (2026-12-10):** `allowNavigation` je prazan, a
`MainActivity.shouldOverrideUrlLoading` u aplikaciji otvara samo stranice ljuske i
spremljeni server. Sve ostalo ide u vanjski preglednik. Bridge je time ograničen na
`https://localhost`. Još treba provjeriti na telefonu, za HTTP i HTTPS server, da je
`typeof androidBridge === "undefined"` na dashboardu.

**Posljedica za push (faza 2):** dashboard nema `window.Capacitor`, ali
`androidBridge` mu je slučajno dostupan (4a). Oslanjati se na to bilo bi krhko i
nesigurno. Čišći putevi su:
- registrirati token na stranici ljuske i serveru ga predati kodom za uparivanje
- nativni kod koji koristi kolačić sesije iz `CookieManager`a
- namjerno izložiti mali, vlastiti nativni API samo spremljenom originu

Sve je izvedivo, ali je to dodatni dizajn uz pozadinski nadzor alarma.

## Odgovori (2026-11-26)

- Instalacije će biti dostupne izvan zgrade preko reverse proxyja.
- Push obavijesti za alarme ne trebaju u prvoj verziji.
- Rad bez veze sa serverom ne treba.
- iOS build: Mac se iznajmljuje ili rješava na sličan način.
- Još otvoreno: plan za BLE i NFC, hoćemo li imati vlastite (centralne) servere i način distribucije.

## Otvorena pitanja za šefa / tvrtku (izvorni popis)

1. Jesu li instalacije dostupne s interneta (domena tvrtke, npr. `*.iot-electric.hr`,
   VPN) ili samo s lokalne mreže zgrade? Je li HTTPS obavezan za mobilnu aplikaciju?
2. Treba li aplikacija biti javno u App Storeu / Google Playu ili je dovoljna
   privatna distribucija? Mogućnosti: Apple Business Manager custom app,
   TestFlight za pilot, APK ili MDM za Android.
3. Postoji li Mac i Apple Developer račun tvrtke (99 USD godišnje)? Postoji li
   Google Play račun?
4. Jesu li push obavijesti za alarme uvjet za prvu verziju?
5. Naziv aplikacije i bundle ID (prijedlog: `hr.iotelectric.dashboard`).

## Izvori

- [Capacitor Configuration (v8)](https://capacitorjs.com/docs/config)
- [Capacitor HTTP](https://capacitorjs.com/docs/apis/http)
- [Capacitor Cookies](https://capacitorjs.com/docs/apis/cookies)
- [Environment Setup](https://capacitorjs.com/docs/getting-started/environment-setup)
- [Push Notifications](https://capacitorjs.com/docs/apis/push-notifications)
- [Ionic: The Future of Ionic's Commercial Products (11. 2. 2025.)](https://ionic.io/blog/important-announcement-the-future-of-ionics-commercial-products)
- [Ionic Framework](https://ionicframework.com/)
- Treće strane, za Android SDK brojke: [Capgo: upgrade to Capacitor 8](https://capgo.app/blog/upgrade-capacitor-app-to-capacitor-8/), [Quasar: Capacitor version support](https://quasar.dev/quasar-cli-vite/developing-capacitor-apps/capacitor-version-support/)
- Smjernica 4.2 (forumi i blogovi, ne službeni tekst): [Apple Developer Forums 806726](https://developer.apple.com/forums/thread/806726), [MobiLoud: webview wrapper](https://www.mobiloud.com/blog/app-store-review-guidelines-webview-wrapper)
- iOS 18 SameSite promjena: [Apple Developer Forums 765199](https://developer.apple.com/forums/thread/765199)
