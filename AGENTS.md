# Arbeidsinstruksjoner for Fiste Guide

## Prosjekt og arbeidsform
- Dette er repositoryet aikongen2026/FISTE. Behold eksisterende app og publiseringsoppsett.
- Bruk aktuell kode, konfigurasjon, logger og observerbar oppførsel som grunnlag. README og tidligere samtaler kan inneholde historiske versjoner og tall.
- Følg brukerens konkrete oppgave og fullfør nødvendig implementering og kontroll. Ta reversible beslutninger selv innenfor mandatet.
- Beskytt andres pågående arbeid. Ikke overskriv endringer, force-push eller endre grenbeskyttelse uten uttrykkelig bestilling.
- Koden er fasiten for implementasjonen; en bestått test alene beviser ikke riktig oppførsel i drift.

## Bekreftet oppsett
- Node.js >=20 er deklarert i package.json; eksisterende regresjonsjobb bruker Node.js 22.
- Installer avhengigheter med `npm ci`.
- Kjør layout-/ressurskontroll med `npm run verify`.
- Kjør eksisterende automatiserte tester med `npm test`.
- Kontroller syntaksen i frontend med `node --check public/app.js` når den berøres.
- Start appen med `npm start`; startkommandoen kjører layoutkontrollen før server.js.
- Les aktuell serverkonfigurasjon før du velger lokal adresse, port eller nettverkstilgang.
- Ikke start lokale oppdaterings-/deployskript for å teste appen; slike skript kan pushe eller endre drift.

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
- Eksisterende fotojobb heter «Fiste photo and browser QA», men navnet er ikke bevis på at nettlesertester faktisk er kjørt. Les trinnene og rapporter konkret testdekning.

## GitHub, Render og hemmeligheter
- Eksisterende regresjonsjobb ligger i .github/workflows/fiste-regression.yml og kjører på pull requests mot main.
- Fotojobben ligger i .github/workflows/fiste-photo-qa.yml; undersøk dens path-filtre før du antar at den kjører for en endring.
- main er knyttet til eksisterende Render-oppsett. Kontroller mulig automatisk publisering før push/merge.
- Fullfør relevante lokale/CI-/previewkontroller før autorisert produksjonspublisering. Publiser bare som del av brukerens mandat.
- Ved publisering: bekreft kjørende commit/revisjon, oppstartslogger og faktisk brukerflyt på publisert adresse. Undersøk service worker/nettlesercache ved gammel klient.
- Ikke opprett nye tjenester, abonnement eller betalingskrevende API-er uten autorisasjon.
- Ikke legg nøkler, tokens, passord eller private konfigurasjonsverdier i repository, logger eller rapporter.

## Ferdig og rapportering
- Skill mellom implementert, automatisk testet, visuelt kontrollert, publisert og kontrollert i drift.
- Dokumenter hva som ble kjørt og observert, med versjon og tidspunkt når relevant.
- Ikke presenter README-påstander, simulerte testdata eller gamle resultater som en ny driftskontroll.
- Oppgi nøyaktig hva som er blokkert, hvorfor og hva som fortsatt kan gjøres. Ikke påstå bakgrunnsarbeid uten en faktisk kjørende oppgave.
