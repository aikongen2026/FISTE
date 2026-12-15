# Arbeidsinstruksjoner for Fiste Guide

## Prosjekt og arbeidsform
- Dette er repositoryet aikongen2026/FISTE. Behold eksisterende app og publiseringsoppsett.
- Bruk aktuell kode, konfigurasjon, logger og observerbar oppførsel som grunnlag. README og tidligere samtaler kan inneholde historiske versjoner og tall.
- Følg brukerens konkrete oppgave og fullfør nødvendig implementering og kontroll. Ta reversible beslutninger selv innenfor mandatet.
- Beskytt andres pågående arbeid. Ikke overskriv endringer, force-push eller endre grenbeskyttelse uten uttrykkelig bestilling.
- Koden er fasiten for implementasjonen; en bestått test alene beviser ikke riktig oppførsel i drift.

## Revisjonsnummer (REV)
- Øk REV ved hver merget endring: kjør `npm run revision:next` før merge. Skriptet oppdaterer `package.json`, REV-merket i toppen av appen, README, asset-versjoner og service worker-cache.
- Tester leser nummeret fra `package.json`, så header (`#revisionBadge`), `/api/health` og sw.js må vise samme nummer.
- Etter deploy: sjekk at `/api/health` viser samme REV som toppen av appen.

## Lokalt utviklingsmiljø og CI

Bruk Node.js 22 til utvikling og CI. Arbeid fra repoets rot.

```sh
npm ci
npx playwright install --with-deps --only-shell chromium
HOST=127.0.0.1 npm start
```

Åpne http://127.0.0.1:3000. Bruk `PORT` for å endre porten. Appens versjon og helsestatus finnes på `/api/health`. `npm start` validerer at pakken, HTML og service worker peker på samme revisjon. Stopp den lokale serveren med Ctrl+C. Bruk en lokal eller privat utviklingsport.

```sh
npm run verify
node --check public/app.js
npm test
npm run test:browser
python -m pip install Pillow==11.3.0
python scripts/lure-photo-audit.py
```

Playwright starter og stopper appen på port 3210 og verifiserer Chromium på PC og med mobilprofil. `CHROMIUM_EXECUTABLE` kan peke på en installert Chromium. Nettleserjobben bruker Chrome som følger med Ubuntu 24.04 hos GitHub. Testen bruker ekte frontend, Leaflet og repositoryets slukfoto, med lokalt simulerte kartfliser og fiskesonedata. Den måler ikke leverandørdekning eller tilgjengelighet. Fotojobben dekoder alle katalogbilder og lagrer kontaktark i `qa-evidence/`.

Kartfliser og liveanalyse bruker eksterne tjenester, blant annet Kartverket/Geonorge, MET Norway, Open-Meteo, NVE, ArcGIS og OpenStreetMap. Bruk `MET_USER_AGENT` med kontaktinfo for live MET-kall. Enkelte målinger krever `NVE_API_KEY` eller `FROST_CLIENT_ID`. Lokal oppstart, helsesjekk og automatiserte kontroller krever ingen av nøklene. Bruk miljøvariabler eller hemmelighetslager for verdiene.

## Data og fiskeanbefalinger
- Spor relevante inngangsdata fra kilde gjennom normalisering, cache, beregning og rangering til skjermbildet.
- Oppgi datakilde, måletid, enhet og geografisk relevans. Skill målt, modellert, prognostisert, historisk og ukjent informasjon.
- Bevar skillet mellom null/ukjent og en ekte måling på 0. Dette gjelder også temperatur, slukvekt, dybde og retning.
- Etterprøv at lys, temperatur, dybde, vind, sikt og slukegenskaper faktisk brukes der beregningsreglene krever det.
- Bruk kontrollerte scenarioer med én endret faktor om gangen. Like sluttanbefalinger kan være riktige; dokumenter mellomresultat og begrunnelse.
- Ikke skap variasjon med tilfeldighet eller vilkårlig rotasjon.
- Undersøk hele slukkatalogen og aktuelle bilder når oppgaven gjelder kandidatvalg. Ikke gjenta historiske antall som dagens opptelling.
- Ikke utelukk et agn fra saltvann bare på grunn av en gammel ferskvannsetikett. Vurder dokumenterte egenskaper, art, størrelse, arbeidsdybde, aksjon og faktisk farge/profil.
- Bilder alene dokumenterer ikke eksakt vekt, lengde eller arbeidsdybde.
- Visningsforklaringen skal stemme med beregningen som faktisk ga anbefalingen.

## Kart, bilder og 3D
- Kontroller koordinatrekkefølge, projeksjon, enheter, høyde-/dybdereferanse, lokal dekning og kildeoppløsning.
- Prøveavstand og grafisk utjevning er ikke det samme som oppløsningen i datakilden.
- Skill terreng over land fra havbunn. Ikke utled sikre dybder, vanntemperatur eller navigerbarhet fra bildefarger.
- Kontroller at kartlag faktisk lastes og brukes i riktig visning. Test zoom, panorering og eventuell kartrotasjon.
- Skill en gyldig retning på 0 grader fra en manglende verdi. Retningspiler skal bygge på etterprøvbare geografiske beregninger.
- Bruk originalbilder og faktiske skjermbilder ved visuell kontroll. Ikke rediger bort observerte feil.
- Behold eksisterende kartleverandør med mindre oppgaven krever endring. Kontroller tillatt bruk og faktiske kostnader før nye datakilder tas i bruk.

## Feilretting og kontroll
- Reproduser feilen når mulig, etterprøv hypoteser og rett rotårsaken gjennom hele den berørte funksjonskjeden.
- Hold endringene målrettede. Undersøk følgefeil og legg til meningsfulle regresjonstester der de avdekker problemet.
- Kjør de relevante eksisterende kontrollene. Ikke svekk tester, fjern sikkerhetskontroller eller skjul feil for å få grønt resultat.
- Test eksterne kildefeil, gamle cachedata og endret sted/tid når oppgaven berører dette.
- Mål relevante ytelsesproblemer før og etter. Begrens loggvekst, store datafiler og unødvendige eksterne kall.
- Kontroller berørt brukerflyt på mobil og PC, inkludert kart, bilder, nedtrekksmenyer, rulling, synlighet og trykkbare kontroller.

## GitHub, Render og hemmeligheter
- `.github/workflows/fiste-regression.yml` og `.github/workflows/fiste-photo-qa.yml` kjører på PR-er mot `main` og på push til `main`.
- Render-tjenesten **FISTE** følger `main`. Velg **After CI Checks Pass** under **Settings → Auto-Deploy** på den eksisterende tjenesten før klargjørings-PR-en flettes. Kontroller innstillingen i Render. `render.yaml` har et annet tjenestenavn og skal ikke synkroniseres for å endre denne tjenesten.
- Kontroller bygg, regresjon, foto og nettleser i GitHub før godkjent publisering. En manuell Render-publisering omgår automatikkens testkrav. Kontroller samme commit i GitHub før eventuell manuell publisering.
- Ved publisering: bekreft kjørende commit/revisjon, oppstartslogger og faktisk brukerflyt på publisert adresse. Undersøk service worker/nettlesercache ved gammel klient.
- Ikke opprett nye tjenester, abonnement eller betalingskrevende API-er uten autorisasjon.
- Ikke legg nøkler, tokens, passord eller private konfigurasjonsverdier i repository, logger eller rapporter.

## Ferdig og rapportering
- Skill mellom implementert, automatisk testet, visuelt kontrollert, publisert og kontrollert i drift.
- Dokumenter hva som ble kjørt og observert, med versjon og tidspunkt når relevant.
- Ikke presenter README-påstander, simulerte testdata eller gamle resultater som en ny driftskontroll.
- Oppgi nøyaktig hva som er blokkert, hvorfor og hva som fortsatt kan gjøres. Ikke påstå bakgrunnsarbeid uten en faktisk kjørende oppgave.

## REV67: lokale sjødata og sporbar rangering

- `npm ci`, `npm run verify`, `npm test`, `CHROMIUM_EXECUTABLE=<Chromium> npm run test:browser` og fotoaudit er fortsatt de obligatoriske lokale kontrollene. Kontroller også `node --check public/coastal.js`.
- Levende kilder kontrolleres separat: `node scripts/check-live-conditions.js --zones`. Skriptet starter/stenger sin egen lokale server, kontrollerer de tre dokumenterte Østfold-punktene og både båt- og landfiske. Det bruker ekte eksterne API-er og skal ikke erstatte deterministiske CI-tester. `--base=https://fiste.onrender.com` kontrollerer eksisterende produksjon; `--output=<fil.json>` bevarer metadata og resultat.
- Havvarsels temperatur, salt og strøm hentes i eksakt forespørselspunkt. Ikke slå sammen nærliggende punktnøkler: en NorKyst-rutegrense går mellom de to brukerlenkene ved Strømtangen. Soner raffineres med maks tre samtidige punktoppslag.
- Kartverket `seaLevel` er total vannstand, `tidePrediction` er astronomisk tidevann. Feltmetadata beskriver CD/MSL, tid, kildestasjon, måling/lokal beregning/prognose. Ikke bruk kartets 200-års stormflo som nåverdi. Stasjonslisten bruker faktisk `<location>`; ikke legg tilbake `file=xml` i datakall.
- BarentsWatch punktbølger krever valgfri serverkonfigurasjon `BARENTSWATCH_CLIENT_ID` og `BARENTSWATCH_CLIENT_SECRET`. Bruk den eksisterende Render-tjenestens hemmelige miljøvariabler. Ikke legg verdier i kode, PR, skjermbilder eller samtale. Manglende tilgang skal vises som utilkoblet kilde; MET og åpne WFS-punkter er ulike bølgeprodukter.
- Slukens `scoreBreakdown`, `rawMatchScore` og `uncertaintyPenalty` skal følge riktig kandidat også når fangstloggen påvirker rekkefølgen. Sonevisningens `conditions` skal være de samme verdiene som `idealProfile.inputSummary`.
- Se `docs/REV67-STRATEGY.md`, `docs/REV67-MARINE.md`, `docs/REV67-WATERLEVEL.md` og `docs/REV67-ACCEPTANCE.md` for bekreftede feil, kildekontrakter, scenarioer og hva som faktisk er verifisert.

## REV68: fiskeforbudsområder i Oslofjorden

- Alt fiske er forbudt hele året i Indre Oslofjord, Færder og Hvaler (FOR-2025-12-19-2889 § 7). `lib/oslofjord-no-fishing.js` er hardfilteret. Bruk Fiskeridirektoratets offisielle kartlag. Reserven med § 7-punktene skal aldri rapportere et punkt i områdets utstrekning som klarert.
- `renderBoundary` i `fishing-restrictions-2024.json` styrer bare tegning, aldri hardfilteret.
- Etter publisering skal `/api/health` vise `oslofjordNoFishing.official: true`. Se `docs/REV68-CHANGES.md`.
