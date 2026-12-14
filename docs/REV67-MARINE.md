# REV67 – lokale marine kilder og etterprøvbar datakjede

Kontrollert 1. desember 2026. Denne rapporten gjelder adapterne og sammensetningen av marine data. Den er ikke en bekreftelse på publisering eller visuell godkjenning av hele appen.

## Bekreftede forhold

REV66 hentet allerede sjøtemperatur, havstrøm og bølger fra MET Oceanforecast. Havvarsel var ikke koblet til denne kjeden. Den åpne BarentsWatch-WFS-en inneholder et utvalg faste prognosepunkter; et tomt resultat der betyr ikke at BarentsWatch mangler punktvarsel for valgt posisjon. BarentsWatch-nettsidens punktpanel bruker et annet endepunkt.

Brukerens tre skjermbilder gjelder heller ikke samme punkt. Fiste viser 59.1514, 10.9188, mens BarentsWatch-lenken gjelder Strømtangen 59.151169572726786, 10.83194410385292. Havvarsel-lenken ligger omtrent 260 meter vest for det siste punktet. Selv denne korte avstanden krysser en modellcellegrense. Kontrollerte forespørsler ved samme klokkeslett ga ulike temperaturer, strømmer og saltholdigheter. Disse forskjellene skal bevares, ikke utjevnes til tallet fra ett skjermbilde.

En annen bekreftet feil var gjenbruk av marine data mellom fiskesoner gruppert med koordinater på to desimaler. En avstandsgrense mot modellpunktet alene oppdaget ikke at nærmeste våte celle endret seg. REV67 knytter Havvarsel og BarentsWatch-punktdata til den konkrete forespørselen med fire desimaler og har en egen punktoppdatering før rangering. Dette gir en koordinatnøyaktighet i forespørselen på omtrent ti meter; det gjør ikke selve havmodellen mer detaljert.

## Kilder og kontrakter

| Data | Primærkilde i REV67 | Type og enhet | Reserve og begrensning |
|---|---|---|---|
| Sjøtemperatur ved overflaten | Havvarsel / HI og MET | NorKyst800-prognose, potensiell sjøtemperatur ved 0 m, °C | MET Oceanforecast, deretter Open-Meteo Marine |
| Temperaturendring neste tre timer | Samme Havvarsel-celle og dybde | Prognoseforskjell, °C / 3 t | Ukjent dersom begge tidspunkter mangler; ikke en målt historisk trend |
| Havstrøm | Havvarsel geografiske øst-/nordkomponenter | Prognose, m/s inn; km/t internt; kompassretning MOT | MET, deretter Open-Meteo; fart og retning holdes ved samme tidspunkt |
| Saltholdighet | Havvarsel | Prognose ved 0 m, kildens `1e-3` gjengis som ‰ | Ukjent ved manglende data; ikke en siktdybde eller måling |
| Signifikant bølgehøyde, periode og forventet maksimal bølgehøyde | BarentsWatch punktbølgevarsel, når legitim API-klient er konfigurert | Prognose; m, s, m | Åpen BarentsWatch-WFS, MET, Open-Meteo |
| Vannstand | Kartverket posisjons-API | Måling, lokal beregning fra målestasjon eller varsel; meter over sjøkartnull | Open-Meteo MSL beholdes tydelig som en annen høydereferanse |
| Astronomisk tidevann | Kartverket | Beregnet tidevann over sjøkartnull | Eget felt; erstatter ikke total vannstand med værbidrag |
| Neste høy-/lavvann | Samme valgte vannstandskilde | Kartverkets astronomiske tidevannstabell eller global modell | Høyder fra sjøkartnull og MSL kombineres aldri |

### Havvarsel

METs [offisielle Havvarsel-oversikt](https://in2000.met.no/havvarsel/) peker til Havvarsel-API-et. HI beskriver modellgrunnlag og gjenbruk gjennom et åpent API i [denne primærkilden](https://www.hi.no/hi/nyheter/2022/august/forventer-varmere-badetemperaturer-til-helgen). Den offisielle [Swagger-siden](https://api.havvarsel.no/apis/duapi/havvarsel/v2/swagger-ui.html) gir inngangen til API-dokumentasjonen.

Den publiserte Havvarsel-klienten ble kontrollert som kilde til dagens v4-kontrakt. Den bruker følgende åpne projeksjonsendepunkt uten nøkkel:

```text
https://havvarsel.no/apis/duapi/havvarsel/v4/projection/
  temperature,salinity,u_eastward,v_northward/{lengdegrad}/{breddegrad}
  ?after={UTC}&before={UTC}&depth=0
```

Linjeskiftene ovenfor er bare for lesbarhet. Den eldre v2-ruten returnerte tekstlige tall og tom variabelmetadata under kontrollen. Den brukes ikke som en uvalidert reserve. Dagens v4 gir `queryPoint`, `closestGridPointWithData`, `depthInMeters`, `depthIndex`, variabelmetadata og `rawTime` i Unix-millisekunder. Den publiserte Swagger-ruten og frontendens v4-rute er ikke identiske; kontraktendringer fanges derfor av validering, og de øvrige kildene blir reserve.

Adapteren kontrollerer følgende før et felt kan brukes:

- Forespørselsposisjonen må samsvare, og nærmeste oppgitte våte modellcelle må ligge innen tre kilometer.
- `depthInMeters` og `depthIndex` må begge være 0. Dypere vann erstatter ikke overflateverdien.
- Variabelens `standard_name` og `units` må stemme med den konkrete størrelsen. Temperatur, saltholdighet og begge strømkomponenter valideres separat.
- Tallet må være et endelig tall innen et fysisk plausibelt intervall. `null`, manglende felt og numeriske strenger blir ikke til 0.
- Prognosetidspunktet må ligge innen 90 minutter fra analysetiden. Tidsstempel, enhet, kilde, modelldybde, forespørselspunkt, modellpunkt og faktisk avstand følger feltet videre.

Kildens `current_direction` er en matematisk vinkel i radianer. Å konvertere denne direkte til grader gir feil kompassretning. Adapteren bruker i stedet de dokumenterte geografiske komponentene: `atan2(østkomponent, nordkomponent)` gir retningen strømmen går **mot**. Strømfarten er `hypot(øst,nord) × 3.6` i appens interne km/t. En strømvektor på nøyaktig null gir 0 i fart og ukjent retning; en nordgående strøm kan fortsatt ha gyldig retning 0°.

Havvarsel oppgir NorKyst800 som modell med omtrent 800 meters rutenett. Oppgitt modelloppløsning er ikke en garanti for lokal målenøyaktighet i en smal vik. Projeksjonsresponsen gir ikke modellens utstedelsestid. Denne lagres som ukjent, aldri som innhentingstid.

### BarentsWatch punktvarsel og tilgang

Den [offisielle API-dokumentasjonen](https://developer.barentswatch.no/docs/waveforecast/) lenker til OpenAPI. Den offentlige frontendens `WaveForecast`- og `Forecast`-komponenter ble kontrollert. Begge henter bølger fra:

```text
GET https://www.barentswatch.no/bwapi/v1/waveforecastpoint/nearest/all?x={lon}&y={lat}
```

OpenAPI definerer `totalSignificantWaveHeight`, `expectedMaximumWaveHeight`, `totalPeakPeriod`, `forecastTime`, `longitude` og `latitude`. Frontenden bruker `totalSignificantWaveHeight` i punktpanelet. Den åpne WFS-ruten `bw:waveforecast_area_point_current` er ikke en erstatning for dette produktet ved et vilkårlig punkt.

[Kystverket beskriver](https://www.kystverket.no/nyheter/2024/nytt-bolgevarsel-for-oslofjorden/) den oppgraderte Oslofjord-modellen som satt i produksjon 2. juni 2025. Den kystnære COASTEX-beregningen bruker punkter med 100 meters mellomrom og modellerer blant annet lokalt generert vindsjø. Dette er et annet produkt enn MET Oceanforecast. OpenAPI tillater flere datakilder bak punktendepunktet; adapteren lover derfor ikke 100 meters oppløsning for enhver API-respons.

Et uautentisert kontrollkall til punktendepunktet fikk HTTP 401. OpenAPI krever OAuth. Ingen tilgangskontroll ble omgått, og ingen reell tokenforespørsel er utført som del av utviklingskontrollen.

`lib/barentswatch-point.js` implementerer den [offisielle klientflyten](https://developer.barentswatch.no/docs/appreg/). Serveren oppretter én klient fra `BARENTSWATCH_CLIENT_ID` og `BARENTSWATCH_CLIENT_SECRET`. Begge verdiene skal ligge i miljøets hemmelighetslager. Uten dem returneres `credentials-required`, og adapteren gjør ingen token- eller API-kall. En registrert API-klient er nødvendig; en vanlig nettleserøkt er ikke en API-klient.

Tokenet hentes med HTTPS POST til `https://id.barentswatch.no/connect/token`, formfeltene `grant_type=client_credentials`, `scope=api`, `client_id` og `client_secret`. Deretter brukes Bearer-header på det faste bølgeendepunktet. Hemmeligheter og token ligger bare i serverklientens closure, aldri i URL-er, delt prognosecache, returdata eller logger. Tokenforespørselen deles under samtidige kall, utløp respekteres, omdirigeringer avvises, og avvist autentisering får ett minutts pause før et nytt forsøk.

Punktadapteren krever en fersk prognose og rapportert modellpunkt innen én kilometer. Den fjerner ikke et avvik ved å sette feil koordinater på resultatet. OpenAPI oppgir ikke om `totalMeanWaveDirection` er FRA eller MOT, og heller ikke modellutstedelsestid. Disse størrelsene blir derfor ikke oppfunnet eller blandet med MET-retningen. Høyde, periode og makshøyde hentes som én sammenhengende familie fra samme prognosetid.

**Bølgeretning (rettet etter REV67):** Fordi BarentsWatch-retningen ikke kan brukes, ble «Bølger fra» vist som ukjent når punktvarselet ga høyden. Nå fylles bare retningen fra en kilde med dokumentert FRA-konvensjon: MET Oceanforecast (`sea_surface_wave_from_direction`, maks 15 km) og deretter Open-Meteo Marine (maks 20 km). Retningen må gjelde innen 90 minutter fra BarentsWatch-høydens prognosetid. Feltet får egen `fieldSources.waveDirection`, `directionFallback: true` og merknad, og kortet viser «annen kilde enn bølgehøyden». 0° er gyldig nord. Den rå `totalMeanWaveDirection` lagres som `waveDirectionRaw` og brukes aldri som kurs. `waveDirectionCheck` sammenligner den med FRA-referansen (`consistent-with-from` ≤ 45°, `consistent-with-to` ≥ 135°, ellers `inconclusive`) slik at konvensjonen kan avgjøres med ekte produksjonsdata.

**Tilgangsbegrensning:** OAuth-flyten og punktresponsen er testet med simulerte HTTP-svar. En vellykket, autentisert produksjonsrespons er ikke verifisert. Bølgehøyden 0,4 m fra brukerens bilde er ikke hardkodet inn i appen. Uten konfigurert klient vises reserveproduktets faktiske verdi og kilde.

### MET og Kartverket

METs [datamodell for Oceanforecast](https://docs.api.met.no/doc/oceanforecast/datamodel) og [API-dokumentasjon](https://api.met.no/weatherapi/oceanforecast/2.0/documentation) beskriver variabler og enheter. Eksisterende adapter beholder bølgeretning **FRA**, strømretning **MOT**, og konverterer METs m/s til intern km/t. Modellpunkt og tidsstempel tas fra responsen. Et MET-resultat merkes ikke som BarentsWatch-punktvarsel.

Kartverkets adapter er dokumentert og testet separat i denne revisjonen. Sammensetningen bevarer `observation`, `estimated-observation`, `forecast` og `tidal-prediction`, samt referansen `CD` for sjøkartnull. En verdi beregnet fra Viker målestasjon merkes ikke som en fysisk måler ved Strømtangen. Det astronomiske tidevannet kan avvike fra total vannstand fordi det sistnevnte også har værbidrag.

## Faktiske kildekontroller

Tabellen sammenligner prognoser for **1. desember 2026 kl. 20:00 UTC / 21:00 norsk tid**, hentet fra de reelle åpne API-ene. Verdiene er modeller, med unntak av Kartverkets særskilt angitte måle-/beregningsgrunnlag. De er ikke simulerte nettlesertestdata.

| Forespørselspunkt | Havvarsel modellcelle | Temperatur | Strømfart og retning MOT | Saltholdighet | MET bølgehøyde |
|---|---|---:|---|---:|---:|
| Havvarsel-lenken: 59.150593, 10.827526 | 59.146588, 10.827662; ca. 0,45 km unna | 7,843 °C, avrundet **8 °C** | ca. 0,487 m/s; 337° | 30,683 ‰ | Ikke hentet i samme enkeltkontroll |
| BarentsWatch-lenken: 59.151170, 10.831944 | 59.152729, 10.834798; ca. 0,24 km unna | 7,196 °C | 0,313 m/s; 315° | 27,542 ‰ | 1,7 m |
| Fiste-bildet: 59.1514, 10.9188 | 59.150331, 10.896895; ca. 1,25 km unna | 6,120 °C | ca. 0,020 m/s; 8,5° | 21,082 ‰ | 1,0 m |

Ved Havvarsel-lenkens punkt var komponentene −0,189 m/s østover og +0,449 m/s nordover. Den direkte vinkelen i samme respons var 1,967 radianer. Direkte gradkonvertering ville gitt rundt 112,7°; komponentberegningen gir korrekt kompassretning rundt 337,2° MOT. Dette er dekket av en regresjonstest.

Ved BarentsWatch-lenkens punkt ga MET samtidig 7,2 °C og 0,3 m/s mot 315°. Det bekrefter at temperatur-/strømavviket mellom lenkene kan skyldes cellevalget. MET ga derimot 1,7 m bølger fra 216,6°, mens brukerens BarentsWatch-bilde viste 0,4 m og seks sekunders periode. Forskjellen er ikke dokumentasjon på en enhetsfeil: punktendepunktet og Oceanforecast er forskjellige bølgeprodukter. Eksakt samsvar med det autentiserte punktproduktet må kontrolleres når API-tilgangen foreligger.

Den samlede marine kontrollen ved de to siste punktene startet ca. **20:04:52 UTC** og tok henholdsvis **5 035 ms** og **5 071 ms**, med uavhengige kildekall i parallell. På det tidspunktet ga Kartverket total lokal vannstand 0,739 m over sjøkartnull og astronomisk tidevann omtrent 0,666 m. Ved nøyaktig kl. 20:00 UTC var det astronomiske tallet 0,659 m, som avrundes til de 66 cm i BarentsWatch-bildet. Neste astronomiske høyvann var kl. 22:12 UTC / 23:12 norsk tid og lavvann kl. 03:32 UTC / 04:32 norsk tid. Tall fra ulike gyldighetstidspunkt skal ikke presenteres som samtidige målinger.

## Punktoppdatering, cache og ressursgrenser

`marine.collect(point, options)` henter grunnkildene parallelt og velger data per feltfamilie. `marine.refineForPoint(base, point, options)` henter Havvarsel for hvert konkret fiskepunkt og, dersom konfigurert, BarentsWatch-punktbølger. Den henter ikke alle øvrige kilder på nytt for hver sone. Serveren skal begrense antall unike punkter og samtidige oppdateringer.

En intern `WeakMap` bevarer den allerede validerte regionale MET-/Open-Meteo-/WFS-reserven. Den følger ikke med i JSON-responsen. Dersom en ny punktforespørsel feiler, brukes denne revaliderte reserven eller ukjent verdi; nabopunktets Havvarsel-celle eller BarentsWatch-punktvarsel blir aldri brukt som om det var et nytt lokalt oppslag.

Cache-nøkler inneholder koordinatene på fire desimaler. Havvarsel-nøkkelen inkluderer i tillegg UTC-tidsvindu og `depth=0`. Råresponsen lagres inntil ti minutter, og tid, enheter og geografi kontrolleres igjen ved hver lesing. Valg av art eller fiskemetode endrer ikke fysikken i havmodellen og skal ikke duplisere samme kildeforespørsel. Slike valg skal fortsatt endre anbefalingsberegningen der reglene krever det.

Havvarsel/MET/WFS/Open-Meteo bruker normalt 6,5 sekunders kildegrense. Kartverket får ni sekunder fordi posisjonsdata, tidevann og stasjonsmetadata inngår. BW-klienten har et samlet 6,5 sekunders budsjett for token og punktvarsel, maksimalt 64 KiB tokensvar og 512 KiB prognosesvar. Ingen kilde får ubegrenset retry. Delte HTTP-funksjoner begrenser øvrige svar til 2 MiB. Havvarsel-parseren begrenser også antall variabler, metadataposter og tidsrader.

## Automatiske kontroller

Følgende relevante pakke bestod **38 av 38 tester** med Node.js 22 etter adapter- og sammensetningsendringene:

```sh
node --test test/barentswatch-point-rev67.test.js \
  test/marine-sources-rev67.test.js \
  test/marine-conditions-rev66.test.js \
  test/coastal-forecast-rev66.test.js
```

Regresjonene omfatter reell cellegrense ved Strømtangen, nordretning 0°, null kontra nullverdi, strømvektorens koordinatsystem, UTC og foreldet cache, ulike enheter, modelldybde, urealistisk avstand, inkompatible tidspunkt, kildeutfall, kohérente bølgefamilier, sjøkartnull kontra MSL, og bevaring av kildeinformasjon ved nye fiskepunkter. BW-testene dekker i tillegg fravær av nettverk uten konfigurasjon, korrekt form-POST, delt token, utløp, autentiseringspause, svarstørrelse og fravær av hemmeligheter i returdata.

Testene dokumenterer adapteroppførsel og datakontrakter. De erstatter ikke kontroll av publisert commit, fungerende kart på mobil/PC, anbefalingenes faktiske vekting eller en autentisert BarentsWatch-kontroll. Disse kontrollene må rapporteres separat.
