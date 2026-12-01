# BarentsWatch og lokale sjøforhold – REV66

## Formål og kilder

Fiste skal hente oppdaterte varsler for kartstedet, vise faktiske kildepunkter og bevare skillet mellom målinger, modeller og historiske fiskeridata. De tre datavisningene brukeren viste til er innganger til BarentsWatchs datakatalog og fiskeriaktivitet. Værlenken med ID `2.49.0.1.578.0.20261201093450.035` er én bestemt MET CAP-melding, ikke en værstasjon eller et varig værendepunkt.

Offisiell dokumentasjon:

- [BarentsWatch åpne data og lisens](https://www.barentswatch.no/artikler/apnedata/).
- [BarentsWatch utviklerintroduksjon](https://developer.barentswatch.no/docs/intro/) og [registrering/autentisering](https://developer.barentswatch.no/docs/appreg/).
- [Waveforecast API](https://developer.barentswatch.no/docs/waveforecast/) og [maskinlesbar OpenAPI-spesifikasjon](https://www.barentswatch.no/bwapi/openapi/waveforecast/openapi.json).
- [MET MetAlerts](https://api.met.no/weatherapi/metalerts/2.0/documentation).
- [MET Oceanforecast](https://api.met.no/weatherapi/oceanforecast/2.0/documentation) og [felter/retningskonvensjoner](https://docs.api.met.no/doc/oceanforecast/datamodel).
- [MET lisens](https://docs.api.met.no/doc/License).

## Tilgang og viderebruk

BarentsWatch REST på `https://www.barentswatch.no/bwapi/` krever normalt registrert klient og OAuth-token. Eventuelle klienthemmeligheter skal bare ligge på serveren. Denne integrasjonen trenger ingen konto: den bruker det offentlig annonserte WFS-grensesnittet `https://geo.barentswatch.no/geoserver/bw/ows` og METs åpne API. WMS/WFS-katalog og avgrensede WFS-dataforespørsler svarte HTTP 200 uten token under kontrollen.

BarentsWatchs åpne data er normalt under NLOD, med forbehold om datasettenes egne vilkår. Bølgevarslene krediteres NORCE, Kystverket og BarentsWatch. MET krever kildeangivelse og bruker normalt NLOD 2.0 / CC BY 4.0. MET-kall skal bruke appens `MET_USER_AGENT` med kontaktinformasjon. Ingen kontoer, abonnement eller tjenester ble opprettet for datainnhentingen.

BarentsWatch sier uttrykkelig at udokumenterte portalendepunkter ikke skal brukes av andre. Nettstedets egne sesjoner, interne API-er og klienttokens inngår derfor ikke i løsningen.

## Implementerte kildekomponenter

| Fil | Eksport | Resultat |
| --- | --- | --- |
| `lib/met-alerts.js` | `collect(point, options)` | Aktuelle eller kommende farevarsler ved valgt punkt, med tekst, områdegeometri, gyldighet og lenke til kilden. |
| `lib/coastal-forecast.js` | `fetchMetMarine(point, options)` | Overflatetemperatur, bølger og strøm fra MET, med faktisk modellposisjon og metadata per felt. |
| `lib/coastal-forecast.js` | `collectWaves(bounds, options)` | Avgrenset GeoJSON med faktiske BarentsWatch-bølgepunkter og deres prognosetider. |

Alle bruker injiserbare `fetchJson(url, headers, timeoutMs)` og `cached(key, ttlMs, producer)`. Rådata mellomlagres; alder og gyldighet vurderes på nytt hver gang data brukes. Manglende verdier representeres med `null`. Ekte null grader, null strøm eller null bølgehøyde blir bevart.

### Farevarsler

MetAlerts kalles dynamisk med kartets bredde-/lengdegrad og `lang=no`. Saltvann bruker `geographicDomain=marine`, ferskvann `land`. Komponentens eksplisitte `geographicDomain=all` er tilgjengelig dersom en visning skal kombinere begge. Et landpunkt uten treff i en maritim varselpolygon gir tomt resultat; det flyttes ikke automatisk til et vilkårlig sjøpunkt.

Bare `Actual` og meldingstypene `Alert`/`Update` tas med. Utløpte meldinger, kanselleringer, testmeldinger, feil geografi og varsler som starter mer enn 48 timer frem, utelates. Punktet kontrolleres mot GeoJSON-geometrien, inklusive hull i polygoner. Varsler som starter senere innen tidsvinduet merkes som kommende gjennom `active:false`.

Den konkrete brukerlenken erstattes aldri av en hardkodet melding i appen. Et CAP-ID endres når varselet oppdateres. Kildens tekst behandles som ren tekst; eksterne lenker begrenses til kjente HTTPS-kilder. Rå CAP XML har koordinatrekkefølgen breddegrad/lengdegrad, mens GeoJSON bruker lengdegrad/breddegrad.

MET beskriver GeoJSON-formatet som beta og mer ressurskrevende enn RSS/CAP. Fiste begrenser forespørslene geografisk og mellomlagrer feeden i fem minutter. Ved stor økning i trafikken bør innhentingen samles som én serverfeed med RSS og CAP-cache; hver immutable CAP-melding skal da bare lastes ned én gang.

### MET sjøvarsel

| MET-felt | Fiste-felt | Enhet og betydning |
| --- | --- | --- |
| `sea_water_temperature` | `seaTemp` | °C, modellert overflatetemperatur. |
| `sea_surface_wave_height` | `waveHeight` | Meter, signifikant bølgehøyde. |
| `sea_surface_wave_from_direction` | `waveDirection` | Grader, retningen bølgene kommer **fra**. |
| `sea_water_speed` | `currentVelocity` | MET gir m/s; Fiste bruker km/t, derfor multipliseres verdien med 3,6. |
| `sea_water_to_direction` | `currentDirection` | Grader, retningen strømmen går **mot**. |

Komponenten kontrollerer oppgitte enheter, modellens oppdateringstid og sjøpunktet MET faktisk returnerer. Modellen kan flytte en kystforespørsel til et nærliggende sjøpunkt. Avstanden vises i `distanceKm`; standardgrensen i kildekomponenten er 15 km, med en absolutt øvre konfigurasjonsgrense på 25 km. Dette er en teknisk avvisningsgrense, ikke en påstand om at alle punkter innenfor avstanden er samme vannmasse.

Tidsserien brukes bare når gyldighetstiden ligger maksimalt 90 minutter fra analysetidspunktet. `updated_at` må være høyst 36 timer gammel og ikke mer enn ti minutter frem i tid. Retning og styrke fra forskjellige tidspunkter kombineres ikke. `fieldSources`, `fieldTimes`, `fieldUnits`, `fieldMetadata` og `modelIssuedAt` gjør valgene etterprøvbare. `observedAt` beholdes for eksisterende appkontrakt, men `kind:forecast` og `forecastAt` tydeliggjør at dette er et varsel.

### BarentsWatch bølgepunkter

Dokumentert WFS-spørring:

```text
service=WFS
version=1.0.0
request=GetFeature
typeName=bw:waveforecast_area_point_current
outputFormat=application/json
srsName=EPSG:4326
bbox=west,south,east,north,EPSG:4326
maxFeatures=200
```

WFS 1.0.0 og eksplisitt EPSG:4326 brukes for å holde bbox-rekkefølgen lengdegrad/breddegrad entydig. Bølgekomponenten har en defensiv øvre grense på to grader per side og maksimalt 300 features. `lib/coastal-context.js` begrenser detaljert kartinnhenting til 0,5° per side og maksimalt 150 bølgepunkter. Ved større utsnitt hentes fortsatt farevarsler for valgt punkt, mens detaljene får status `zoom-required`. Ferskvann får landvarsler og henter ikke sjømodeller, bølgepunkter eller redskapsdata. Mer omfattende nedlasting skal ikke kjøres parallelt.

| WFS-felt | Normalisert felt | Merknad |
| --- | --- | --- |
| `hslocal` | `waveHeight` | Signifikant bølgehøyde i meter. |
| `hmaxlocal` | `waveMaxHeight` | Modellert maksimal bølgehøyde i meter. |
| `tplocal` | `wavePeriod` | Bølgeperiode i sekunder. API-et gir ikke grunnlag her for å omdøpe til middel-/toppperiode. |
| `dirlocal` | `waveDirection` | Kildens vinkel i grader. Fra-/motkonvensjonen er ikke entydig dokumentert for dette WFS-feltet. |
| `forcastdatetime` | `forecastAt` | Gyldighetstid; stavemåten i WFS er faktisk uten «e». |
| `modelrundatetime` | `modelIssuedAt` | Modellkjøringens tid. |
| `modelname` | `modelName` | Modellområde, blant annet `ytre_oslofjord2x2v`. |

`revisiondatetime` kan være flere år gammel og beskriver ikke ferskheten til dagens bølgeprognose. Den brukes ikke som måletid. Laget som heter `current` er nærmeste publiserte prognose, ikke en sanntidsmåling.

Kildepunktlaget tillater gyldighetstid fra tre timer tilbake til fire timer frem og modellkjøring inntil 18 timer gammel. Et punkt på kartet kan dermed vise en kommende bølgeprognose. Bruk i analysen av forholdene **nå** må være strengere: høyst 90 minutters tidsavstand og fem kilometers geografisk avstand, samt samlet valg av bølgefamilien. Et punkt ute i åpen sjø dokumenterer ikke eksakt bølgehøyde i en beskyttet vik.

`waveDirectionConvention:unverified` følger BarentsWatch-punktene. Før retningen brukes i eksponeringsberegning eller fra-/motpiler, må konvensjonen bekreftes. Den skal ikke blandes med en retning fra MET og fremstilles som én sammenhengende BarentsWatch-prognose.

## Fiskeriaktivitet og andre datasett

Datakatalogen gir også tilgang til kartlag for historisk fiskeriaktivitet, faststående redskap, kryssende sjø, is og flere forvaltningsdata. Et gjennomført bbox-oppslag bekreftet at `bw:fisheryactivity` inneholder historiske settinger og halinger med `setupdatetime` og `removeddatetime`. Historisk yrkesfiske dokumenterer ikke dagens fiskemengde eller fangstsannsynlighet for sjøørret.

Under kontrollen inneholdt et historisk treff en linje fra Nord-Norge til `[0,0]`. Linjens utstrekning traff derfor også en søkeboks i Østfold. Slike ugyldige punkter og urealistiske segmenter må filtreres, i tillegg til dato og faktisk geometri. Et bbox-treff alene er ikke bevis på lokal aktivitet.

`bw:fishingfacility_latest` ga et gyldig tomt svar for kontrollboksen. Det er forskjellig fra en kildefeil og garanterer ikke at området er fritt for alle redskaper. Innmelding, fartøydetaljer og andre rettighetsstyrte opplysninger skal ikke hentes uten autorisert tilgang.

## Verifikasjon av kildemodulene

Reelle HTTP-kall gjennom modulene ble utført 1. desember 2026 kl. **19:23:48 norsk tid** (18:23:48 UTC), ved `59.1,10.9` og boks `10.6,58.9,11.2,59.3`:

| Kilde | Observert resultat |
| --- | --- |
| MET MetAlerts | Gyldig gult kulingvarsel for Svenskegrensa–Oksøy, samme CAP-ID som brukerens lenke, utløp 2. desember kl. 10:00 norsk tid. |
| MET Oceanforecast | 7,4 °C, 0,4 m signifikant bølgehøyde, 0,1 m/s strøm konvertert til 0,36 km/t. Faktisk modellposisjon `59.0939,10.9447`, 2,64 km fra forespurt punkt. |
| BarentsWatch WFS | Ti reelle bølgepunkter i Ytre Oslofjord. Ett kontrollpunkt viste 2,6 m signifikant høyde og 7,3 s periode, med gyldighet kl. 22:00 norsk tid og modellkjøring kl. 12:00. Dette senere varselet er ikke samme tid/sted som MET-eksemplet. |

Ti fokuserte automatiserte tester av de to kildekomponentene besto med **Node.js 22.23.5**. De kontrollerer koordinater, UTC, polygoner, utløpte/test/kansellerte meldinger, ekte nuller, manglende felt, enheter, strømkonvertering, stale cache, modellavstand, WFS-geografi, prognosetid og kildefeil. Dette dokumenterer kildekomponentene; full app-, nettleser-, CI- og publiseringsverifikasjon må rapporteres separat for den faktisk publiserte committen.

## Sammenkobling i Fiste

`GET /api/coastal-context` tar bbox, valgt punkt og vannmiljø. Hver kilde feiler uavhengig. Kystpanelet viser prognosetid og kildeavstand per felt, et separat lag med kommende bølgeprognoser, og registrert redskap/historikk som egne valg. Varsler plasseres før fiskerådet på både mobil og PC. Panelet følger kartbevegelse, GPS, base og valg av fiskepunkt. Gamle forespørsler avbrytes, og et sent svar får ikke overskrive et nyere sted.

`lib/marine-conditions.js` prioriterer MET for sjøtemperatur/strøm, BarentsWatch for tilstrekkelig nære bølger til nåanalysen, og Open-Meteo som reserve og kilde til modellert vannstand. Bølgefamilier blandes ikke mellom leverandører. UTC/Unix-tid og eksplisitt km/t hindrer tidssone- og enhetsfeil. `revalidateForPoint()` kontrollerer avstand, tid, kilde og enhet igjen ved hvert fiskepunkt; et sentrumsvarsel kan ikke følge ukritisk med til en fjern sone. Marine felter som ikke består kontrollen, påvirker ikke fiskescoren.

`lib/barentswatch-data.js` bruker de offentlige lagene `bw:fishingfacility_latest` og `bw:fisheryactivity`, maksimalt 150/100 anonyme redskapsregistreringer. Historikken dekker utsettinger siste 30 dager frem til siste fullførte UTC-time. Kildeoppdatering, svartid og hentetid holdes atskilt. Ugyldige koordinater, urealistiske linjer og opptak før utsetting filtreres. Gyldig tomt svar, datakvalitetsfiltrering og utilgjengelig kilde har forskjellige statuser. Detaljerte fartøy-/eierdata brukes ikke; disse krever særskilt avtale med Kystvakten. Den autentiserte datakatalogen ga HTTP 401 og er ikke en avhengighet for denne funksjonen.

`lib/nibio-observations.js` henter kontrollert `Q0` fra [NIBIO LMT](https://lmt.nibio.no/), med [måledokumentasjon](https://lmt.nibio.no/information/5/) og [bruksvilkår](https://lmt.nibio.no/information/3/). Maksimalt tre stasjoner innen 35 km vurderes. Bare kontrollerte observasjoner brukes (`valueType=2`), ikke prognose eller gapfylling. Q0 er solstråling i W/m² ved overflaten, ikke lux eller lys målt under vann. Timesmiddelets start, slutt og midtpunkt bevares; ferskhetskontrollen bruker intervallslutt og solhøyden midtpunktet. Før valg mellom NIBIO og SMHI filtreres begge med samme 75-minuttersgrense som lysanalysen.

`lib/condition-fetch.js` begrenser nye JSON-nedlastinger til 2 MiB før parsing, også når serveren ikke sender Content-Length. Appens eksisterende begrensede cache gjenbrukes; adapterne kontrollerer rådataenes gyldighet ved hver bruk. Ukjent strøm, bølge eller temperatur blir aldri konvertert til null i fiskescoren. Nettlesertestene bruker avgrensede fixtures og dokumenterer brukerflyt; livekildekontrollene ovenfor dokumenterer ekstern datatilgang.

Flere offisielle detaljer: [FiskInfo](https://developer.barentswatch.no/docs/FiskInfo/), [API-vilkår og kreditering](https://www.barentswatch.no/artikler/api-vilkar/), [endring av historisk eksport april 2026](https://developer.barentswatch.no/blog/2026/04/24/). Eksporten er flyttet til BarentsWatch Data og GeoJSON Text Sequences; gamle SHAPE-ZIP-integrasjoner brukes ikke.
