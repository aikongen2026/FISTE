# REV67 – etterprøvbar slukstrategi

Kontrollert 1. desember 2026 mot utgangscommit `e38d0a6c680d1af093321fe3a4572f57ebffb264` (REV66) og arbeidsgrenen `fix/rev67-local-conditions`.

Denne rapporten gjelder beregningen fra normaliserte forhold til strategi, kandidatpoeng og forklaring. Kontrollene nedenfor er deterministiske, lokale kodekontroller med eksplisitte testdata. De beviser ikke tilgjengelighet hos dataleverandørene, faktiske fiskeforekomster, brukergrensesnittet eller publisert versjon. Live datakilder, geografi, nettleser og publisering kontrolleres separat i hovedarbeidet.

## Bekreftede årsaker

Det var **ikke** en universell tidlig retur som overså temperatur, dybde og vind ved mørke. REV66 hadde allerede en nattgren med kontinuerlige utslag fra disse forholdene. Flere kyststeder med like forhold kunne derfor korrekt beholde samme vinner. Følgende konkrete feil og begrensninger ble reprodusert:

| Funn i REV66 | Følge | Rettelse i REV67 |
| --- | --- | --- |
| `weatherObserved` krevde både vind og skydekke. Samme flagg fjernet begge fra sjøstrategien. | Et manglende skyfelt slettet en gyldig vind på 11 m/s fra kontrollberegningen. | Uavhengige `windKnown` og `cloudKnown`; rå verdier føres gjennom `recommendLure`. |
| `fishingMode` kom ikke frem til strategien. | Land og båt fikk identisk kastveiledning. | Metode føres gjennom til strategien; vind ved landfiske påvirker kastkontroll og veiledende vekt, innenfor dybdebegrensningen. |
| Oppgitt/målt sikt ble ikke lest av strategien. | Bare en indirekte regn-/vindheuristikk kunne påvirke sikt. | Eksplisitt `waterClarity` eller `measuredSecchiM` behandles før heuristikk, med kilde, type og tidspunkt. |
| `nearSurface` var alltid sann ved natt. | Råd om å begynne høyt ble også brukt som et fast filter mot dypere/mer kompakte alternativer. | Ved dokumentert dypere vann og høy kontrollbelastning åpnes flere alternativer. Innledende søkebånd forblir høyt; grunne steder beholder begrensningen. |
| Vekt inngikk bare med 40 % av en størrelseskomponent på 12 %. | Reell agnvekt hadde bare 4,8 prosentpoeng direkte betydning. Fotoform dempet også mye av masseeffekten. | Egen vektkomponent på 10 %, og kjent masse beholder moderat innflytelse på relativ synke-/kastetendens etter fotovurderingen. |
| Forklaringen sorterte etter høyest delpoeng, uten å ta hensyn til delens vekt. | En liten del kunne fremstilles som hovedbegrunnelse. | Forklaringene sorteres etter faktiske vektede bidrag, som også returneres i API-resultatet. |
| `Number(value) || fallback` og `Number(null)` i enkelte poenghjelpere. | Ekte nullprior kunne bli standardprior; manglende typemål kunne bli null. | Eksplisitt validering og nullish fallback. |
| Opphengertips brukte standardvind når vind manglet; presentasjonen sa fortsatt REV43. | Tips kunne se værbegrunnet ut uten vinddata, og regelversjonen var misvisende. | Ingen positiv opphengeranbefaling ved ukjent vind; sjøpresentasjonen viser REV67. |

En eldre `sourceBackedLureChoice` inneholder en hashbasert tie-breaker, men denne funksjonen brukes **ikke** av dagens `recommendLure`. Den aktive rangeringen er deterministisk fra faktiske egenskaper og betingelser; denne rettelsen legger ikke til stedsrotasjon eller tilfeldighet.

## Før og etter – identiske inngangsdata

REV66 ble lastet i en isolert midlertidig kopi direkte fra den oppgitte git-committen. Deretter ble begge versjoners eksporterte `recommendLure` kjørt med samme data:

```js
{
  fishType: 'sjoorret', goal: 'numbers', fishingMode: 'boat',
  now: '2026-12-01T20:00:00Z',
  lat: 59.151169572726786, lon: 10.83194410385292,
  cloud: 100, wind: 11, seaTemp: 7, depthMeters: 8,
  waveHeight: 0.4, currentVelocity: 1.08,
  structureLabel: 'Bratt marbakke / kant', coastQuality: 0.8, exposure: 0.65
}
```

Koordinatet er hentet fra brukerens Strømtangen-lenke. Verdiene i denne kontrollen er en definert testkombinasjon, ikke en ny måling på stedet. Vind er m/s, strøm km/t, bølger og dybde meter, temperatur °C. Lokal kantretning er ikke angitt i akkurat denne sammenligningen, så vindbelastningen bruker regional vind uten retningskorreksjon.

| Endring fra grunnscenario | REV66 | REV67 |
| --- | --- | --- |
| Ingen | Vind brukt: 11; vekt 14–21 g; L023, 93 poeng | Samme vind/vekt/vinner/poeng; forklaringen følger nå de reelle vektede bidragene. |
| Bare `cloud: null` | Vind brukt: **null**; vekt 11–18 g; L091, 85 | Vind brukt: **11**; vekt 14–21 g; L023, 91. Bare manglende sky gir usikkerhetstrekk. |
| Bare `wind: null` | Både vind og sky ble ukjent; L091, 85 | Vind ukjent, sky fortsatt 100 %; L091, 87. Ingen standardvind presenteres som kjent. |
| Bare oppgitt redusert sikt | Ignorert; vibrasjonsmål 0,320 og pausemål 0,640 | Kilden beholdes som `manual`; vibrasjonsmål 0,450 og pausemål 0,700. L023 beholder førsteplass. |
| Bare `fishingMode: 'shore'` | Identisk med båt; kastmål 0,712 og 14–21 g | Kastmål 0,782 og 16–23 g. Bunndybde og innledende søkebånd er uendret. |
| Dybde 18 m, vind 12 m/s, strøm 2,8 km/t | `nearSurface: true`; alle alternativer under nattfilteret | `depthFlexible: true`, `nearSurface: false`; flere kontrollorienterte alternativer tillates. L023 beholder førsteplass. |

Målverdiene fra 0–1 er interne relative sammenligningsmål. De er verken synkehastigheter, fangstsannsynligheter eller målt fiskedybde.

## Datavei og enheter

`recommendLure` → `deriveIdealLureProfile`/`deriveStrategyProfile` → `seaTroutStrategy` → `lureComponentScores` → `absoluteLureMatch` → kandidatutvalg → returnert hovedsluk og alternativer.

| Inngang | Behandling og påvirkning |
| --- | --- |
| Sted og analysetid | Solhøyde/lysmodus beregnes geografisk. Ingen stedshash brukes for å tvinge frem en annen sluk. |
| Sjøtemperatur/vannmåling, °C | Saltvann bruker eksplisitt `waterTemp` før `seaTemp`. Ferskvann bruker ikke havtemperatur som innsjømåling. Temperatur påvirker størrelse, pauser, bevegelse, typevalg og vektintervallet. |
| Dybde, m | Påvirker søkebånd, relativ dybdetendens, typer og vekt. Ukjent dybde holdes ukjent og gir konservativt søk samt poengtrekk. |
| Vind, m/s; bølger, m; strøm, km/t | Tilgjengelige belastninger vektes uavhengig. Lokal retning korrigerer den geometriske belastningen når en gyldig kantretning finnes. Dette er en proxy, ikke en måling av lokal le eller strøm. |
| Retninger, grader | Vind og bølger angir **fra**; strøm angir **mot**. Gyldig nordretning 0 beholdes. Manglende retning gir ingen retningskorreksjon. |
| Tidevannsendring, m over tre timer | Gir en begrenset justering ved grunt vann. Absolutt vannstand er sporbar, men brukes ikke til å endre målt bunndybde uten samsvarende dybdereferanse. |
| Sikt | `measured`, `manual`, `estimated` og `unknown` beholdes adskilt. Regn/vind-estimat har lavere styrke enn eksplisitt sikt. Siktdyp er ikke en lysmåling. |
| Reell agnvekt, g; lengde, cm | Brukes bare når katalogen har positiv, endelig verdi. Ukjent masse blir ikke 0 g og utledes ikke fra fotografiet. |
| Land/båt | Landfiske i vind øker behovet for kastkontroll moderat. Gruntvannsbegrensningen går fortsatt foran vektøkning. |

`idealProfile.inputSummary` beholder posisjon, tidspunkt og de normaliserte marine verdiene, inkludert sjøtemperaturtrend, salinitet, bølgehøyde/-maks/-periode/-retning, strøm, vannstand, astronomisk tidevann, neste flo/fjære og `seaLevelReference`. `fieldMetadata`, `fieldSources`, `fieldTimes` og `fieldUnits` videreføres per felt. Metadata om modellposisjon, avstand, dybdelag, datakind og gyldighet blir dermed tilgjengelige helt fremme ved anbefalingen. Kildevalidering og cache ligger før denne funksjonen.

Salinitet og temperaturtrend er foreløpig kontekstfelt. Det er ikke lagt inn en udokumentert salinitetsbonus eller beregnet tidevannsstrøm fra vannstand. De skal ikke omtales som en direkte poengdriver.

## Poeng, vekting og kandidater

Sjøørretens vektede score er:

| Komponent | Vekt |
| --- | ---: |
| Arbeidsdybde | 19 % |
| Agntype | 16 % |
| Temperatur/presentasjon | 13 % |
| Lys/sikt/farge | 12 % |
| Agnvekt | 10 % |
| Vind/kast | 10 % |
| Størrelse | 8 % |
| Habitat | 7 % |
| Art/bytteprofil | 5 % |

Lys er ikke en ekstra duplisert bonus gjennom `timeLight`; dens separate vekt er 0. Lys påvirker også anbefalt presentasjon, slik at fargetabellens 12 % ikke er et løfte om at samlet lyspåvirkning alltid er nøyaktig 12 %. Dybde, temperatur og kontrollbehov er fortsatt aktive ved natt.

`scoreBreakdown` returnerer komponentens nøkkel, etikett, delpoeng, vekt og faktiske bidrag. `rawMatchScore` er avrundet sum. `uncertaintyPenalty` trekker 8 ved ukjent dybde, 6 ved ukjent vanntemperatur, 3 ved ukjent vind, 2 ved ukjent skydekke og 3 ved ukjent agnvekt. Sluttpoeng klippes til 0–100. Disse tallene er eksplisitte produktheuristikker, ikke forskningskalibrerte sannsynligheter.

Alle kvalifiserte katalogkandidater scores før visningsutvalget. Art/miljø/brukerutelukkelse er kandidatporter. Deretter velges meningsfulle alternative former og farger innenfor egnethet/dybde; reserveløsninger merkes. Samme inngangsdata gir samme resultat. Det er ingen test som krever at alle små værendringer må bytte førsteplass.

## Kontrollerte scenarioer

`test/strategy-sensitivity-rev67.test.js` bruker samme tidspunkt/posisjon som over, men et eget grunnscenario med 7,1 °C, 7 m/s vind, 8 m dybde, 0,4 m bølger, 1,08 km/t strøm og gyldig lokal nordretning. Tabellen viser den faktiske kjøringen. Verdier avrundes her, ikke i beregningen.

| Endret faktor | Relativt dybdemål | Pausemål | Kastmål | Vektforslag | Første kandidat |
| --- | ---: | ---: | ---: | --- | --- |
| Grunnscenario | 0,329 | 0,646 | 0,647 | 13–20 g | L023 · 92 |
| Temperatur 2 °C | 0,284 | 0,844 | 0,647 | 10–16 g | L023 · 90 |
| Temperatur 16 °C | 0,354 | 0,362 | 0,647 | 14–21 g | L023 · 89 |
| Dybde 0,6 m | 0,080 | 0,646 | 0,531 | 6–10 g | L002 · 84 |
| Dybde 18 m | 0,394 | 0,646 | 0,678 | 14–22 g | L023 · 93 |
| Vind 1 m/s | 0,282 | 0,670 | 0,495 | 10–16 g | L091 · 88 |
| Vind 13 m/s | 0,356 | 0,632 | 0,736 | 14–22 g | L023 · 95 |
| Oppgitt klar sikt | 0,329 | 0,646 | 0,647 | 13–20 g | L023 · 92 |
| Oppgitt redusert sikt | 0,329 | 0,706 | 0,647 | 13–20 g | L023 · 93 |
| Landfiske | 0,329 | 0,646 | 0,709 | 15–22 g | L023 · 93 |
| Sommertidspunkt med dagslys, øvrige felt holdt faste | 0,647 | 0,430 | 0,861 | 20–28 g | L020 · 89 |
| Nærliggende posisjon, ellers samme nattforhold | 0,329 | 0,646 | 0,647 | 13–20 g | L023 · 92 |
| Abbor, ferskvannstemperatur 7,1 °C | 0,850 | 0,860 | 1,000 | Artsprofil | L112 · 87 |
| Gjedde, ferskvannstemperatur 7,1 °C | 0,860 | 0,550 | 1,000 | Artsprofil | L085 · 83 |

Temperaturene er kontrafaktiske kontroller for å isolere feltet; tabellen påstår ikke at 16 °C var målt 1. desember eller 7,1 °C 1. juli. De brede eksisterende matrisene dekker også realistiske kombinasjoner.

For vekt holdes samme foto, form, farge og lengde fast mens massen endres fra 6 til 18 g: 6 g passer det grunne, rolige scenarioet bedre; 18 g passer det dypere scenarioet med mer belastning bedre. En mørk 40 g-variant taper mot en passende lys 7 g-variant ved 0,7 m dybde. Testen ville feilet hvis mørk farge alene overstyrte den store fysiske mismatchen.

At L023 fortsatt vinner flere nattkontroller er forventet: profilen får andre mål, andre bidrag, andre poeng og andre alternativer, men samme katalogagn kan fortsatt være nærmest idealet. Ved redusert sikt endres vibrasjonsmålet fra 0,295 til 0,425 og pausemålet fra 0,646 til 0,706. Det er dermed konkret behandling av sikt selv når førsteplass beholdes. Lik anbefaling på to koordinater med identiske nattdata er ikke i seg selv en feil; reelle stedsforskjeller må komme gjennom validerte forhold/habitat, ikke koordinatet som pynt.

## Faglig grunnlag og avgrensning

Kilder kontrollert 1. desember 2026:

- [NJFF: Sjøørret](https://www.njff.no/fiske/fiske-i-saltvann/sjoorret) beskriver habitat, strøm, sesong og temperaturavhengig agnvalg. Dette støtter flere samtidige faktorer og et variert kandidatgrunnlag; artikkelen er veiledning, ikke en måling av effektstørrelsene i denne motoren.
- [Sølvkroken/Nordic Outdoor: Tips til sjøørretfiske](https://www.nordicoutdoor.no/tips-til-sjoorretfiske) beskriver brede skjesluker til langsom presentasjon over grunt vann, sammenhengen mellom tyngre sluk og behov for fart/bunnklarering, samt langtkastende sildesluker. Dette underbygger at kjent masse og form må få egne fysiske konsekvenser.
- [Seatrout Fyn: Summer](https://en.seatrout.dk/travel-planner/gear/tips-tricks/summer/) anbefaler høy presentasjon og mørke agn ved sommerens nattfiske. Kilden er uttrykkelig om juni–august. Den kan ikke brukes som dokumentasjon for et absolutt, helårlig forbud mot alle dypere alternativer.
- [Greer, Crow, Hicks og Closs (2015), DOI 10.1080/00288330.2015.1013140](https://www.tandfonline.com/doi/full/10.1080/00288330.2015.1013140) undersøkte suspendert sediment og matinntak hos ung ørret i laboratoriet. Resultatet støtter at sikt er en selvstendig relevant faktor. Studien gir ikke koeffisienter for voksne sjøørreters valg av metallsluk i Østfold.
- [Bergen Aktiv: Haspel etter sjøørret](https://www.bergenaktiv.no/fiskemetode-nr-1-haspel-etter-sjoorret) er erfaringsbasert metodeveiledning om temperatur, tempo og pauser. Den støtter retningen på temperatursensitiviteten, ikke en nøyaktig fangstprognose.

Tilleggene på 0,13 i relativ bevegelse, 0,06 i pauser og opptil 0,07 i kastkontroll er beskjedne, testbare produktvalg. Tilsvarende er 1/3 m-grensene for kategorisering av oppgitt siktdyp grove arbeidskategorier. De utgis ikke for fiskens synsgrense. Alle slike terskler må holdes adskilt fra API-målinger og kan senere kalibreres mot dokumenterte feltobservasjoner.

## Verifisert kjøring

Node.js 22. Alle 22 målrettede tester bestod etter endringene: 11 nye REV67-tester og 11 eksisterende tester. De eksisterende testene omfatter to matriser på 216 kombinasjoner og en audit med 28 scenarioer. Eksisterende forventninger ble ikke svekket.

```sh
node --check server.js
node --check lib/sea-trout-strategy.js
node --test \
  test/strategy-sensitivity-rev67.test.js \
  test/biteguide-scenario-audit.test.js \
  test/lure-catalog-rev60.test.js \
  test/lure-colour-rev61.test.js \
  test/seatrout-library-rev63.test.js
```

REV67-testene dekker uavhengig datatilgjengelighet, ekte nullverdier, komplett marint kildeavtrykk, temperatur/dybde/vind/lys, siktens opphav, reell agnvekt, mørk farge mot fysisk mismatch, land/båt, dypere alternativer om natten, rekonstruksjon av poeng og forklaring, determinisme og artsforskjeller. De logger de beregnede mellomresultatene med prefikset `FISTE_REV67_STRATEGY`.

Den komplette prosjektpakken, visuell kontroll, live kildekontroll og etterkontroll av publisert commit må rapporteres fra egne observerte kjøringer. Denne delrapporten erstatter ingen av dem.
